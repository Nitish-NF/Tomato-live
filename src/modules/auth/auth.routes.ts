import type { FastifyInstance } from "fastify";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";

export async function registerAuthRoutes(app: FastifyInstance) {
  const service = new AuthService(app);
  const controller = new AuthController(service);

  app.post("/api/auth/register", controller.register);
  app.post("/api/auth/login", controller.login);
  app.get("/api/auth/me", { preHandler: [app.authenticate] }, controller.me);
}