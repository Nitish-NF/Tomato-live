import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import Redis from "ioredis";
import { env } from "../config/env";

async function redisPluginImpl(app: FastifyInstance) {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });

  await client.ping();
  app.decorate("redis", client);

  app.addHook("onClose", async () => {
    if (client.status !== "end") {
      await client.quit();
    }
  });
}

export const redisPlugin = fp(redisPluginImpl, {
  name: "redis-plugin",
});