import { createBullMQConnection, createQueues } from "./queues";
import { startOutboxPublisherLoop } from "./outbox-publisher";
import { createOfferExpiryWorker } from "./offer-expiry.worker";
import { createDomainEventsWorker } from "./domain-events.worker";

async function startWorkers() {
  const queueConnection = createBullMQConnection();
  const expiryWorkerConnection = createBullMQConnection();
  const domainWorkerConnection = createBullMQConnection();

  const { domainEventsQueue, offerExpiryQueue } = createQueues(queueConnection);

  // Schedule offer expiry sweep every 10 seconds (idempotent via jobId/repeat)
  await offerExpiryQueue.upsertJobScheduler(
    "sweep-expired-offers-scheduler",
    { every: 1_000 },
    {
      name: "sweep-expired-offers",
      data: {},
    }
  );

  const outboxLoop = startOutboxPublisherLoop(domainEventsQueue, 1_000);
  const offerExpiryWorker = createOfferExpiryWorker(expiryWorkerConnection, queueConnection);
  const domainEventsWorker = createDomainEventsWorker(domainWorkerConnection);

  console.log("[workers] Tomato Live workers started");

  const shutdown = async (signal: string) => {
    console.log(`[workers] ${signal} received, shutting down gracefully...`);
    outboxLoop.stop();
    await Promise.all([
      offerExpiryWorker.close(),
      domainEventsWorker.close(),
      domainEventsQueue.close(),
      offerExpiryQueue.close(),
    ]);
    await Promise.all([
      queueConnection.quit(),
      expiryWorkerConnection.quit(),
      domainWorkerConnection.quit(),
    ]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorkers().catch((err) => {
  console.error("[workers] fatal startup error:", err);
  process.exit(1);
});