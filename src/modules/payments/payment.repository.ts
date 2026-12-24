import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { orders, outboxEvents, payments, webhookEvents } from "../../db/schema";
import { AppError } from "../../lib/errors";
import type { PaymentStatus } from "./payment.types";

export class PaymentRepository {
  async findOrder(orderId: string) {
    const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
    return row ?? null;
  }

  async findByOrderId(orderId: string) {
    const [row] = await db.select().from(payments).where(eq(payments.orderId, orderId));
    return row ?? null;
  }

  async createOrGetPending(orderId: string, amount: number, providerEventId: string) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, orderId));

      if (existing) return existing;

      const [created] = await tx
        .insert(payments)
        .values({ orderId, amount, status: "PENDING", providerEventId })
        .returning();

      return created;
    });
  }

  async applyWebhookOutcomeTx(params: {
    eventId: string;
    orderId: string;
    eventType: string;
    targetStatus: Exclude<PaymentStatus, "PENDING">;
    providerRef?: string;
    payloadHash: string;
    amount: number;
  }) {
    const { eventId, orderId, eventType, targetStatus, providerRef, payloadHash } = params;

    return db.transaction(async (tx) => {
      const insertedRows = await tx
        .insert(webhookEvents)
        .values({
          eventId,
          provider: "sandbox",
          eventType,
          payloadHash,
          status: "PROCESSING",
        })
        .onConflictDoNothing()
        .returning({ eventId: webhookEvents.eventId });

      if (insertedRows.length === 0) {
        const [current] = await tx
          .select()
          .from(payments)
          .where(eq(payments.orderId, orderId));
        return { duplicate: true, payment: current ?? null };
      }

      const [order] = await tx
        .select({ id: orders.id, total: orders.total })
        .from(orders)
        .where(eq(orders.id, orderId));

      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      if (order.total !== params.amount) {
        throw new AppError(400, "AMOUNT_MISMATCH", "Amount does not match order");
      }

      const statusGuard =
        targetStatus === "REFUNDED"
          ? sql`true`
          : targetStatus === "FAILED"
            ? sql`${payments.status} IN ('PENDING', 'FAILED')`
            : sql`${payments.status} != 'REFUNDED'`;

      let [updated] = await tx
        .update(payments)
        .set({
          status: targetStatus,
          ...(providerRef ? { providerRef } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(payments.orderId, orderId), statusGuard))
        .returning();

      let changed = Boolean(updated);
      if (!updated) {
        const [prior] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.orderId, orderId));
        changed = !prior;
        await tx
          .insert(payments)
          .values({
            orderId,
            amount: order.total,
            status: targetStatus,
            providerEventId: eventId,
            ...(providerRef ? { providerRef } : {}),
          })
          .onConflictDoNothing({ target: payments.orderId });

        const [existing] = await tx
          .select()
          .from(payments)
          .where(eq(payments.orderId, orderId));
        updated = existing;
      }

      if (changed) await tx.insert(outboxEvents).values({
        eventType:
          targetStatus === "SUCCEEDED"
            ? "payment.succeeded"
            : targetStatus === "REFUNDED"
              ? "payment.refunded"
              : "payment.failed",
        payload: {
          eventId,
          orderId,
          status: targetStatus,
          providerRef: providerRef ?? null,
        },
      });

      await tx
        .update(webhookEvents)
        .set({ status: "PROCESSED", processedAt: new Date() })
        .where(eq(webhookEvents.eventId, eventId));

      return { duplicate: false, payment: updated ?? null };
    });
  }

  async reconcileOrderPayment(orderId: string, providerStatus: PaymentStatus) {
    return db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, orderId));

      if (!payment) return null;
      if (payment.status === providerStatus) {
        return { reconciled: false, payment };
      }

      const [updated] = await tx
        .update(payments)
        .set({ status: providerStatus, updatedAt: new Date() })
        .where(eq(payments.id, payment.id))
        .returning();

      await tx.insert(outboxEvents).values({
        eventType: "payment.reconciled",
        payload: {
          orderId,
          previousStatus: payment.status,
          newStatus: providerStatus,
        },
      });

      return { reconciled: true, payment: updated };
    });
  }
}