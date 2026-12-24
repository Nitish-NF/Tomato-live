import type { FastifyInstance } from "fastify";
import { RestaurantController } from "./restaurant.controller";

export async function registerRestaurantRoutes(app: FastifyInstance) {
  const controller = new RestaurantController();

  app.get("/api/restaurants", controller.list);
  app.get("/api/restaurants/:id", controller.getById);
  app.post(
    "/api/restaurants",
    { preHandler: [app.requireRole(["restaurant", "admin"])] },
    controller.create
  );
  app.patch(
    "/api/restaurants/:id",
    { preHandler: [app.requireRole(["restaurant", "admin"])] },
    controller.update
  );
  app.patch(
    "/api/restaurants/:id/availability",
    { preHandler: [app.requireRole(["restaurant", "admin"])] },
    controller.setAvailability
  );
}