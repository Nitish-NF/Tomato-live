import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import { riders, users } from "../../src/db/schema";
import { riderHeartbeatKey } from "../../src/modules/riders/location.service";

interface TestRider {
  token: string;
  userId: string;
  riderId: string;
}

describe("Phase 6: Riders GEO Concurrency", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminToken: string;
  const createdRiders: TestRider[] = [];
  const createdEmails: string[] = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    createdEmails.push(email);
    return email;
  };

  async function registerActor(role: "rider" | "admin", prefix: string) {
    const email = uniqueEmail(prefix);
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email,
        password: "StrongPassword123!",
        role,
        name: `${prefix}-actor`,
      },
    });
    expect(res.statusCode).toBe(201);
    const token = res.json().data.accessToken as string;
    const decoded = app.jwt.decode<{ sub: string; riderId?: string }>(token);
    return {
      token,
      userId: decoded!.sub,
      riderId: decoded?.riderId ?? "",
    };
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    const admin = await registerActor("customer", "conc-admin");
    adminToken = app.jwt.sign({ sub: admin.userId, role: "admin" });
  });

  afterAll(async () => {
    for (const rider of createdRiders) {
      await app.redis.zrem("riders:geo", rider.riderId);
      await app.redis.del(riderHeartbeatKey(rider.riderId));
    }
    for (const email of createdEmails) {
      await db.delete(users).where(eq(users.email, email));
    }
    await app.close();
  });

  it("handles 25 simultaneous multi-rider location updates interleaved with nearby queries", async () => {
    const riderCount = 25;
    const ridersBatch = await Promise.all(
      Array.from({ length: riderCount }, (_, i) => registerActor("rider", `conc-r${i}`))
    );
    createdRiders.push(...ridersBatch);

    // Anchor around Faridabad Sector 15/16 area
    const anchorLat = 28.4089;
    const anchorLng = 77.3178;

    const locationUpdates = ridersBatch.map((rider, i) =>
      app.inject({
        method: "POST",
        url: `/api/riders/${rider.riderId}/location`,
        headers: { authorization: `Bearer ${rider.token}` },
        payload: {
          lat: anchorLat + i * 0.0005,
          lng: anchorLng + (i % 3) * 0.0004,
        },
      })
    );

    const nearbyQueries = Array.from({ length: 15 }, () =>
      app.inject({
        method: "GET",
        url: `/api/riders/nearby?lat=${anchorLat}&lng=${anchorLng}&radiusKm=5&limit=50`,
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );

    const [updateResponses, nearbyResponses] = await Promise.all([
      Promise.all(locationUpdates),
      Promise.all(nearbyQueries),
    ]);

    for (const res of updateResponses) {
      expect(res.statusCode).toBe(200);
      expect(res.json().data.online).toBe(true);
    }

    for (const res of nearbyResponses) {
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        success: boolean;
        data: Array<{ riderId: string; distanceKm: number }>;
      };
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);

      // Verify ascending distance ordering on every concurrent read
      const distances = body.data.map((d) => d.distanceKm);
      for (let i = 1; i < distances.length; i++) {
        expect(distances[i]!).toBeGreaterThanOrEqual(distances[i - 1]!);
      }
    }

    // Confirm all 25 riders are present within the schema-capped limit=50 snapshot
    const finalNearby = await app.inject({
      method: "GET",
      url: `/api/riders/nearby?lat=${anchorLat}&lng=${anchorLng}&radiusKm=5&limit=50`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(finalNearby.statusCode).toBe(200);

    const finalBody = finalNearby.json() as {
      success: boolean;
      data: Array<{ riderId: string }>;
    };
    const finalIds = new Set(finalBody.data.map((r) => r.riderId));
    for (const rider of ridersBatch) {
      expect(finalIds.has(rider.riderId)).toBe(true);
    }
  });

  it("converges Postgres and Redis GEO cleanly under rapid overlapping updates for one rider", async () => {
    const rider = await registerActor("rider", "conc-single");
    createdRiders.push(rider);

    const waypoints = [
      { lat: 28.409, lng: 77.318 },
      { lat: 28.41, lng: 77.319 },
      { lat: 28.411, lng: 77.32 },
      { lat: 28.412, lng: 77.321 },
      { lat: 28.413, lng: 77.322 },
      { lat: 28.414, lng: 77.323 },
      { lat: 28.415, lng: 77.324 },
      { lat: 28.416, lng: 77.325 },
      { lat: 28.417, lng: 77.326 },
      { lat: 28.418, lng: 77.327 },
    ];

    const results = await Promise.all(
      waypoints.map((coords) =>
        app.inject({
          method: "POST",
          url: `/api/riders/${rider.riderId}/location`,
          headers: { authorization: `Bearer ${rider.token}` },
          payload: coords,
        })
      )
    );

    for (const res of results) {
      expect(res.statusCode).toBe(200);
    }

    const [dbRider] = await db.select().from(riders).where(eq(riders.id, rider.riderId));
    const redisPos = await app.redis.geopos("riders:geo", rider.riderId);

    expect(dbRider?.lastLat).not.toBeNull();
    expect(dbRider?.lastLng).not.toBeNull();
    expect(redisPos?.[0]).toBeTruthy();

    const redisLng = Number(redisPos![0]![0]);
    const redisLat = Number(redisPos![0]![1]);
    expect(redisLat).toBeGreaterThanOrEqual(28.409);
    expect(redisLat).toBeLessThanOrEqual(28.418);
    expect(redisLng).toBeGreaterThanOrEqual(77.318);
    expect(redisLng).toBeLessThanOrEqual(77.327);

    const ttl = await app.redis.ttl(riderHeartbeatKey(rider.riderId));
    expect(ttl).toBeGreaterThan(0);
  });
});