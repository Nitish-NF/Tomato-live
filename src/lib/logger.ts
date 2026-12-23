import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { env } from "../config/env";

export type AppLogger = FastifyBaseLogger;

export function getLoggerOptions() {
  return {
    level: env.NODE_ENV === "production" ? "info" : "debug",
    redact: {
      paths: ["req.headers.authorization", "req.headers['x-signature']"],
      remove: true,
    },
  };
}

export function getAppLogger(app: FastifyInstance): AppLogger {
  return app.log;
}