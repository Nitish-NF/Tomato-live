// eval.routes.ts
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../../config/env";
import { db } from "../../db";
import { restaurants, riders, users } from "../../db/schema";
import { AppError } from "../../lib/errors";
import { EvalController } from "./eval.controller";

const count = z.number().int().min(0).max(500);
const actorsSchema = z.object({
  riders: count,
  restaurants: count,
  customers: count,
  near: z.object({
    lat: z.number().min(-85).max(85),
    lng: z.number().min(-180).max(180),
  }),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});

export async function registerEvalRoutes(app: FastifyInstance) {
  // Do not use app.addHook here: it would also affect non-eval routes
  if (!env.EVAL_ENABLED) return;

  const controller = new EvalController();

  app.post("/api/eval/actors", async (request, reply) => {
    const parsed = actorsSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid actors payload");
    }
    const input = parsed.data;

    const result = await db.transaction(async (tx) => {
      const createUser = async (role: "customer" | "restaurant" | "rider") => {
        const [user] = await tx
          .insert(users)
          .values({
            email: `eval-${randomUUID()}@example.test`,
            passwordHash: "eval-no-login",
            role,
          })
          .returning({ id: users.id });
        if (!user) throw new Error("Failed to create eval user");
        return user.id;
      };

      const out = {
        riders: [] as { id: string; token: string; capacity: number }[],
        restaurants: [] as { id: string; token: string }[],
        customers: [] as { id: string; token: string }[],
      };

      for (let i = 0; i < input.riders; i++) {
        const userId = await createUser("rider");
        const [rider] = await tx
          .insert(riders)
          .values({ userId, capacity: input.rider_capacity })
          .returning();
        if (!rider) throw new Error("Failed to create eval rider");
        out.riders.push({
          id: rider.id,
          token: app.jwt.sign({ sub: userId, role: "rider", riderId: rider.id }),
          capacity: rider.capacity,
        });
      }

      for (let i = 0; i < input.restaurants; i++) {
        const userId = await createUser("restaurant");
        const [restaurant] = await tx
          .insert(restaurants)
          .values({ ownerId: userId, name: `Eval ${i + 1}`, ...input.near, isOpen: true })
          .returning({ id: restaurants.id });
        if (!restaurant) throw new Error("Failed to create eval restaurant");
        out.restaurants.push({
          id: restaurant.id,
          token: app.jwt.sign({ sub: userId, role: "restaurant" }),
        });
      }

      for (let i = 0; i < input.customers; i++) {
        const userId = await createUser("customer");
        out.customers.push({
          id: userId,
          token: app.jwt.sign({ sub: userId, role: "customer" }),
        });
      }

      return out;
    });

    // Unwrapped, to match the required response shape
    return reply.send(result);
  });

  app.get(
    "/api/eval/summary",
    { preHandler: [app.requireRole(["admin"])] },
    controller.summary
  );
  app.get(
    "/api/eval/orders/:id",
    { preHandler: [app.requireRole(["admin"])] },
    controller.orderAudit
  );
}
