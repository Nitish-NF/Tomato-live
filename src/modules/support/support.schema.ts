import { z } from "zod";

export const supportAskSchema = z.object({
  orderId: z.string().uuid(),
  question: z.string().trim().min(1).max(500),
});

export type SupportAskInput = z.infer<typeof supportAskSchema>;

export type DelayCategory =
  | "NONE"
  | "PAYMENT_FAILURE"
  | "NO_RIDER_AVAILABLE"
  | "RESTAURANT_PREP_DELAY"
  | "OFFER_TIMEOUT_REDISPATCH"
  | "IN_TRANSIT_TRAFFIC";

export interface SupportAskResponse {
  orderId: string;
  orderStatus: string;
  paymentStatus: string | null;
  delayCategory: DelayCategory;
  delayReason: string | null;
  answer: string;
  facts: {
    hasAssignment: boolean;
    riderId: string | null;
    riderActiveCount: number | null;
    riderCapacity: number | null;
    pendingOffers: number;
    expiredOffers: number;
    acceptedOffers: number;
    orderAgeMinutes: number;
  };
  toolCalls: string[];
}