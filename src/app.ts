import cors from "@fastify/cors";
import Fastify from "fastify";
import { pool } from "./db";
import { AppError } from "./lib/errors";
import { getLoggerOptions } from "./lib/logger";
import { registerAuthRoutes } from "./modules/auth/auth.routes";
import { registerRestaurantRoutes } from "./modules/restaurants/restaurant.routes";
import { registerUserRoutes } from "./modules/users/user.routes";
import { authPlugin } from "./plugins/auth.plugin";
import { databasePlugin } from "./plugins/database.plugin";
import { redisPlugin } from "./plugins/redis.plugin";
import { swaggerPlugin } from "./plugins/swagger.plugin";
import { registerOrderRoutes } from "./modules/orders/order.routes";
import { registerRiderRoutes } from "./modules/riders/rider.routes";
import { registerDispatchRoutes } from "./modules/dispatch/dispatch.routes";
import { registerTrackingRoutes } from "./modules/tracking/tracking.routes";
import { registerEvalRoutes } from "./modules/eval/eval.routes";
import { registerPaymentRoutes } from "./modules/payments/payment.routes";

import { supportRoutes } from "./modules/support/support.routes";

export async function buildApp() {
  const app = Fastify({
    trustProxy: (_address: string, hop: number) => hop === 0,
    logger: getLoggerOptions(),
  });

  // Preserve raw bytes for HMAC webhook signature verification (Phase 10)
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (req, body, done) => {
      (req as typeof req & { rawBody?: Buffer }).rawBody = body as Buffer;
      try {
        const text = (body as Buffer).toString("utf8");
        done(null, text.length ? JSON.parse(text) : {});
      } catch (err) {
        done(new AppError(400, "INVALID_JSON", "Request body is not valid JSON"), undefined);
      }
    }
  );

  await app.register(cors, { origin: true });
  await app.register(swaggerPlugin);

  await app.register(databasePlugin);
  await app.register(redisPlugin);
  await app.register(authPlugin);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        success: false,
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });
    }

    const fastifyErr = err as { statusCode?: number; code?: string; message?: string };
    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return reply.code(fastifyErr.statusCode).send({
        success: false,
        error: {
          code: fastifyErr.code ?? "BAD_REQUEST",
          message: fastifyErr.message ?? "Invalid request",
        },
      });
    }

    app.log.error(err);
    return reply.code(500).send({
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Unexpected server error",
      },
    });
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ success: false, error: { code: "NOT_FOUND", message: "Route not found" } })
  );

  // Bonus: rate limiting on login and AI support
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0]!;
    const limit = path === "/api/support/ask" ? 20 : path === "/api/auth/login" ? 30 : 0;
    if (!limit) return;
    const key = `rate:${path}:${req.ip}`;
    const res = await app.redis.multi().incr(key).expire(key, 60, "NX").exec();
    if (Number(res?.[0]?.[1]) > limit) {
      throw new AppError(429, "RATE_LIMITED", "Too many requests, try again in a minute");
    }
  });

  app.get("/health", async (_request, reply) => {
    let dbOk = false;
    let redisOk = false;

    try {
      await pool.query("SELECT 1");
      dbOk = true;
    } catch (err) {
      app.log.error({ err }, "Healthcheck failed for PostgreSQL");
    }

    try {
      const pong = await app.redis.ping();
      redisOk = pong === "PONG";
    } catch (err) {
      app.log.error({ err }, "Healthcheck failed for Redis");
    }

    const healthy = dbOk && redisOk;
    return reply.code(healthy ? 200 : 503).send({
      success: healthy,
      status: healthy ? "ok" : "degraded",
      checks: {
        postgres: dbOk ? "up" : "down",
        redis: redisOk ? "up" : "down",
      },
    });
  });

  // Phase 3 - Phase 4 routes
  await registerAuthRoutes(app);
  await registerUserRoutes(app);
  await registerRestaurantRoutes(app);
  await registerOrderRoutes(app);
  await registerRiderRoutes(app);
  await registerDispatchRoutes(app);
  await registerTrackingRoutes(app);
  await registerEvalRoutes(app);
  await registerPaymentRoutes(app);
  await supportRoutes(app);

  return app;
}