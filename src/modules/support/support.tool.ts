import { eq } from "drizzle-orm";
import { db } from "../../db";
import {
  assignments,
  offers,
  orders,
  payments,
  riders,
  restaurants,
} from "../../db/schema";

export interface SupportOrderSnapshot {
  order: {
    id: string;
    customerId: string;
    restaurantId: string;
    status: string;
    total: number;
    delayReason: string | null;
    createdAt: Date;
    updatedAt: Date;
  };
  restaurant: {
    id: string;
    name: string;
  } | null;
  payment: {
    id: string;
    status: string;
    amount: number;
    providerRef: string | null;
    updatedAt: Date;
  } | null;
  assignment: {
    id: string;
    riderId: string;
    assignedAt: Date;
  } | null;
  rider: {
    id: string;
    activeCount: number;
    capacity: number;
    isOnline?: boolean;
  } | null;
  offerCounts: {
    pending: number;
    accepted: number;
    expired: number;
    total: number;
  };
  toolCalls: string[];
}

export class SupportTools {
  async getOrderSnapshot(orderId: string): Promise<SupportOrderSnapshot | null> {
    const toolCalls: string[] = [];

    toolCalls.push("orders.findById");
    const [order] = await db
      .select({
        id: orders.id,
        customerId: orders.customerId,
        restaurantId: orders.restaurantId,
        status: orders.status,
        total: orders.total,
        delayReason: orders.delayReason,
        createdAt: orders.createdAt,
        updatedAt: orders.updatedAt,
      })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    if (!order) {
      return null;
    }

    toolCalls.push("restaurants.findById");
    const [restaurant] = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
      })
      .from(restaurants)
      .where(eq(restaurants.id, order.restaurantId))
      .limit(1);

    toolCalls.push("payments.findByOrderId");
    const [payment] = await db
      .select({
        id: payments.id,
        status: payments.status,
        amount: payments.amount,
        providerRef: payments.providerEventId,
        updatedAt: payments.updatedAt,
      })
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .limit(1);

    toolCalls.push("assignments.findByOrderId");
    const [assignment] = await db
      .select({
        id: assignments.id,
        riderId: assignments.riderId,
        assignedAt: assignments.assignedAt,
      })
      .from(assignments)
      .where(eq(assignments.orderId, order.id))
      .limit(1);

    let rider: SupportOrderSnapshot["rider"] = null;
    if (assignment) {
      toolCalls.push("riders.findById");
      const [riderRow] = await db
        .select({
          id: riders.id,
          activeCount: riders.activeCount,
          capacity: riders.capacity,
        })
        .from(riders)
        .where(eq(riders.id, assignment.riderId))
        .limit(1);

      rider = riderRow ?? null;
    }

    toolCalls.push("offers.listByOrderId");
    const orderOffers = await db
      .select({ status: offers.status })
      .from(offers)
      .where(eq(offers.orderId, order.id));

    const offerCounts = {
      pending: orderOffers.filter((o) => o.status === "PENDING").length,
      accepted: orderOffers.filter((o) => o.status === "ACCEPTED").length,
      expired: orderOffers.filter((o) => o.status === "EXPIRED").length,
      total: orderOffers.length,
    };

    return {
      order,
      restaurant: restaurant ?? null,
      payment: payment ?? null,
      assignment: assignment ?? null,
      rider,
      offerCounts,
      toolCalls,
    };
  }
}