import fastifyJwt from "@fastify/jwt";
import type { FastifyInstance, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { env } from "../config/env";
import { AppError } from "../lib/errors";
import type { UserRole } from "../types/common.types";

async function authPluginImpl(app: FastifyInstance) {
  await app.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: "24h" },
  });

  app.decorate("authenticate", async (request: FastifyRequest) => {
    try {
      await request.jwtVerify();
    } catch {
      throw new AppError(401, "UNAUTHORIZED", "Invalid or missing bearer token");
    }
  });

  app.decorate("requireRole", (roles: UserRole[]) => {
    return async (request: FastifyRequest) => {
      await app.authenticate(request);
      if (!roles.includes(request.user.role)) {
        throw new AppError(403, "FORBIDDEN", "Insufficient role permissions");
      }
    };
  });
}

export const authPlugin = fp(authPluginImpl, {
  name: "auth-plugin",
});