import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env";

export const QUEUE_NAMES = {
  DOMAIN_EVENTS: "tomato.domain-events",
  OFFER_EXPIRY: "tomato.offer-expiry",
} as const;

export function createBullMQConnection(): IORedis {
  const redisUrl = env.REDIS_URL;
  return new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

export function createQueues(connection: IORedis) {
  const domainEventsQueue = new Queue(QUEUE_NAMES.DOMAIN_EVENTS, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 1_000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1_000 },
    },
  });

  const offerExpiryQueue = new Queue(QUEUE_NAMES.OFFER_EXPIRY, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "fixed", delay: 2_000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 200 },
    },
  });

  return { domainEventsQueue, offerExpiryQueue };
}