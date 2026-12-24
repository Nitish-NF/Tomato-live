import { Worker } from "bullmq";
import type IORedis from "ioredis";
import { QUEUE_NAMES } from "./queues";

// Dispatch runs in the 1-second offer job; this only records domain events.
export function createDomainEventsWorker(connection: IORedis) {
  return new Worker(
    QUEUE_NAMES.DOMAIN_EVENTS,
    async (job) => console.log(`[domain-events] ${job.name}`, job.data.outboxId),
    { connection, concurrency: 5 }
  );
}
