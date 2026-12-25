import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import {
  assignments,
  offers,
  orders,
  outboxEvents,
  payments,
  restaurants,
  riders,
  users,
} from "../../src/db/schema";
import { riderHeartbeatKey } from "../../src/modules/riders/location.service";

interface RiderActor {
  token: string;
  userId: string;
  riderId: string;
}

describe("Phase 7: Dispatch Concurrent Offer Accept Race", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let customerToken: string;
  let restaurantId: string;

  const createdRiders: RiderActor[] = [];
  const createdUserEmails: string[] = [];
  const createdOrderIds: string[] = [];

  const uniqueEmail = (prefix: string) => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@tomato.test`;
    createdUserEmails.push(email);
    return email;
  };

  async function registerActor(
    role: "admin" | "customer" | "restaurant" | "rider",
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

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const owner = await registerActor("restaurant", "race-owner");
    const restRes = await app.inject({
      method: "POST",
      url: "/api/restaurants",
      headers: { authorization: `Bearer ${owner.token}` },
      payload: {
        name: "Race Kitchen",
        lat: 28.4089,
        lng: 77.3178,
        isOpen: true,
      },
    });
    expect(restRes.statusCode).toBe(201);
    restaurantId = restRes.json().data.id as string;

    const customer = await registerActor("customer", "race-cust");
    customerToken = customer.token;
  });

  afterAll(async () => {
    if (createdRiders.length > 0) {
      for (const r of createdRiders) {
        await app.redis.zrem("riders:geo", r.riderId);
        await app.redis.del(riderHeartbeatKey(r.riderId));
      }
    }

    if (createdOrderIds.length > 0) {
      await db.delete(assignments).where(inArray(assignments.orderId, createdOrderIds));
      await db.delete(offers).where(inArray(offers.orderId, createdOrderIds));
      await db.delete(payments).where(inArray(payments.orderId, createdOrderIds));
      await db.delete(orders).where(inArray(orders.id, createdOrderIds));
    }

    if (restaurantId) {
      const leftoverOrders = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.restaurantId, restaurantId));
      const ids = leftoverOrders.map((o) => o.id);
      if (ids.length > 0) {
        await db.delete(assignments).where(inArray(assignments.orderId, ids));
        await db.delete(offers).where(inArray(offers.orderId, ids));
        await db.delete(payments).where(inArray(payments.orderId, ids));
        await db.delete(orders).where(inArray(orders.id, ids));
      }
      await db.delete(restaurants).where(eq(restaurants.id, restaurantId));
    }

    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email));
    }

    await app.close();
  });

  it("allows exactly one rider to win when 5 riders accept offers for the same order simultaneously", async () => {
    // 1. Register 5 nearby online riders around the restaurant coordinates
    const riderCount = 5;
    const batch = await Promise.all(
      Array.from({ length: riderCount }, (_, i) => registerActor("rider", `race-r${i}`))
    );
    createdRiders.push(...batch);

    await Promise.all(
      batch.map((rider, i) =>
        app.inject({
          method: "POST",
          url: `/api/riders/${rider.riderId}/location`,
          headers: { authorization: `Bearer ${rider.token}` },
          payload: {
            lat: 28.409 + i * 0.0003,
            lng: 77.318 + i * 0.0003,
          },
        })
      )
    );

    // 2. Create an order
    const orderRes = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        restaurantId,
        total: 450,
        dropLat: 28.415,
        dropLng: 77.322,
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const orderId = orderRes.json().id as string;
    createdOrderIds.push(orderId);

    // 3-4. Give all 5 riders an offer directly, to force the worst-case race
    await db.update(orders).set({ status: "READY" }).where(eq(orders.id, orderId));
    const riderOffers = await Promise.all(
      batch.map(async (rider) => {
        const [offer] = await db
          .insert(offers)
          .values({ orderId, riderId: rider.riderId, expiresAt: new Date(Date.now() + 60_000) })
          .returning();
        return { rider, offerId: offer!.id };
      })
    );

    // 5. Fire all 5 accept calls simultaneously
    const acceptResponses = await Promise.all(
      riderOffers.map(({ rider, offerId }) =>
        app.inject({
          method: "POST",
          url: `/api/riders/${rider.riderId}/offers/${offerId}/accept`,
          headers: { authorization: `Bearer ${rider.token}` },
        })
      )
    );

    const winners = acceptResponses.filter((r) => r.statusCode === 200);
    const losers = acceptResponses.filter((r) => r.statusCode === 409);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(riderCount - 1);

    for (const loser of losers) {
      expect(["ORDER_ALREADY_ASSIGNED", "OFFER_NOT_PENDING"]).toContain(
        loser.json().error.code
      );
    }

    const winnerPayload = winners[0]!.json() as {
      assignment: { id: string; orderId: string; riderId: string };
      orderId: string;
    };
    const winningRiderId = winnerPayload.assignment.riderId;
    expect(winnerPayload.orderId).toBe(orderId);

    // 6. Verify PostgreSQL state invariants
    const dbAssignments = await db
      .select()
      .from(assignments)
      .where(eq(assignments.orderId, orderId));
    expect(dbAssignments).toHaveLength(1);
    expect(dbAssignments[0]?.riderId).toBe(winningRiderId);

    const dbOffers = await db.select().from(offers).where(eq(offers.orderId, orderId));
    const acceptedOffers = dbOffers.filter((o) => o.status === "ACCEPTED");
    const cancelledOffers = dbOffers.filter((o) => o.status === "CANCELLED");
    expect(acceptedOffers).toHaveLength(1);
    expect(acceptedOffers[0]?.riderId).toBe(winningRiderId);
    expect(cancelledOffers).toHaveLength(riderCount - 1);

    // 7. Only the winning rider's activeCount should have incremented to 1
    const dbRiders = await db
      .select()
      .from(riders)
      .where(inArray(riders.id, batch.map((b) => b.riderId)));
    for (const r of dbRiders) {
      expect(r.activeCount).toBe(r.id === winningRiderId ? 1 : 0);
    }

    // 8. Verify exactly one dispatch.order_assigned outbox event was emitted
    const assignedEvents = await db
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.eventType, "dispatch.order_assigned")));
    const forThisOrder = assignedEvents.filter(
      (e) => (e.payload as { orderId?: string })?.orderId === orderId
    );
    expect(forThisOrder).toHaveLength(1);
  });
});