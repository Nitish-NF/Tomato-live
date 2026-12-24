import { AppError } from "../../lib/errors";
import { offerIdParamSchema } from "./dispatch.schema";
import type { FastifyInstance } from "fastify";
import { DispatchController } from "./dispatch.controller";
import { DispatchService } from "./dispatch.service";

export async function registerDispatchRoutes(app: FastifyInstance) {
  const service = new DispatchService(app.redis);
  const controller = new DispatchController(service);

  const rider = { preHandler: [app.requireRole(["rider"])] };
  const own = (params: unknown, riderId?: string) => {
    const { id } = params as { id: string };
    if (!riderId || id !== riderId) throw new AppError(403, "FORBIDDEN", "Not your rider profile");
    return id;
  };
  app.get("/api/riders/:id/offers", rider, async (req) => {
    const list = await service.listMyOffers(own(req.params, req.user.riderId));
    return { offers: list.map((o) => ({ offer_id: o.id, order_id: o.orderId })) };
  });
  app.post("/api/riders/:id/offers/:offerId/accept", rider, async (req) => {
    const id = own(req.params, req.user.riderId);
    const parsed = offerIdParamSchema.safeParse(req.params);
    if (!parsed.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid offer ID");
    return service.acceptOffer(parsed.data.offerId, id);
  });
  app.get(
    "/api/dispatch/offers/me",
    { preHandler: [app.requireRole(["rider"])] },
    controller.myOffers
  );
  app.post(
    "/api/dispatch/offers/:offerId/accept",
    { preHandler: [app.requireRole(["rider"])] },
    controller.accept
  );
  app.post(
    "/api/dispatch/offers/:offerId/reject",
    { preHandler: [app.requireRole(["rider"])] },
    controller.reject
  );
}