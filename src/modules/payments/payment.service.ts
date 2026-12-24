import crypto from "node:crypto";
import { AppError } from "../../lib/errors";
import { PaymentRepository } from "./payment.repository";
import type { PaymentStatus } from "./payment.types";

export class PaymentService {
  constructor(private readonly repo = new PaymentRepository()) {}

  async initiate(orderId: string, actorId: string, actorRole: string) {
    const order = await this.repo.findOrder(orderId);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    if (actorRole !== "admin" && order.customerId !== actorId) {
      throw new AppError(403, "FORBIDDEN", "Not authorized to initiate payment");
    }

    const providerEventId = `pay_sandbox_${crypto.randomUUID().slice(0, 12)}`;
    const payment = await this.repo.createOrGetPending(
      order.id,
      order.total,
      providerEventId
    );

    if (!payment) {
      throw new AppError(
        500,
        "PAYMENT_INIT_FAILED",
        "Failed to initialize payment record"
      );
    }

    return {
      paymentId: payment.id,
      orderId: payment.orderId,
      amount: payment.amount,
      status: payment.status,
      providerRef: payment.providerEventId ?? providerEventId,
      mode: "sandbox",
    };
  }

  async getByOrderId(orderId: string, actorId: string, actorRole: string) {
    const order = await this.repo.findOrder(orderId);
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    if (actorRole !== "admin" && order.customerId !== actorId) {
      throw new AppError(403, "FORBIDDEN", "Not authorized to view this payment");
    }

    const payment = await this.repo.findByOrderId(orderId);
    if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found");
    return payment;
  }

  async reconcile(orderId: string, providerStatus: PaymentStatus) {
    const result = await this.repo.reconcileOrderPayment(orderId, providerStatus);
    if (!result) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found");
    return result;
  }
}