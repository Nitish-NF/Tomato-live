import type { FastifyInstance } from "fastify";
import { UserController } from "./user.controller";

export async function registerUserRoutes(app: FastifyInstance) {
  const controller = new UserController();

  app.get("/api/users/me", { preHandler: [app.authenticate] }, controller.getMe);
  app.patch("/api/users/me", { preHandler: [app.authenticate] }, controller.updateMe);
  app.get(
    "/api/users/:id",
    { preHandler: [app.requireRole(["admin"])] },
    controller.getById
  );
}