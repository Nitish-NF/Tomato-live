import type { Queue } from "bullmq";
import { sql } from "drizzle-orm";
import { db } from "../db";

interface OutboxRow extends Record<string, unknown> {
  id: string;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: Date;
}

export async function publishOutboxBatch(
  domainEventsQueue: Queue,
  batchSize = 50
): Promise<number> {
  return db.transaction(async (tx) => {
    const result = await tx.execute<OutboxRow>(sql`
      SELECT id, event_type, payload, created_at
      FROM outbox_events
      WHERE published_at IS NULL
      ORDER BY created_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    `);

    const rows = result.rows;
    if (rows.length === 0) {
      return 0;
    }

    await domainEventsQueue.addBulk(
      rows.map((row) => ({
        name: row.event_type,
        data: {
          outboxId: row.id,
          eventType: row.event_type,
          payload: row.payload,
          occurredAt: new Date(row.created_at).toISOString(),
        },
        opts: {
          // Deduplicates enqueue attempts if the relay restarts mid-batch
          jobId: row.id,
        },
      }))
    );

    const idList = sql.join(
      rows.map((r) => sql`${r.id}::uuid`),
      sql`, `
    );

    await tx.execute(sql`
      UPDATE outbox_events
      SET published_at = NOW()
      WHERE id IN (${idList})
    `);

    return rows.length;
  });
}

export function startOutboxPublisherLoop(
  domainEventsQueue: Queue,
  intervalMs = 1_000
): { stop: () => void } {
  let running = true;
  let timer: NodeJS.Timeout | null = null;

  const tick = async () => {
    if (!running) return;
    try {
      const published = await publishOutboxBatch(domainEventsQueue);
      // Drain quickly when a backlog exists
      const nextDelay = published >= 50 ? 100 : intervalMs;
      if (running) {
        timer = setTimeout(tick, nextDelay);
      }
    } catch (err) {
      console.error("[outbox-publisher] failed batch:", err);
      if (running) {
        timer = setTimeout(tick, intervalMs * 2);
      }
    }
  };

  timer = setTimeout(tick, intervalMs);

  return {
    stop: () => {
      running = false;
      if (timer) clearTimeout(timer);
    },
  };
}