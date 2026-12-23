import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_HOST: z.string().default("localhost"),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 chars"),
  WEBHOOK_SECRET: z.string().default("whsec_aiopen_r2_test"),
  EVAL_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  RUN_IN_PROCESS_WORKERS: z
    .string()
    .transform((v) => v === "true")
    .default(true),
  OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(30),
  RIDER_OFFLINE_SECONDS: z.coerce.number().int().positive().default(60),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:", z.flattenError(parsed.error));
  process.exit(1);
}

export const env = {
  ...parsed.data,
  REDIS_URL:
    parsed.data.REDIS_URL ??
    `redis://${parsed.data.REDIS_HOST}:${parsed.data.REDIS_PORT}`,
};