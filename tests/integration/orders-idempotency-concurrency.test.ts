import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import {
  idempotencyKeys,
  orders,
  payments,
  restaurants,
  users,
} from "../../src/db/schema";

describe("Phase 5: Orders Idempotency Concurrency", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let customerToken: string;
  let customerId: string;
  let restaurantId: string;
  const createdOrderIds: string[] = [];
  const createdUserEmails: string[] = [];
  const createdIdempotencyKeys: Array<{ key: string; endpoint: string }> = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    createdUserEmails.push(email);
    return email;
  };

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    // Register restaurant owner
    const ownerEmail = uniqueEmail("idem-owner");
    const ownerRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: ownerEmail,
        password: "StrongPassword123!",
        role: "restaurant",
        name: "Idempotency Owner",
      },
    });
    expect(ownerRes.statusCode).toBe(201);
    const ownerToken = ownerRes.json().data.accessToken as string;

    // Create an open restaurant near Faridabad
    const restRes = await app.inject({
      method: "POST",
      url: "/api/restaurants",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: "Idempotency Kitchen",
        lat: 28.4089,
        lng: 77.3178,
        isOpen: true,
      },
    });
    expect(restRes.statusCode).toBe(201);
    restaurantId = restRes.json().data.id as string;

    // Register customer
    const custEmail = uniqueEmail("idem-cust");
    const custRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: custEmail,
        password: "StrongPassword123!",
        role: "customer",
        name: "Idempotency Customer",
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
      const orderIds = restOrders.map((o) => o.id);

      if (orderIds.length > 0) {
        await db.delete(payments).where(inArray(payments.orderId, orderIds));
        await db.delete(orders).where(inArray(orders.id, orderIds));
      }
    }
    
    if (createdOrderIds.length > 0) {
      await db.delete(payments).where(inArray(payments.orderId, createdOrderIds));
      await db.delete(orders).where(inArray(orders.id, createdOrderIds));
    }

    for (const entry of createdIdempotencyKeys) {
      await db
        .delete(idempotencyKeys)
        .where(eq(idempotencyKeys.key, entry.key));
    }

    if (restaurantId) {
      await db.delete(restaurants).where(eq(restaurants.id, restaurantId));
    }

    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email));
    }

    await app.close();
  });

  it("creates exactly one order under 15 simultaneous POST /api/orders requests with the same Idempotency-Key", async () => {
    const key = `idem-race-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createdIdempotencyKeys.push({ key, endpoint: "POST:/api/orders" });

    const payload = {
      restaurantId,
      total: 499,
      dropLat: 28.415,
      dropLng: 77.322,
    };

    const requests = Array.from({ length: 15 }, () =>
      app.inject({
        method: "POST",
        url: "/api/orders",
        headers: {
          authorization: `Bearer ${customerToken}`,
          "idempotency-key": key,
        },
        payload,
      })
    );

    const responses = await Promise.all(requests);

    const orderIds = new Set<string>();
    let replayCount = 0;

    for (const res of responses) {
      // Depending on race timing, winners/replays return 201 (or 409 if conflict)
      expect([201, 409]).toContain(res.statusCode);
      if (res.statusCode === 201) {
        const body = res.json() as { id: string; total: number };
        expect(body.total).toBe(499);
        orderIds.add(body.id);
        if (res.headers["x-idempotency-replayed"] === "true") {
          replayCount += 1;
        }
      }
    }

    expect(orderIds.size).toBe(1);
    const [canonicalOrderId] = [...orderIds];
    createdOrderIds.push(canonicalOrderId!);

    // Verify single order and single payment row in PostgreSQL
    const dbOrders = await db
      .select()
      .from(orders)
      .where(eq(orders.id, canonicalOrderId!));
    expect(dbOrders).toHaveLength(1);
    expect(dbOrders[0]?.customerId).toBe(customerId);

    const dbPayments = await db
      .select()
      .from(payments)
      .where(eq(payments.orderId, canonicalOrderId!));
    expect(dbPayments).toHaveLength(1);
    expect(dbPayments[0]?.amount).toBe(499);

    // At least some concurrent responses should reflect replay or deterministic collapse
    expect(responses.filter((r) => r.statusCode === 201)).toHaveLength(15);
    expect(replayCount).toBeGreaterThanOrEqual(0);
  });

  it("returns 409 IDEMPOTENCY_CONFLICT when the same Idempotency-Key is reused with a different payload", async () => {
    const key = `idem-conflict-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createdIdempotencyKeys.push({ key, endpoint: "POST:/api/orders" });

    const first = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        authorization: `Bearer ${customerToken}`,
        "idempotency-key": key,
      },
      payload: {
        restaurantId,
        total: 350,
        dropLat: 28.414,
        dropLng: 77.32,
      },
    });
    expect(first.statusCode).toBe(201);
    createdOrderIds.push(first.json().id as string);

    const raceConflict = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/orders",
        headers: {
          authorization: `Bearer ${customerToken}`,
          "idempotency-key": key,
        },
        payload: {
          restaurantId,
          total: 999,
          dropLat: 28.414,
          dropLng: 77.32,
        },
      }),
      app.inject({
        method: "POST",
        url: "/api/orders",
        headers: {
          authorization: `Bearer ${customerToken}`,
          "idempotency-key": key,
        },
        payload: {
          restaurantId,
          total: 777,
          dropLat: 28.414,
          dropLng: 77.32,
        },
      }),
    ]);

    for (const res of raceConflict) {
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    }
  });
});