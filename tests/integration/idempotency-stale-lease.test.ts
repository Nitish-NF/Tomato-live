import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import {
  idempotencyKeys,
  orders,
  payments,
  restaurants,
  users,
} from "../../src/db/schema";
import { computeRequestHash } from "../../src/lib/idempotency";

describe("Idempotency stale 102 lease recovery", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let customerToken: string;
  let customerId: string;
  let restaurantId: string;

  const createdOrderIds: string[] = [];
  const createdUserEmails: string[] = [];
  const createdKeys: Array<{ key: string; endpoint: string }> = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    createdUserEmails.push(email);
    return email;
  };

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const ownerEmail = uniqueEmail("lease-owner");
    const ownerRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: ownerEmail,
        password: "StrongPassword123!",
        role: "restaurant",
        name: "Lease Owner",
      },
    });
    expect(ownerRes.statusCode).toBe(201);
    const ownerToken = ownerRes.json().data.accessToken as string;

    const restRes = await app.inject({
      method: "POST",
      url: "/api/restaurants",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: "Lease Recovery Kitchen",
        lat: 28.4089,
        lng: 77.3178,
        isOpen: true,
      },
    });
    expect(restRes.statusCode).toBe(201);
    restaurantId = restRes.json().data.id as string;

    const custEmail = uniqueEmail("lease-cust");
    const custRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: custEmail,
        password: "StrongPassword123!",
        role: "customer",
        name: "Lease Customer",
      },
    });
    expect(custRes.statusCode).toBe(201);
    customerToken = custRes.json().data.accessToken as string;
    const decoded = app.jwt.decode<{ sub: string }>(customerToken);
    customerId = decoded!.sub;
  });

  afterAll(async () => {
    if (restaurantId) {
      const restOrders = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.restaurantId, restaurantId));
      const ids = restOrders.map((o) => o.id);
      if (ids.length > 0) {
        await db.delete(payments).where(inArray(payments.orderId, ids));
        await db.delete(orders).where(inArray(orders.id, ids));
      }
    }

    if (createdOrderIds.length > 0) {
      await db.delete(payments).where(inArray(payments.orderId, createdOrderIds));
      await db.delete(orders).where(inArray(orders.id, createdOrderIds));
    }

    for (const entry of createdKeys) {
      await db
        .delete(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.key, entry.key),
            eq(idempotencyKeys.endpoint, entry.endpoint)
          )
        );
    }

    if (restaurantId) {
      await db.delete(restaurants).where(eq(restaurants.id, restaurantId));
    }

    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email));
    }

    await app.close();
  });

  it("reclaims a stale 102 lease, executes once, and replays the finalized response on subsequent retries", async () => {
    const key = `stale-102-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const endpoint = `POST:/api/orders:${customerId}`;
    createdKeys.push({ key, endpoint });

    const payload = {
      restaurantId,
      total: 620,
      dropLat: 28.416,
      dropLng: 77.324,
    };

    const requestHash = computeRequestHash(payload);
    const staleTimestamp = new Date(Date.now() - 60_000); // older than 30s LEASE_TIMEOUT_MS

    // Simulate a crashed worker that left a stale 102 lease behind
    await db.insert(idempotencyKeys).values({
      key,
      endpoint,
      requestHash,
      statusCode: 102,
      responseBody: {},
      createdAt: staleTimestamp,
    });

    // 1. Retry should reclaim the stale lease and create the order
    const firstRetry = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        authorization: `Bearer ${customerToken}`,
        "idempotency-key": key,
      },
      payload,
    });

    expect(firstRetry.statusCode).toBe(201);
    expect(firstRetry.headers["x-idempotency-replayed"]).toBeUndefined();

    const firstBody = firstRetry.json() as { id: string; total: number };
    expect(firstBody.total).toBe(620);
    createdOrderIds.push(firstBody.id);

    // 2. Follow-up retry must replay the finalized 201 response without creating another order
    const secondRetry = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        authorization: `Bearer ${customerToken}`,
        "idempotency-key": key,
      },
      payload,
    });

    expect(secondRetry.statusCode).toBe(201);
    expect(secondRetry.headers["x-idempotency-replayed"]).toBe("true");
    expect(secondRetry.json()).toEqual(firstBody);

    const dbOrders = await db
      .select()
      .from(orders)
      .where(and(eq(orders.customerId, customerId), eq(orders.restaurantId, restaurantId)));
    expect(dbOrders).toHaveLength(1);
    expect(dbOrders[0]?.id).toBe(firstBody.id);
  });

  it("rejects stale lease takeover with 409 IDEMPOTENCY_CONFLICT when the payload hash differs", async () => {
    const key = `stale-conflict-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const endpoint = `POST:/api/orders:${customerId}`;
    createdKeys.push({ key, endpoint });

    const originalPayload = {
      restaurantId,
      total: 500,
      dropLat: 28.416,
      dropLng: 77.324,
    };

    const staleTimestamp = new Date(Date.now() - 60_000);
    await db.insert(idempotencyKeys).values({
      key,
      endpoint,
      requestHash: computeRequestHash(originalPayload),
      statusCode: 102,
      responseBody: {},
      createdAt: staleTimestamp,
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        authorization: `Bearer ${customerToken}`,
        "idempotency-key": key,
      },
      payload: {
        ...originalPayload,
        total: 999,
      },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
  });
});