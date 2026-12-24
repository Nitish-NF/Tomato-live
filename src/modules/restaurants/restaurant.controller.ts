import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import {
  availabilitySchema,
  createRestaurantSchema,
  updateRestaurantSchema,
} from "./restaurant.schema";
import { RestaurantService } from "./restaurant.service";

export class RestaurantController {
  constructor(private readonly service = new RestaurantService()) {}

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createRestaurantSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid restaurant payload",
        z.flattenError(parsed.error)
      );
    }

    const created = await this.service.create({
      ownerId: request.user.sub,
      ...parsed.data,
    });
    return reply.code(201).send({ success: true, data: created });
  };

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = request.query as { open?: string };
    const onlyOpen = query.open === "true" ? true : undefined;
    const rows = await this.service.list(onlyOpen);
    return reply.send({ success: true, data: rows });
  };

  getById = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const row = await this.service.getById(id);
    return reply.send({ success: true, data: row });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = updateRestaurantSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid restaurant update payload",
        z.flattenError(parsed.error)
      );
    }

    const updated = await this.service.update(
      id,
      request.user.sub,
      request.user.role,
      parsed.data
    );
    return reply.send({ success: true, data: updated });
  };

  setAvailability = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = availabilitySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid availability payload",
        z.flattenError(parsed.error)
      );
    }

    const updated = await this.service.update(
      id,
      request.user.sub,
      request.user.role,
      { isOpen: parsed.data.isOpen }
    );
    return reply.send({ success: true, data: updated });
  };
}