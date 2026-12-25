import { llmAnswer } from "./support.llm";
import { OrderService } from "../orders/order.service";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../lib/errors";
import { supportAskSchema } from "./support.schema";
import { SupportService } from "./support.service";

export class SupportController {
  private readonly service: SupportService;

  constructor(service = new SupportService()) {
    this.service = service;
  }

  ask = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = supportAskSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid support request payload");
    }

    const { sub, role, riderId } = request.user;
    await new OrderService().getById(parsed.data.orderId, sub, role, riderId);

    const result = await this.service.ask({
      orderId: parsed.data.orderId,
      question: parsed.data.question,
      actorId: sub,
      actorRole: role,
    });

    const text = await llmAnswer(parsed.data.orderId, parsed.data.question, result);
    if (text) {
      result.answer = text;
      result.toolCalls.push("llm:get_order_snapshot");
    }

    return reply.status(200).send(result);
  };
}