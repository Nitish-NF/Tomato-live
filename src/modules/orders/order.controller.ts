import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../lib/errors";
import { runWithIdempotency } from "../../lib/idempotency";
import { OrderService } from "./order.service";
import {
  createOrderSchema,
  orderIdParamSchema,
  transitionOrderSchema,
} from "./order.schema";
import { serializeOrder } from "./order.types";

export class OrderController {
  constructor(private readonly service = new OrderService()) {}

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createOrderSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid order payload");
    }

    const endpoint = `POST:/api/orders:${request.user.sub}`;

    await runWithIdempotency(request, reply, endpoint, async () => {
      const order = await this.service.create({
        customerId: request.user.sub,
        idempotencyKey: String(request.headers["idempotency-key"] ?? "").trim() || undefined,
        restaurantId: parsed.data.restaurantId,
        total: parsed.data.total,
        pickupLat: parsed.data.pickupLat,
        pickupLng: parsed.data.pickupLng,
        dropLat: parsed.data.dropLat,
        dropLng: parsed.data.dropLng,
      });

      return {
        statusCode: 201,
        body: serializeOrder(order),
      };
    });
  };

  getById = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = orderIdParamSchema.safeParse(request.params);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid order ID");
    }

    const order = await this.service.getById(
      parsed.data.id,
      request.user.sub,
      request.user.role,
      request.user.riderId
    );
    return reply.send(serializeOrder(order));
  };

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const orders = await this.service.list(request.user.sub, request.user.role);
    return reply.send({ orders: orders.map(serializeOrder) });
  };

  transition = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = orderIdParamSchema.safeParse(request.params);
    const body = transitionOrderSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid status transition payload");
    }

    const order = await this.service.transition({
      orderId: params.data.id,
      nextStatus: body.data.status,
      actorId: request.user.sub,
      actorRole: request.user.role,
      actorRiderId: request.user.riderId,
      delayReason: body.data.delayReason,
    });

    return reply.send(serializeOrder(order));
  };
}