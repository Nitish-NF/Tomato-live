import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  assignments,
  offers,
  orders,
  outboxEvents,
  payments,
  restaurants,
  riders,
} from "../../db/schema";
import { AppError } from "../../lib/errors";
import type { CreateOrderInput, OrderRecord } from "./order.types";
import type { OrderStatus } from "../../config/constants";

export class OrderRepository {
  async findRestaurantForOrder(restaurantId: string) {
    const [row] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId));
    return row ?? null;
  }

  async findPaymentByOrderId(orderId: string) {
    const [row] = await db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId));
    return row ?? null;
  }

  async createOrderWithPaymentAndOutbox(
    input: CreateOrderInput,
    pickupLat: number,
    pickupLng: number
  ): Promise<OrderRecord> {
    return db.transaction(async (tx) => {
      const [created] = await tx
        .insert(orders)
        .values({
          customerId: input.customerId,
          restaurantId: input.restaurantId,
          status: "PLACED",
          total: input.total,
          pickupLat,
          pickupLng,
          dropLat: input.dropLat,
          dropLng: input.dropLng,
          idempotencyKey: input.idempotencyKey,
        })
        .onConflictDoNothing()
        .returning();

      // A retry after a crash finds the order that was already committed
      if (!created && input.idempotencyKey) {
        const [existing] = await tx.select().from(orders).where(
          and(eq(orders.customerId, input.customerId), eq(orders.idempotencyKey, input.idempotencyKey))
        );
        if (existing) return existing;
      }

      if (!created) {
        throw new Error("Failed to create order");
      }

      await tx.insert(payments).values({
        orderId: created.id,
        amount: created.total,
        status: "PENDING",
      });

      await tx.insert(outboxEvents).values({
        eventType: "order.placed",
        payload: {
          orderId: created.id,
          restaurantId: created.restaurantId,
          customerId: created.customerId,
          pickupLat: created.pickupLat,
          pickupLng: created.pickupLng,
          total: created.total,
        },
      });

      return created;
    });
  }

  async findById(id: string): Promise<OrderRecord | null> {
    const [row] = await db.select().from(orders).where(eq(orders.id, id));
    return row ?? null;
  }

  async listByCustomer(customerId: string): Promise<OrderRecord[]> {
    return db
      .select()
      .from(orders)
      .where(eq(orders.customerId, customerId))
      .orderBy(desc(orders.createdAt));
  }

  async listByRestaurantOwner(ownerId: string): Promise<OrderRecord[]> {
    return db
      .select({
        id: orders.id,
        customerId: orders.customerId,
        restaurantId: orders.restaurantId,
        status: orders.status,
        total: orders.total,
        pickupLat: orders.pickupLat,
        pickupLng: orders.pickupLng,
        dropLat: orders.dropLat,
        dropLng: orders.dropLng,
        delayReason: orders.delayReason,
        createdAt: orders.createdAt,
        updatedAt: orders.updatedAt,
      })
      .from(orders)
      .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
      .where(eq(restaurants.ownerId, ownerId))
      .orderBy(desc(orders.createdAt));
  }

  async findAssignmentByOrderId(orderId: string) {
    const [row] = await db
      .select()
      .from(assignments)
      .where(eq(assignments.orderId, orderId));
    return row ?? null;
  }

  async updateStatusWithOutbox(
    orderId: string,
    expectedStatus: OrderStatus,
    nextStatus: OrderStatus,
    delayReason?: string
  ): Promise<OrderRecord> {
    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orders)
        .set({
          status: nextStatus,
          ...(delayReason ? { delayReason } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.id, orderId), eq(orders.status, expectedStatus)))
        .returning();

      if (!updated) {
        throw new AppError(
          409,
          "ORDER_STATE_CONFLICT",
          "Order status changed concurrently; retry transition"
        );
      }

      if (nextStatus === "CANCELLED") {
        await tx.update(offers).set({ status: "CANCELLED" })
          .where(and(eq(offers.orderId, orderId), eq(offers.status, "PENDING")));
      }
      if (nextStatus === "DELIVERED") {
        await tx.update(assignments).set({ deliveredAt: new Date() }).where(eq(assignments.orderId, orderId));
      }

      if (nextStatus === "DELIVERED" || nextStatus === "CANCELLED") {
        const [assignment] = await tx
          .select({ riderId: assignments.riderId })
          .from(assignments)
          .where(eq(assignments.orderId, orderId));

        if (assignment) {
          await tx
            .update(riders)
            .set({
              activeCount: sql`GREATEST(${riders.activeCount} - 1, 0)`,
            })
            .where(eq(riders.id, assignment.riderId));
        }
      }

      await tx.insert(outboxEvents).values({
        eventType: "order.status_changed",
        payload: {
          orderId,
          fromStatus: expectedStatus,
          toStatus: nextStatus,
          delayReason: delayReason ?? null,
        },
      });

      return updated;
    });
  }

  async listAll(limit = 100): Promise<OrderRecord[]> {
    return db
      .select({
        id: orders.id,
        customerId: orders.customerId,
        restaurantId: orders.restaurantId,
        status: orders.status,
        total: orders.total,
        pickupLat: orders.pickupLat,
        pickupLng: orders.pickupLng,
        dropLat: orders.dropLat,
        dropLng: orders.dropLng,
        delayReason: orders.delayReason,
        createdAt: orders.createdAt,
        updatedAt: orders.updatedAt,
      })
      .from(orders)
      .orderBy(desc(orders.createdAt))
      .limit(limit);
  }
}