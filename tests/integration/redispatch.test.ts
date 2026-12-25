import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import {
  assignments,
  offers,
  orders,
  payments,
  restaurants,
  users,
} from "../../src/db/schema";
import { riderHeartbeatKey } from "../../src/modules/riders/location.service";
import { LocationService } from "../../src/modules/riders/location.service";
import { dispatchNext } from "../../src/workers/dispatch-next";

const PICKUP = { lat: Math.random() * 40 - 60, lng: Math.random() * 300 - 150 };

interface RiderActor {
  token: string;
  userId: string;
  riderId: string;
}

describe("Re-dispatch after no rider, expiry or assignment", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let location: LocationService;

  let restaurantId: string;
  let customerToken: string;

  const createdRiders: RiderActor[] = [];
  const createdUserEmails: string[] = [];
  const createdOrderIds: string[] = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    createdUserEmails.push(email);
    return email;
  };

  async function registerActor(
    role: "customer" | "restaurant" | "rider",
    prefix: string
  ) {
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
    const token = res.json().data.accessToken as string;
    const decoded = app.jwt.decode<{ sub: string; riderId?: string }>(token);
    return {
      token,
      userId: decoded!.sub,
      riderId: decoded?.riderId ?? "",
    };
  }

  async function createOrder(total = 400): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        restaurantId,
        total,
        dropLat: PICKUP.lat,
        dropLng: PICKUP.lng,
      },
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    createdOrderIds.push(id);
    return id;
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    location = new LocationService(app.redis);

    const owner = await registerActor("restaurant", "redispatch-owner");
    const restRes = await app.inject({
      method: "POST",
      url: "/api/restaurants",
      headers: { authorization: `Bearer ${owner.token}` },
      payload: {
        name: "Redispatch Kitchen",
        lat: PICKUP.lat,
        lng: PICKUP.lng,
        isOpen: true,
      },
    });
    expect(restRes.statusCode).toBe(201);
    restaurantId = restRes.json().data.id as string;

    const customer = await registerActor("customer", "redispatch-cust");
    customerToken = customer.token;
  });

  afterAll(async () => {
    for (const rider of createdRiders) {
      await app.redis.zrem("riders:geo", rider.riderId);
      await app.redis.del(riderHeartbeatKey(rider.riderId));
    }

    if (createdOrderIds.length > 0) {
      await db.delete(assignments).where(inArray(assignments.orderId, createdOrderIds));
      await db.delete(offers).where(inArray(offers.orderId, createdOrderIds));
      await db.delete(payments).where(inArray(payments.orderId, createdOrderIds));
      await db.delete(orders).where(inArray(orders.id, createdOrderIds));
    }

    if (restaurantId) {
      await db.delete(restaurants).where(eq(restaurants.id, restaurantId));
    }

    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email));
    }

    await app.close();
  });

  const ready = async () => {
    const id = await createOrder();
    await db.update(orders).set({ status: "READY" }).where(eq(orders.id, id));
    return id;
  };
  const ping = (r: RiderActor, latOffset: number) =>
    app.inject({
      method: "POST",
      url: `/api/riders/${r.riderId}/location`,
      headers: { authorization: `Bearer ${r.token}` },
      payload: { lat: PICKUP.lat + latOffset, lng: PICKUP.lng },
    });

  it("waits for a rider inside the radius, then re-offers only after a pause", async () => {
    const rider = await registerActor("rider", "redispatch-one");
    createdRiders.push(rider);
    const id = await ready();

    await ping(rider, 0.07); // about 7.8 km away
    expect(await dispatchNext(id, location)).toBe(false);
    await ping(rider, 0.001);
    expect(await dispatchNext(id, location)).toBe(true);

    await db.update(offers).set({ status: "EXPIRED" }).where(eq(offers.orderId, id));
    expect(await dispatchNext(id, location)).toBe(false); // offered seconds ago
    await db.update(offers).set({ createdAt: new Date(Date.now() - 61_000) }).where(eq(offers.orderId, id));
    expect(await dispatchNext(id, location)).toBe(true);

    const live = await db
      .select()
      .from(offers)
      .where(and(eq(offers.orderId, id), eq(offers.status, "PENDING")));
    expect(live).toHaveLength(1);
  });

  it("skips an order that already has an assignment", async () => {
    const rider = await registerActor("rider", "redispatch-assigned");
    createdRiders.push(rider);
    const id = await ready();
    await db.insert(assignments).values({ orderId: id, riderId: rider.riderId });
    expect(await dispatchNext(id, location)).toBe(false);
  });
});
