import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import type IORedis from "ioredis";
import { Queue } from "bullmq";
import { buildApp } from "../../src/app";
import { db } from "../../src/db";
import {
  offers,
  orders,
  outboxEvents,
  payments,
  restaurants,
  users,
} from "../../src/db/schema";
import { createBullMQConnection, QUEUE_NAMES } from "../../src/workers/queues";
import { publishOutboxBatch } from "../../src/workers/outbox-publisher";
import { expireOverdueOffers } from "../../src/workers/offer-expiry.worker";

describe("Phase 8: Outbox Publisher & Offer Expiry Worker", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let queueConnection: IORedis;
  let domainEventsQueue: Queue;

  let restaurantId: string;
  let orderId: string;
  let riderExpiredId: string;
  let riderActiveId: string;

  const createdUserEmails: string[] = [];
  const createdOfferIds: string[] = [];
  const createdOutboxIds: string[] = [];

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

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    queueConnection = createBullMQConnection();
    domainEventsQueue = new Queue(QUEUE_NAMES.DOMAIN_EVENTS, {
      connection: queueConnection,
    });

    const owner = await registerActor("restaurant", "w8-owner");
    const restRes = await app.inject({
      method: "POST",
      url: "/api/restaurants",
      headers: { authorization: `Bearer ${owner.token}` },
      payload: {
        name: "Phase 8 Kitchen",
        lat: 28.4089,
        lng: 77.3178,
        isOpen: true,
      },
    });
    expect(restRes.statusCode).toBe(201);
    restaurantId = restRes.json().data.id as string;

    const customer = await registerActor("customer", "w8-cust");
    const orderRes = await app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { authorization: `Bearer ${customer.token}` },
      payload: {
        restaurantId,
        total: 320,
        dropLat: 28.415,
        dropLng: 77.322,
      },
    });
    expect(orderRes.statusCode).toBe(201);
    orderId = orderRes.json().id as string;

    const r1 = await registerActor("rider", "w8-r1");
    const r2 = await registerActor("rider", "w8-r2");
    riderExpiredId = r1.riderId;
    riderActiveId = r2.riderId;
  });

  afterAll(async () => {
    if (createdOutboxIds.length > 0) {
      for (const id of createdOutboxIds) {
        await domainEventsQueue.remove(id);
      }
      await db.delete(outboxEvents).where(inArray(outboxEvents.id, createdOutboxIds));
    }

    if (createdOfferIds.length > 0) {
      await db.delete(offers).where(inArray(offers.id, createdOfferIds));
    }

    if (orderId) {
      await db.delete(payments).where(eq(payments.orderId, orderId));
      await db.delete(orders).where(eq(orders.id, orderId));
    }

    if (restaurantId) {
      await db.delete(restaurants).where(eq(restaurants.id, restaurantId));
    }

    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email));
    }

    await domainEventsQueue.close();
    await queueConnection.quit();
    await app.close();
  });

  it("expires only overdue PENDING offers and emits a dispatch.offers_expired outbox event", async () => {
    const pastExpiry = new Date(Date.now() - 30_000);
    const futureExpiry = new Date(Date.now() + 60_000);

    const [overdueOffer] = await db
      .insert(offers)
      .values({
        orderId,
        riderId: riderExpiredId,
        status: "PENDING",
        expiresAt: pastExpiry,
      })
      .returning();

    const [activeOffer] = await db
      .insert(offers)
      .values({
        orderId,
        riderId: riderActiveId,
        status: "PENDING",
        expiresAt: futureExpiry,
      })
      .returning();

    createdOfferIds.push(overdueOffer!.id, activeOffer!.id);

    const result = await expireOverdueOffers();

    expect(result.expiredCount).toBeGreaterThanOrEqual(1);
    expect(result.offerIds).toContain(overdueOffer!.id);
    expect(result.offerIds).not.toContain(activeOffer!.id);

    const [dbOverdue] = await db
      .select()
      .from(offers)
      .where(eq(offers.id, overdueOffer!.id));
    const [dbActive] = await db
      .select()
      .from(offers)
      .where(eq(offers.id, activeOffer!.id));

    expect(dbOverdue?.status).toBe("EXPIRED");
    expect(dbActive?.status).toBe("PENDING");

    // Verify outbox event was emitted for the expired offer
    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.eventType, "dispatch.offers_expired"));

    const matching = events.find((e) => {
      const payload = e.payload as { offerIds?: string[] };
      return payload.offerIds?.includes(overdueOffer!.id);
    });
    expect(matching).toBeDefined();
    createdOutboxIds.push(matching!.id);
  });

  it("publishes unpublished outbox rows to BullMQ, stamps published_at, and skips them on re-run", async () => {
    const [event] = await db
      .insert(outboxEvents)
      .values({
        eventType: "dispatch.test_event",
        payload: { orderId, note: "phase-8-relay-check" },
      })
      .returning();

    createdOutboxIds.push(event!.id);

    // 1. First relay publishes the row into BullMQ
    let firstPublished = 0;
    for (let n = 1; n > 0; firstPublished += n) {
      n = await publishOutboxBatch(domainEventsQueue, 500); // drain any backlog
    }
    expect(firstPublished).toBeGreaterThanOrEqual(1);

    const [afterPublish] = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, event!.id));
    expect(afterPublish?.publishedAt).not.toBeNull();

    // Verify the job landed in BullMQ with jobId === outbox event id
    const job = await domainEventsQueue.getJob(event!.id);
    expect(job).toBeDefined();
    expect(job?.name).toBe("dispatch.test_event");
    expect(job?.data.outboxId).toBe(event!.id);

    // 2. Second relay should not re-publish already stamped rows
    const secondPublished = await publishOutboxBatch(domainEventsQueue, 50);
    expect(secondPublished).toBe(0);
  });
});