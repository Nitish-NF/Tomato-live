// Put this in your workers folder.
import { and, asc, eq, gt, lt, notExists } from "drizzle-orm";
import { db } from "../db";
import { assignments, offers, orders, outboxEvents, riders } from "../db/schema";
import type { LocationService } from "../modules/riders/location.service";

const RADIUS_KM = 5;
const OFFER_TTL_MS = 30_000;
const REOFFER_AFTER_MS = 60_000;

/** Offers one READY order to one rider. Safe to call repeatedly or in parallel. */
export async function dispatchNext(orderId: string, location: LocationService): Promise<boolean> {
  return db.transaction(async (tx) => {
    // The order lock serialises dispatch, accept and cancel for this order
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order || order.status !== "READY") return false;

    const [assigned] = await tx
      .select({ id: assignments.id })
      .from(assignments)
      .where(eq(assignments.orderId, orderId));
    if (assigned) return false;

    const previous = await tx.select().from(offers).where(eq(offers.orderId, orderId));
    const now = Date.now();
    if (previous.some((o) => o.status === "PENDING" && o.expiresAt.getTime() > now)) return false;

    // Clear any overdue offer so the one-pending-per-order index is free
    await tx
      .update(offers)
      .set({ status: "EXPIRED" })
      .where(and(eq(offers.orderId, orderId), eq(offers.status, "PENDING")));

    const lastOffered = new Map(previous.map((o) => [o.riderId, o.createdAt.getTime()]));
    const nearby = await location.findNearby(order.pickupLat, order.pickupLng, RADIUS_KM, 500);

    // Never-offered riders first (nearest first), then the longest-ago offered
    const candidates = nearby
      .filter((r) => now - (lastOffered.get(r.riderId) ?? 0) >= REOFFER_AFTER_MS)
      .sort((a, b) => (lastOffered.get(a.riderId) ?? 0) - (lastOffered.get(b.riderId) ?? 0));

    for (const { riderId } of candidates) {
      // skipLocked avoids deadlocks between parallel dispatches
      const [rider] = await tx
        .select()
        .from(riders)
        .where(and(eq(riders.id, riderId), lt(riders.activeCount, riders.capacity)))
        .for("update", { skipLocked: true });
      if (!rider) continue;

      // Live offers count against capacity too
      const pending = await tx
        .select({ id: offers.id })
        .from(offers)
        .where(
          and(
            eq(offers.riderId, riderId),
            eq(offers.status, "PENDING"),
            gt(offers.expiresAt, new Date())
          )
        );
      if (rider.activeCount + pending.length >= rider.capacity) continue;

      const fresh = {
        status: "PENDING" as const,
        expiresAt: new Date(Date.now() + OFFER_TTL_MS),
        createdAt: new Date(),
      };
      const [offer] = await tx
        .insert(offers)
        .values({ orderId, riderId, ...fresh })
        .onConflictDoUpdate({ target: [offers.orderId, offers.riderId], set: fresh })
        .returning();
      if (!offer) return false;

      await tx.insert(outboxEvents).values({
        eventType: "dispatch.offers_created",
        payload: { orderId, offerIds: [offer.id], riderIds: [riderId] },
      });
      return true;
    }
    return false;
  });
}

/** Catches expiry, rejection, and orders that found no rider earlier. */
export async function dispatchReadyOrders(location: LocationService): Promise<void> {
  const waiting = await db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.status, "READY"),
        notExists(db.select().from(assignments).where(eq(assignments.orderId, orders.id))),
        notExists(
          db
            .select()
            .from(offers)
            .where(
              and(
                eq(offers.orderId, orders.id),
                eq(offers.status, "PENDING"),
                gt(offers.expiresAt, new Date())
              )
            )
        )
      )
    )
    .orderBy(asc(orders.updatedAt));

  for (const { id } of waiting) {
    try {
      await dispatchNext(id, location);
    } catch (err) {
      console.error(`[dispatch] order=${id} failed:`, err);
    }
  }
}
