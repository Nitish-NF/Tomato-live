// payment.schema.ts
import { z } from "zod";

export const initiatePaymentSchema = z.object({
  orderId: z.string().uuid(),
});

export const orderPaymentParamSchema = z.object({
  orderId: z.string().uuid(),
});

export const reconcilePaymentSchema = z.object({
  orderId: z.string().uuid(),
  providerStatus: z.enum(["PENDING", "SUCCEEDED", "FAILED", "REFUNDED"]),
});

export const webhookPayloadSchema = z.object({
  id: z.string().min(1),
  type: z.enum([
    "payment_intent.succeeded",
    "payment.succeeded",
    "payment_intent.payment_failed",
    "payment.failed",
    "charge.refunded",
    "payment.refunded",
  ]),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number().int().positive(),
    providerRef: z.string().optional(),
  }),
});