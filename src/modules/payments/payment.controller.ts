// payment.controller.ts
import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../lib/errors";
import { runWithIdempotency } from "../../lib/idempotency";
import { PaymentService } from "./payment.service";
import {
  initiatePaymentSchema,
  orderPaymentParamSchema,
  reconcilePaymentSchema,
} from "./payment.schema";
import { WebhookHandler } from "./webhook.handler";

export class PaymentController {
  constructor(
    private readonly service = new PaymentService(),
    private readonly createWebhookHandler: (req: FastifyRequest) => WebhookHandler
  ) {}

  initiate = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = initiatePaymentSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid payment initiation payload");
    }

    await runWithIdempotency(
      request,
      reply,
      `POST:/api/payments/initiate:${request.user.sub}`,
      async () => ({
        statusCode: 201,
        body: await this.service.initiate(
          parsed.data.orderId,
          request.user.sub,
          request.user.role
        ),
      })
    );
  };

  getByOrder = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = orderPaymentParamSchema.safeParse(request.params);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid order ID");
    }

    const data = await this.service.getByOrderId(
      parsed.data.orderId,
      request.user.sub,
      request.user.role
    );
    return reply.send({ success: true, data });
  };

  reconcile = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = reconcilePaymentSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid reconciliation payload");
    }

    const data = await this.service.reconcile(
      parsed.data.orderId,
      parsed.data.providerStatus
    );
    return reply.send({ success: true, data });
  };

  webhook = async (request: FastifyRequest, reply: FastifyReply) => {
    const rawBody =
      (request as FastifyRequest & { rawBody?: Buffer }).rawBody ??
      Buffer.alloc(0);

    const sigHeader =
      (request.headers["x-signature"] as string | undefined) ??
      (request.headers["stripe-signature"] as string | undefined);

    const idempotencyHeader = request.headers["idempotency-key"] as string | undefined;

    const handler = this.createWebhookHandler(request);
    const data = await handler.handle({
      rawBody,
      signatureHeader: sigHeader,
      idempotencyHeader,
    });

    return reply.send({ success: true, data });
  };
}