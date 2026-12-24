// eval.controller.ts
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import { EvalService } from "./eval.service";

const orderIdSchema = z.object({ id: z.string().uuid() });

export class EvalController {
  constructor(private readonly service = new EvalService()) {}

  summary = async (_request: FastifyRequest, reply: FastifyReply) => {
    const data = await this.service.getSummary();
    return reply.send({ success: true, data });
  };

  orderAudit = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = orderIdSchema.safeParse(request.params);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid order ID");
    }

    const data = await this.service.getOrderAudit(parsed.data.id);
    if (!data) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    return reply.send({ success: true, data });
  };
}