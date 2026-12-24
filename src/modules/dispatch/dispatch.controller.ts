import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import { offerIdParamSchema, triggerDispatchSchema } from "./dispatch.schema";
import { DispatchService } from "./dispatch.service";

export class DispatchController {
  constructor(private readonly service: DispatchService) {}

  dispatch = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = triggerDispatchSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid dispatch request",
        z.flattenError(parsed.error)
      );
    }

    const result = await this.service.dispatchOrder(
      parsed.data.orderId,
      parsed.data.radiusKm,
      parsed.data.maxCandidates,
      parsed.data.offerTtlSeconds
    );
    return reply.code(200).send({ success: true, data: result });
  };

  myOffers = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user.riderId) {
      throw new AppError(403, "FORBIDDEN", "Rider profile required");
    }
    const offers = await this.service.listMyOffers(request.user.riderId);
    return reply.send({ success: true, data: offers });
  };

  accept = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user.riderId) {
      throw new AppError(403, "FORBIDDEN", "Rider profile required");
    }
    const params = offerIdParamSchema.safeParse(request.params);
    if (!params.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid offer ID");
    }

    const result = await this.service.acceptOffer(params.data.offerId, request.user.riderId);
    return reply.send({ success: true, data: result });
  };

  reject = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user.riderId) {
      throw new AppError(403, "FORBIDDEN", "Rider profile required");
    }
    const params = offerIdParamSchema.safeParse(request.params);
    if (!params.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid offer ID");
    }

    const result = await this.service.rejectOffer(params.data.offerId, request.user.riderId);
    return reply.send({ success: true, data: result });
  };
}