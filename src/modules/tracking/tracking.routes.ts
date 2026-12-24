import type { FastifyInstance } from "fastify";
import { EtaService } from "./eta.service";
import { TrackingService } from "./tracking.service";
import { TrackingController } from "./tracking.controller";

export async function registerTrackingRoutes(app: FastifyInstance) {
  const controller = new TrackingController(
    new TrackingService(new EtaService(), {
      async getRiderCoordinates(riderId) {
        const [pos] = await app.redis.geopos("riders:geo", riderId);
        return pos ? { lng: Number(pos[0]), lat: Number(pos[1]) } : null;
      },
    })
  );

  app.get(
    "/api/orders/:id/track",
    { preHandler: [app.authenticate] },
    controller.stream
  );
}