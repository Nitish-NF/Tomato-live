import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import { riders, users } from "../../src/db/schema";
import { riderHeartbeatKey } from "../../src/modules/riders/location.service";

interface RegisteredRider {
  token: string;
  userId: string;
  riderId: string;
  email: string;
}

describe("Phase 6: Riders & Redis GEO Location Integration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminToken: string;
  let customerToken: string;
  const createdRiders: RegisteredRider[] = [];
  const createdUserEmails: string[] = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    createdUserEmails.push(email);
    return email;
  };

  async function registerActor(role: "customer" | "rider" | "admin", prefix: string) {
    const email = uniqueEmail(prefix);
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email,
        password: "StrongPassword123!",
        role,
        name: `${prefix} user`,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    const decoded = app.jwt.decode<{ sub: string; role: string; riderId?: string }>(
      body.data.accessToken
    );
    return {
      token: body.data.accessToken as string,
      userId: decoded!.sub,
      riderId: decoded?.riderId ?? "",
      email,
    };
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const admin = await registerActor("customer", "geo-admin");
    const customer = await registerActor("customer", "geo-cust");
    adminToken = app.jwt.sign({ sub: admin.userId, role: "admin" });
    customerToken = customer.token;
  });

  afterAll(async () => {
    for (const r of createdRiders) {
      await app.redis.zrem("riders:geo", r.riderId);
      await app.redis.del(riderHeartbeatKey(r.riderId));
    }
    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email));
    }
    await app.close();
  });

  it("updates rider location in Redis GEO and PostgreSQL, and enforces RBAC on rider routes", async () => {
    const rider = await registerActor("rider", "rider-loc");
    createdRiders.push(rider);

    // Non-rider cannot call /api/riders/me/location
    const forbidden = await app.inject({
      method: "POST",
      url: `/api/riders/${rider.riderId}/location`,
      headers: { authorization: `Bearer ${customerToken}` },
      payload: { lat: 28.4089, lng: 77.3178 },
    });
    expect(forbidden.statusCode).toBe(403);

    // Rider updates location near Faridabad pickup coordinates
    const locRes = await app.inject({
      method: "POST",
      url: `/api/riders/${rider.riderId}/location`,
      headers: { authorization: `Bearer ${rider.token}` },
      payload: { lat: 28.4089, lng: 77.3178 },
    });
    expect(locRes.statusCode).toBe(200);
    expect(locRes.json().data.online).toBe(true);
    expect(locRes.json().data.lastLat).toBeCloseTo(28.4089, 4);

    // Verify heartbeat TTL is active in Redis
    const ttl = await app.redis.ttl(riderHeartbeatKey(rider.riderId));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);

    // Verify PostgreSQL row was synced
    const [dbRider] = await db
      .select()
      .from(riders)
      .where(eq(riders.id, rider.riderId));
    expect(dbRider?.lastLat).toBeCloseTo(28.4089, 4);
    expect(dbRider?.lastLng).toBeCloseTo(77.3178, 4);
    expect(dbRider?.lastSeenAt).not.toBeNull();
  });

  it("returns online nearby riders ordered by distance and excludes riders outside radius", async () => {
    const nearRider = await registerActor("rider", "geo-near");
    const midRider = await registerActor("rider", "geo-mid");
    const farRider = await registerActor("rider", "geo-far");
    createdRiders.push(nearRider, midRider, farRider);

    // Pickup anchor: 28.4089, 77.3178
    await app.inject({
      method: "POST",
      url: `/api/riders/${farRider.riderId}/location`,
      headers: { authorization: `Bearer ${farRider.token}` },
      payload: { lat: 28.475, lng: 77.3178 }, // ~7.3 km away
    });
    await app.inject({
      method: "POST",
      url: `/api/riders/${midRider.riderId}/location`,
      headers: { authorization: `Bearer ${midRider.token}` },
      payload: { lat: 28.425, lng: 77.3178 }, // ~1.8 km away
    });
    await app.inject({
      method: "POST",
      url: `/api/riders/${nearRider.riderId}/location`,
      headers: { authorization: `Bearer ${nearRider.token}` },
      payload: { lat: 28.411, lng: 77.319 }, // ~0.25 km away
    });

    const nearbyRes = await app.inject({
      method: "GET",
      url: "/api/riders/nearby?lat=28.4089&lng=77.3178&radiusKm=5&limit=10",
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(nearbyRes.statusCode).toBe(200);
    const list = nearbyRes.json().data as Array<{ riderId: string; distanceKm: number; online: boolean }>;
    const ids = list.map((item) => item.riderId);

    expect(ids).toContain(nearRider.riderId);
    expect(ids).toContain(midRider.riderId);
    expect(ids).not.toContain(farRider.riderId);

    const nearIdx = ids.indexOf(nearRider.riderId);
    const midIdx = ids.indexOf(midRider.riderId);
    expect(nearIdx).toBeLessThan(midIdx);
    expect(list[nearIdx]!.distanceKm).toBeLessThan(list[midIdx]!.distanceKm);
  });

  it("filters out riders whose heartbeat key expires, and removes rider on go-offline", async () => {
    const rider = await registerActor("rider", "geo-ttl");
    createdRiders.push(rider);

    await app.inject({
      method: "POST",
      url: `/api/riders/${rider.riderId}/location`,
      headers: { authorization: `Bearer ${rider.token}` },
      payload: { lat: 28.4095, lng: 77.318 },
    });

    // Simulate heartbeat expiration without waiting 90 seconds
    await app.redis.del(riderHeartbeatKey(rider.riderId));

    const meAfterExpiry = await app.inject({
      method: "GET",
      url: "/api/riders/me",
      headers: { authorization: `Bearer ${rider.token}` },
    });
    expect(meAfterExpiry.statusCode).toBe(200);
    expect(meAfterExpiry.json().data.online).toBe(false);

    const nearbyAfterExpiry = await app.inject({
      method: "GET",
      url: "/api/riders/nearby?lat=28.4089&lng=77.3178&radiusKm=5&limit=20",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const expiredIds = (nearbyAfterExpiry.json().data as Array<{ riderId: string }>).map(
      (r) => r.riderId
    );
    expect(expiredIds).not.toContain(rider.riderId);

    // Re-publish then go offline explicitly
    await app.inject({
      method: "POST",
      url: `/api/riders/${rider.riderId}/location`,
      headers: { authorization: `Bearer ${rider.token}` },
      payload: { lat: 28.4095, lng: 77.318 },
    });

    const offlineRes = await app.inject({
      method: "POST",
      url: "/api/riders/me/offline",
      headers: { authorization: `Bearer ${rider.token}` },
    });
    expect(offlineRes.statusCode).toBe(200);
    expect(offlineRes.json().data.online).toBe(false);

    const score = await app.redis.zscore("riders:geo", rider.riderId);
    expect(score).toBeNull();
  });
});