import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import { updateProfileSchema } from "./user.schema";
import { UserService } from "./user.service";

export class UserController {
  constructor(private readonly service = new UserService()) {}

  getMe = async (request: FastifyRequest, reply: FastifyReply) => {
    const profile = await this.service.getMe(request.user.sub);
    return reply.send({ success: true, data: profile });
  };

  updateMe = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid profile payload",
        z.flattenError(parsed.error)
      );
    }
    const profile = await this.service.updateMe(request.user.sub, parsed.data);
    return reply.send({ success: true, data: profile });
  };

  getById = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const profile = await this.service.getById(id);
    return reply.send({ success: true, data: profile });
  };
}