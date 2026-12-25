import type { FastifyInstance } from "fastify";
import { SupportController } from "./support.controller";

export async function supportRoutes(app: FastifyInstance) {
  const controller = new SupportController();

  app.post("/api/support/ask", { preHandler: [app.authenticate] }, controller.ask);
}