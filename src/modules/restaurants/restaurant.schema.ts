import { z } from "zod";

export const createRestaurantSchema = z.object({
  name: z.string().trim().min(2).max(160),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  isOpen: z.boolean().optional().default(true),
});

export const updateRestaurantSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    isOpen: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one field must be provided",
  });

export const availabilitySchema = z.object({
  isOpen: z.boolean(),
});