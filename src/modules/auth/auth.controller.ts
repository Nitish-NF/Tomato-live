import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import { loginSchema, registerSchema } from "./auth.schema";
import { AuthService } from "./auth.service";

export class AuthController {
  constructor(private readonly service: AuthService) {}

  register = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid registration payload",
        z.flattenError(parsed.error)
      );
    }

    const result = await this.service.register(parsed.data);
    return reply.code(201).send({ success: true, data: result });
  };

  login = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid login payload",
        z.flattenError(parsed.error)
      );
    }

    const result = await this.service.login(parsed.data);
    return reply.send({ success: true, data: result });
  };

  me = async (request: FastifyRequest, reply: FastifyReply) => {
    return reply.send({ success: true, data: request.user });
  };
}