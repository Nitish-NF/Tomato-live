// payment.types.ts
export type PaymentStatus = "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED";

export interface PaymentRecord {
  id: string;
  orderId: string;
  amount: number;
  status: PaymentStatus;
  providerRef: string | null;
  updatedAt: Date;
}

export interface WebhookResult {
  received: boolean;
  duplicate: boolean;
  eventId: string;
  orderId: string;
  paymentStatus: string;
}