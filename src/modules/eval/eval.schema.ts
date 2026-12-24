import { z } from "zod";

export const runSimulationSchema = z.object({
  runId: z.string().trim().min(1).max(64).default("eval-run"),
  ridersCount: z.number().int().min(10).max(1000).default(120),
  restaurantsCount: z.number().int().min(1).max(200).default(25),
  ordersCount: z.number().int().min(10).max(2000).default(250),
  concurrency: z.number().int().min(1).max(100).default(40),
});

export const cleanupEvalSchema = z.object({
  runPrefix: z.string().trim().min(1).max(64).default("eval-"),
});