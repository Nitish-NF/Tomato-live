import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { db } from "../../db";
import { assignments, offers, orders, outboxEvents, riders } from "../../db/schema";
import type { AssignmentRecord, OfferRecord } from "./dispatch.types";

export class DispatchRepository {
  async findOrderById(orderId: string) {
    const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
    return row ?? null;
  }

  async findEligibleRiders(candidateIds: string[]) {
    if (candidateIds.length === 0) return [];
    return db
      .select()
      .from(riders)
      .where(
        and(
          inArray(riders.id, candidateIds),
          lt(riders.activeCount, riders.capacity)
        )
      );
  }

  async createOffersWithOutbox(
    orderId: string,
    riderIds: string[],
    expiresAt: Date
  ): Promise<OfferRecord[]> {
    if (riderIds.length === 0) return [];

    return db.transaction(async (tx) => {
      const created: OfferRecord[] = [];
      for (const riderId of riderIds) {
        const [offer] = await tx
          .insert(offers)
          .values({
            orderId,
            riderId,
            status: "PENDING",
            expiresAt,
          })
          .onConflictDoNothing()
          .returning();

        if (offer) {
          created.push(offer);
        }
      }

      if (created.length > 0) {
        await tx.insert(outboxEvents).values({
          eventType: "dispatch.offers_created",
          payload: {
            orderId,
            offerIds: created.map((o) => o.id),
            riderIds: created.map((o) => o.riderId),
            expiresAt: expiresAt.toISOString(),
          },
        });
      }

      return created;
    });
  }

  async listPendingOffersForRider(riderId: string): Promise<OfferRecord[]> {
    return db
      .select()
      .from(offers)
      .where(
        and(
          eq(offers.riderId, riderId),
          eq(offers.status, "PENDING"),
          gt(offers.expiresAt, new Date())
        )
      );
  }

  async findOfferById(offerId: string): Promise<OfferRecord | null> {
    const [row] = await db.select().from(offers).where(eq(offers.id, offerId));
    return row ?? null;
  }

  async acceptOfferAtomically(
    offerId: string,
    riderId: string
  ): Promise<{ assignment: AssignmentRecord; orderId: string } | { reason: string }> {
    return db.transaction(async (tx) => {
      const [found] = await tx.select({ orderId: offers.orderId }).from(offers)
        .where(and(eq(offers.id, offerId), eq(offers.riderId, riderId)));
      if (!found) return { reason: "OFFER_NOT_FOUND" };

      const [order] = await tx.select().from(orders).where(eq(orders.id, found.orderId)).for("update");
      if (order?.status !== "READY") return { reason: "ORDER_NOT_DISPATCHABLE" };

      const [offer] = await tx.select().from(offers).where(eq(offers.id, offerId)).for("update");

      if (!offer) {
        return { reason: "OFFER_NOT_FOUND" };
      }
      if (offer.status !== "PENDING") {
        return { reason: "OFFER_NOT_PENDING" };
      }
      if (new Date(offer.expiresAt).getTime() <= Date.now()) {
        await tx
          .update(offers)
          .set({ status: "EXPIRED" })
          .where(eq(offers.id, offerId));
        return { reason: "OFFER_EXPIRED" };
      }

      // 1. Reserve rider capacity atomically
      const [updatedRider] = await tx
        .update(riders)
        .set({ activeCount: sql`${riders.activeCount} + 1` })
        .where(and(eq(riders.id, riderId), lt(riders.activeCount, riders.capacity)))
        .returning();

      if (!updatedRider) {
        return { reason: "RIDER_AT_CAPACITY" };
      }

      // 2. Claim unique order assignment (one winner per orderId)
      const [assignment] = await tx
        .insert(assignments)
        .values({
          orderId: offer.orderId,
          riderId,
        })
        .onConflictDoNothing()
        .returning();

      if (!assignment) {
        // Another rider already won the order; rollback activeCount increment
        throw new Error("ORDER_ALREADY_ASSIGNED");
      }

      // 3. Mark winning offer ACCEPTED and sibling pending offers CANCELLED
      await tx
        .update(offers)
        .set({ status: "ACCEPTED" })
        .where(eq(offers.id, offerId));

      await tx
        .update(offers)
        .set({ status: "CANCELLED" })
        .where(
          and(
            eq(offers.orderId, offer.orderId),
            eq(offers.status, "PENDING"),
            sql`${offers.id} <> ${offerId}`
          )
        );

      await tx.insert(outboxEvents).values({
        eventType: "dispatch.order_assigned",
        payload: {
          orderId: offer.orderId,
          riderId,
          assignmentId: assignment.id,
          offerId,
        },
      });

      return { assignment, orderId: offer.orderId };
    });
  }

  async rejectOffer(offerId: string, riderId: string): Promise<OfferRecord | null> {
    const [updated] = await db
      .update(offers)
      .set({ status: "REJECTED" })
      .where(
        and(
          eq(offers.id, offerId),
          eq(offers.riderId, riderId),
          eq(offers.status, "PENDING")
        )
      )
      .returning();
    return updated ?? null;
  }
}