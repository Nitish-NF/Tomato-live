// payment.routes.ts
import type { FastifyInstance } from "fastify";
import { PaymentController } from "./payment.controller";
import { PaymentService } from "./payment.service";
import { WebhookHandler } from "./webhook.handler";

export async function registerPaymentRoutes(app: FastifyInstance) {
  const controller = new PaymentController(
    new PaymentService(),
    (req) => new WebhookHandler(undefined, req.server.redis)
  );

  app.post(
    "/api/payments/initiate",
    { preHandler: [app.requireRole(["customer", "admin"])] },
    controller.initiate
  );

  app.get(
    "/api/payments/order/:orderId",
    { preHandler: [app.authenticate] },
    controller.getByOrder
  );

  app.post(
    "/api/payments/reconcile",
    { preHandler: [app.requireRole(["admin"])] },
    controller.reconcile
  );

  app.post("/api/payments/webhook", controller.webhook);
}