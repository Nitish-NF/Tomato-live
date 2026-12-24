import { z } from "zod";
import { ORDER_STATUS } from "../../config/constants";

export const createOrderSchema = z.object({
  restaurantId: z.string().uuid(),
  total: z.number().int().positive(),
  pickupLat: z.number().min(-90).max(90).optional(),
  pickupLng: z.number().min(-180).max(180).optional(),
  dropLat: z.number().min(-90).max(90),
  dropLng: z.number().min(-180).max(180),
});

export const transitionOrderSchema = z.object({
  status: z.enum(ORDER_STATUS),
  delayReason: z.string().trim().min(1).max(300).optional(),
});

export const orderIdParamSchema = z.object({
  id: z.string().uuid(),
});