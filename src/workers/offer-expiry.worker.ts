import { Worker, type Job } from "bullmq";
import type IORedis from "ioredis";
import { and, eq, lte } from "drizzle-orm";
import { db } from "../db";
import { offers, outboxEvents } from "../db/schema";
import { LocationService } from "../modules/riders/location.service";
import { dispatchReadyOrders } from "./dispatch-next";
import { QUEUE_NAMES } from "./queues";

export async function expireOverdueOffers(): Promise<{
  expiredCount: number;
  offerIds: string[];
}> {
  return db.transaction(async (tx) => {
    const expired = await tx
      .update(offers)
      .set({ status: "EXPIRED" })
      .where(and(eq(offers.status, "PENDING"), lte(offers.expiresAt, new Date())))
      .returning({
        id: offers.id,
        orderId: offers.orderId,
        riderId: offers.riderId,
      });

    if (expired.length === 0) {
      return { expiredCount: 0, offerIds: [] };
    }

    await tx.insert(outboxEvents).values({
      eventType: "dispatch.offers_expired",
      payload: {
        offerIds: expired.map((o) => o.id),
        orderIds: [...new Set(expired.map((o) => o.orderId))],
        expiredCount: expired.length,
      },
    });

    return {
      expiredCount: expired.length,
      offerIds: expired.map((o) => o.id),
    };
  });
}

export function createOfferExpiryWorker(connection: IORedis, geoRedis: IORedis) {
  const location = new LocationService(geoRedis);
  const worker = new Worker(
    QUEUE_NAMES.OFFER_EXPIRY,
    async (job: Job) => {
      const result = await expireOverdueOffers();
      await dispatchReadyOrders(location);
      if (result.expiredCount > 0) {
        console.log(
          `[offer-expiry-worker] job=${job.id} expired=${result.expiredCount} offers`
        );
      }
      return result;
    },
    {
      connection,
      concurrency: 1, // Sweeper runs sequentially to avoid overlapping updates
    }
  );

  worker.on("failed", (job, err) => {
    console.error(`[offer-expiry-worker] job=${job?.id} failed:`, err);
  });

  return worker;
}