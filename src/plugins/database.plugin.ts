import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { pool } from "../db";

async function databasePluginImpl(app: FastifyInstance) {
  await pool.query("SELECT 1");

  app.addHook("onClose", async () => {
    await pool.end();
  });
}

export const databasePlugin = fp(databasePluginImpl, {
  name: "database-plugin",
});