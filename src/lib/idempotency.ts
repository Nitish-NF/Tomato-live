import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";

import { db } from "../db";
import { idempotencyKeys } from "../db/schema";
import { AppError } from "./errors";

const LEASE_TIMEOUT_MS = 30_000;
const POLL_DEADLINE_MS = 5_000;
const POLL_INTERVAL_MS = 25;

export function computeRequestHash(payload: unknown): string {
  const canonical = JSON.stringify(payload ?? {});

  return crypto
    .createHash("sha256")
    .update(canonical)
    .digest("hex");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runWithIdempotency<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  endpoint: string,
  handler: () => Promise<{ statusCode: number; body: T }>
): Promise<void> {
  const rawKey = request.headers["idempotency-key"];
  const key = typeof rawKey === "string" ? rawKey.trim() : "";

  if (!key) {
    const result = await handler();
    await reply.code(result.statusCode).send(result.body);
    return;
  }

  const requestHash = computeRequestHash(request.body);

  const whereKey = and(
    eq(idempotencyKeys.key, key),
    eq(idempotencyKeys.endpoint, endpoint)
  );

  // 1. Try to acquire a new lease.
  let [leaseOwner] = await db
    .insert(idempotencyKeys)
    .values({
      key,
      endpoint,
      requestHash,
      statusCode: 102,
      responseBody: {},
    })
    .onConflictDoNothing()
    .returning();

  // 2. Existing key: inspect or reclaim.
  if (!leaseOwner) {
    const deadline = Date.now() + POLL_DEADLINE_MS;

    while (Date.now() < deadline) {
      const [existing] = await db
        .select()
        .from(idempotencyKeys)
        .where(whereKey);

      if (!existing) {
        [leaseOwner] = await db
          .insert(idempotencyKeys)
          .values({
            key,
            endpoint,
            requestHash,
            statusCode: 102,
            responseBody: {},
          })
          .onConflictDoNothing()
          .returning();

        if (leaseOwner) break;

        await sleep(POLL_INTERVAL_MS);
        continue;
      }

      // Reject reuse with a different payload.
      if (existing.requestHash !== requestHash) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency-Key was already used with a different request payload"
        );
      }

      // Replay completed response.
      if (existing.statusCode !== 102) {
        reply.header("X-Idempotency-Replayed", "true");

        await reply
          .code(existing.statusCode)
          .send(existing.responseBody);

        return;
      }

      // 3. Atomically reclaim stale lease.
      const [reclaimed] = await db
        .update(idempotencyKeys)
        .set({
          statusCode: 102,
          responseBody: {},
          createdAt: sql`NOW()`,
        })
        .where(
          and(
            whereKey,
            eq(idempotencyKeys.requestHash, requestHash),
            eq(idempotencyKeys.statusCode, 102),
            sql`${idempotencyKeys.createdAt} <= NOW() - (${LEASE_TIMEOUT_MS} * INTERVAL '1 millisecond')`
          )
        )
        .returning();

      if (reclaimed) {
        leaseOwner = reclaimed;
        break;
      }

      await sleep(POLL_INTERVAL_MS);
    }

    if (!leaseOwner) {
      throw new AppError(
        409,
        "IDEMPOTENCY_IN_FLIGHT",
        "A request with this Idempotency-Key is still processing"
      );
    }
  }

  // 4. Execute handler.
  try {
    const result = await handler();

    // 5. Finalize response.
    await db
      .update(idempotencyKeys)
      .set({
        statusCode: result.statusCode,
        responseBody: result.body as Record<string, unknown>,
      })
      .where(
        and(
          whereKey,
          eq(idempotencyKeys.requestHash, requestHash),
          eq(idempotencyKeys.statusCode, 102)
        )
      );

    await reply
      .code(result.statusCode)
      .send(result.body);
  } catch (err) {
    await db
      .delete(idempotencyKeys)
      .where(
        and(
          whereKey,
          eq(idempotencyKeys.requestHash, requestHash),
          eq(idempotencyKeys.statusCode, 102)
        )
      );

    throw err;
  }
}