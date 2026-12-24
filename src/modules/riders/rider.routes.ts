import type { FastifyInstance } from "fastify";
import { RiderController } from "./rider.controller";
import { RiderService } from "./rider.service";

export async function registerRiderRoutes(app: FastifyInstance) {
  const service = new RiderService(app.redis);
  const controller = new RiderController(service);

  app.get("/api/riders/me", { preHandler: [app.requireRole(["rider"])] }, controller.getMe);
  app.post(
    "/api/riders/:id/location",
    { preHandler: [app.requireRole(["rider"])] },
    controller.updateLocation
  );
  app.post(
    "/api/riders/me/offline",
    { preHandler: [app.requireRole(["rider"])] },
    controller.goOffline
  );
  app.patch(
    "/api/riders/me/capacity",
    { preHandler: [app.requireRole(["rider"])] },
    controller.updateCapacity
  );
  app.get(
    "/api/riders/nearby",
    { preHandler: [app.requireRole(["admin", "restaurant"])] },
    controller.nearby
  );
}