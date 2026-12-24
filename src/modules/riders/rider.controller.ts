import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import {
  nearbyRidersQuerySchema,
  updateCapacitySchema,
  updateLocationSchema,
} from "./rider.schema";
import { RiderService } from "./rider.service";

export class RiderController {
  constructor(private readonly service: RiderService) {}

  getMe = async (request: FastifyRequest, reply: FastifyReply) => {
    const profile = await this.service.getMyProfile(request.user.sub);
    return reply.send({ success: true, data: profile });
  };

  updateLocation = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (id !== request.user.riderId) {
      throw new AppError(403, "FORBIDDEN", "Not your rider profile");
    }
    const parsed = updateLocationSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid location coordinates",
        z.flattenError(parsed.error)
      );
    }

    const updated = await this.service.updateMyLocation(
      request.user.sub,
      parsed.data.lat,
      parsed.data.lng
    );
    return reply.send({ success: true, data: updated });
  };

  goOffline = async (request: FastifyRequest, reply: FastifyReply) => {
    const result = await this.service.setOffline(request.user.sub);
    return reply.send({ success: true, data: result });
  };

  updateCapacity = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = updateCapacitySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid capacity payload",
        z.flattenError(parsed.error)
      );
    }

    const updated = await this.service.updateCapacity(
      request.user.sub,
      parsed.data.capacity
    );
    return reply.send({ success: true, data: updated });
  };

  nearby = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = nearbyRidersQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid nearby query parameters",
        z.flattenError(parsed.error)
      );
    }

    const riders = await this.service.findNearby(
      parsed.data.lat,
      parsed.data.lng,
      parsed.data.radiusKm,
      parsed.data.limit
    );
    return reply.send({ success: true, data: riders });
  };
}