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
import { AppError } from "../../lib/errors";
import type { DelayCategory, SupportAskResponse } from "./support.schema";

export class SupportService {
  async ask(params: {
    orderId: string;
    question: string;
    actorId?: string;
    actorRole?: string;
  }): Promise<SupportAskResponse> {
    const toolCalls: string[] = [];

    toolCalls.push("orders.findById");
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, params.orderId))
      .limit(1);

    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    if (
      params.actorRole === "customer" &&
      params.actorId &&
      order.customerId !== params.actorId
    ) {
      throw new AppError(403, "FORBIDDEN", "Order does not belong to this customer");
    }

    toolCalls.push("payments.findByOrderId");
    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .limit(1);

    toolCalls.push("assignments.findByOrderId");
    const [assignment] = await db
      .select()
      .from(assignments)
      .where(eq(assignments.orderId, order.id))
      .limit(1);

    toolCalls.push("riders.findById");
    const [rider] = assignment
      ? await db
          .select()
          .from(riders)
          .where(eq(riders.id, assignment.riderId))
          .limit(1)
      : [undefined];

    toolCalls.push("restaurants.findById");
    const [restaurant] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, order.restaurantId))
      .limit(1);

    toolCalls.push("offers.listByOrderId");
    const orderOffers = await db
      .select()
      .from(offers)
      .where(eq(offers.orderId, order.id));

    const pendingOffers = orderOffers.filter((o) => o.status === "PENDING").length;
    const expiredOffers = orderOffers.filter((o) => o.status === "EXPIRED").length;
    const acceptedOffers = orderOffers.filter((o) => o.status === "ACCEPTED").length;

    const orderAgeMinutes = Math.max(
      0,
      Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60_000)
    );

    const { delayCategory, delayReason } = this.classifyDelay({
      status: order.status,
      paymentStatus: payment?.status ?? null,
      explicitDelayReason: order.delayReason,
      hasAssignment: Boolean(assignment),
      pendingOffers,
      expiredOffers,
      orderAgeMinutes,
    });

    const answer = this.buildGroundedAnswer({
      question: params.question,
      orderId: order.id,
      orderStatus: order.status,
      paymentStatus: payment?.status ?? null,
      restaurantName: restaurant?.name ?? null,
      assignment,
      rider,
      pendingOffers,
      expiredOffers,
      acceptedOffers,
      orderAgeMinutes,
      delayCategory,
      delayReason,
    });

    return {
      orderId: order.id,
      orderStatus: order.status,
      paymentStatus: payment?.status ?? null,
      delayCategory,
      delayReason,
      answer,
      facts: {
        hasAssignment: Boolean(assignment),
        riderId: assignment?.riderId ?? null,
        riderActiveCount: rider?.activeCount ?? null,
        riderCapacity: rider?.capacity ?? null,
        pendingOffers,
        expiredOffers,
        acceptedOffers,
        orderAgeMinutes,
      },
      toolCalls,
    };
  }

  private classifyDelay(input: {
    status: string;
    paymentStatus: string | null;
    explicitDelayReason: string | null;
    hasAssignment: boolean;
    pendingOffers: number;
    expiredOffers: number;
    orderAgeMinutes: number;
  }): { delayCategory: DelayCategory; delayReason: string | null } {
    if (input.status === "DELIVERED" || input.status === "CANCELLED") {
      return { delayCategory: "NONE", delayReason: input.explicitDelayReason };
    }

    if (input.explicitDelayReason === "PAYMENT_FAILED" || input.paymentStatus === "FAILED") {
      return {
        delayCategory: "PAYMENT_FAILURE",
        delayReason: "Payment failed; dispatch is blocked until payment succeeds.",
      };
    }

    if (input.status === "PICKED_UP") {
      return {
        delayCategory: "IN_TRANSIT_TRAFFIC",
        delayReason: input.explicitDelayReason ?? "Rider is in transit to customer.",
      };
    }

    if (!input.hasAssignment && input.expiredOffers > 0 && input.pendingOffers === 0) {
      return {
        delayCategory: "OFFER_TIMEOUT_REDISPATCH",
        delayReason:
          input.explicitDelayReason ??
          "Previous rider offers expired without acceptance; awaiting re-dispatch.",
      };
    }

    if (!input.hasAssignment && input.orderAgeMinutes >= 2) {
      return {
        delayCategory: "NO_RIDER_AVAILABLE",
        delayReason:
          input.explicitDelayReason ??
          "No rider has accepted an assignment yet.",
      };
    }

    if (input.status === "PLACED" && input.orderAgeMinutes >= 10) {
      return {
        delayCategory: "RESTAURANT_PREP_DELAY",
        delayReason:
          input.explicitDelayReason ??
          "Order has remained in PLACED state longer than expected.",
      };
    }

    return {
      delayCategory: "NONE",
      delayReason: input.explicitDelayReason,
    };
  }

  private buildGroundedAnswer(params: {
    question: string;
    orderId: string;
    orderStatus: string;
    paymentStatus: string | null;
    restaurantName: string | null;
    assignment: { riderId: string } | undefined;
    rider: { id: string; activeCount: number; capacity: number } | undefined;
    pendingOffers: number;
    expiredOffers: number;
    acceptedOffers: number;
    orderAgeMinutes: number;
    delayCategory: DelayCategory;
    delayReason: string | null;
  }): string {
    const locationPart = params.assignment
      ? `assigned to rider ${params.assignment.riderId}${
          params.rider
            ? ` (load ${params.rider.activeCount}/${params.rider.capacity})`
            : ""
        }`
      : params.pendingOffers > 0
        ? `awaiting acceptance on ${params.pendingOffers} pending rider offer(s)`
        : "not yet assigned to a rider";

    const paymentPart = params.paymentStatus
      ? `payment status is ${params.paymentStatus}`
      : "no payment record is recorded yet";

    const restaurantPart = params.restaurantName
      ? ` at ${params.restaurantName}`
      : "";

    const delayPart =
      params.delayCategory !== "NONE" && params.delayReason
        ? ` Delay classification: ${params.delayCategory} (${params.delayReason}).`
        : "";

    return `Order ${params.orderId}${restaurantPart} is currently ${params.orderStatus} (${params.orderAgeMinutes}m old), ${paymentPart}, and is ${locationPart}. Offers: ${params.acceptedOffers} accepted, ${params.pendingOffers} pending, ${params.expiredOffers} expired.${delayPart}`;
  }
}