import { z } from "zod";

export const triggerDispatchSchema = z.object({
  orderId: z.string().uuid(),
  radiusKm: z.coerce.number().positive().max(25).default(5),
  maxCandidates: z.coerce.number().int().min(1).max(10).default(5),
  offerTtlSeconds: z.coerce.number().int().min(10).max(120).default(30),
});

export const offerIdParamSchema = z.object({
  offerId: z.string().uuid(),
});