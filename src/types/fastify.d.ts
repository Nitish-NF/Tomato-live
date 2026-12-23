import type Redis from "ioredis";
import type { JwtUserPayload, UserRole } from "./common.types";

declare module "fastify" {
  interface FastifyInstance {
    redis: Redis;
    authenticate: (request: import("fastify").FastifyRequest) => Promise<void>;
    requireRole: (
      roles: UserRole[]
    ) => (request: import("fastify").FastifyRequest) => Promise<void>;
  }

  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: JwtUserPayload;
    user: JwtUserPayload;
  }
}