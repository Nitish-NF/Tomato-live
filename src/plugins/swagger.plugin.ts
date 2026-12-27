import { z } from "zod";
import { registerSchema, loginSchema } from "../modules/auth/auth.schema";
import { createOrderSchema, transitionOrderSchema } from "../modules/orders/order.schema";
import { updateLocationSchema } from "../modules/riders/rider.schema";
import { createRestaurantSchema } from "../modules/restaurants/restaurant.schema";
import { supportAskSchema } from "../modules/support/support.schema";
import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";

// Documentation only: these schemas do not change runtime validation
const bodies: Record<string, z.ZodType> = {
  "/api/auth/register": registerSchema,
  "/api/auth/login": loginSchema,
  "/api/orders": createOrderSchema,
  "/api/orders/:id/status": transitionOrderSchema,
  "/api/riders/:id/location": updateLocationSchema,
  "/api/restaurants": createRestaurantSchema,
  "/api/support/ask": supportAskSchema,
  "/api/eval/actors": z.object({
    riders: z.number().int().min(0).max(500),
    restaurants: z.number().int().min(0).max(500),
    customers: z.number().int().min(0).max(500),
    near: z.object({ lat: z.number(), lng: z.number() }),
    rider_capacity: z.number().int().min(1).max(10).default(2),
  }),
  "/api/payments/webhook": z.object({
    id: z.string(),
    type: z.literal("payment.succeeded"),
    data: z.object({ order_id: z.string(), amount: z.number() }),
  }),
};
const header = (name: string) => ({ type: "object", required: [name], properties: { [name]: { type: "string" } } });

function describeRoute({ schema, url, route }: any) {
  const out: any = { ...schema };
  const post = route.method === "POST";
  const body = bodies[url];
  if (post && body) out.body = z.toJSONSchema(body, { target: "openapi-3.0", io: "input" });
  if (post && url === "/api/orders") out.headers = header("idempotency-key");
  if (url === "/api/payments/webhook") out.headers = header("x-signature");
  else if (!url.startsWith("/api/auth/") && url !== "/health" && url !== "/api/eval/actors") out.security = [{ bearerAuth: [] }];
  return { schema: out, url };
}

async function swaggerPluginImpl(app: FastifyInstance) {
  await app.register(fastifySwagger, {
    transform: describeRoute,
    openapi: {
      info: {
        title: "Tomato Live API",
        version: "1.0.0",
        description: "Order dispatch, live tracking, and payment webhook backend",
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
          },
        },
      },
    },
  });

  await app.register(fastifySwaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true,
    },
  });
}

export const swaggerPlugin = fp(swaggerPluginImpl, {
  name: "swagger-plugin",
});