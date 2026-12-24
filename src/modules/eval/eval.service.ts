import { eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { assignments, offers, orders, payments, riders } from "../../db/schema";

export interface EvalSummary {
  ordersTotal: number;
  ordersDelivered: number;
  ordersCancelled: number;
  assignmentsTotal: number;
  duplicateAssignments: number;
  offersAccepted: number;
  offersExpired: number;
  paymentsSucceeded: number;
  ridersOverCapacity: number;
  assignmentRate: number;
}

export class EvalService {
  async getSummary(): Promise<EvalSummary> {
    const [orderStats] = await db
      .select({
        total: sql<number>`COUNT(*)::int`,
        delivered: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'DELIVERED')::int`,
        cancelled: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'CANCELLED')::int`,
      })
      .from(orders);

    const [assignmentStats] = await db
      .select({
        total: sql<number>`COUNT(*)::int`,
        distinctOrders: sql<number>`COUNT(DISTINCT ${assignments.orderId})::int`,
      })
      .from(assignments);

    const [offerStats] = await db
      .select({
        accepted: sql<number>`COUNT(*) FILTER (WHERE ${offers.status} = 'ACCEPTED')::int`,
        expired: sql<number>`COUNT(*) FILTER (WHERE ${offers.status} = 'EXPIRED')::int`,
      })
      .from(offers);

    const [paymentStats] = await db
      .select({
        succeeded: sql<number>`COUNT(*) FILTER (WHERE ${payments.status} = 'SUCCEEDED')::int`,
      })
      .from(payments);

    const [riderStats] = await db
      .select({
        overCapacity: sql<number>`COUNT(*) FILTER (WHERE ${riders.activeCount} > ${riders.capacity})::int`,
      })
      .from(riders);

    const ordersTotal = orderStats?.total ?? 0;
    const assignmentsTotal = assignmentStats?.total ?? 0;
    const distinctOrders = assignmentStats?.distinctOrders ?? 0;
    const duplicateAssignments = Math.max(0, assignmentsTotal - distinctOrders);

    return {
      ordersTotal,
      ordersDelivered: orderStats?.delivered ?? 0,
      ordersCancelled: orderStats?.cancelled ?? 0,
      assignmentsTotal,
      duplicateAssignments,
      offersAccepted: offerStats?.accepted ?? 0,
      offersExpired: offerStats?.expired ?? 0,
      paymentsSucceeded: paymentStats?.succeeded ?? 0,
      ridersOverCapacity: riderStats?.overCapacity ?? 0,
      assignmentRate: ordersTotal > 0 ? Number((distinctOrders / ordersTotal).toFixed(4)) : 0,
    };
  }

  async getOrderAudit(orderId: string) {
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    if (!order) return null;

    const orderOffers = await db.select().from(offers).where(eq(offers.orderId, orderId));
    const orderAssignments = await db
      .select()
      .from(assignments)
      .where(eq(assignments.orderId, orderId));
    const [payment] = await db.select().from(payments).where(eq(payments.orderId, orderId));

    return {
      order,
      offers: orderOffers,
      assignments: orderAssignments,
      payment: payment ?? null,
    };
  }
}