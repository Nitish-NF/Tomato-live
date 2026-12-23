import { buildApp } from "./app";
import { env } from "./config/env";

async function main() {
  const app = await buildApp();

  if (env.RUN_IN_PROCESS_WORKERS) await import("./workers/index.js");

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down gracefully");
    await app.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});