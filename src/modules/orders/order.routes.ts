import type { FastifyInstance } from "fastify";
import { OrderController } from "./order.controller";

export async function registerOrderRoutes(app: FastifyInstance) {
  const controller = new OrderController();

  app.post(
    "/api/orders",
    { preHandler: [app.requireRole(["customer", "admin"])] },
    controller.create
  );
  app.get(
    "/api/orders",
    { preHandler: [app.authenticate] },
    controller.list
  );
  app.get(
    "/api/orders/:id",
    { preHandler: [app.authenticate] },
    controller.getById
  );
  app.post(
    "/api/orders/:id/status",
    { preHandler: [app.requireRole(["restaurant", "rider", "admin", "customer"])] },
    controller.transition
  );
}