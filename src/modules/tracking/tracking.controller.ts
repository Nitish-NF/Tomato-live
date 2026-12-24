import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/errors";
import { OrderService } from "../orders/order.service";
import { TrackingService } from "./tracking.service";

const paramsSchema = z.object({ id: z.string().uuid() });
const TERMINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);
const POLL_INTERVAL_MS = 1_000;

export class TrackingController {
  constructor(
    private readonly trackingService = new TrackingService(),
    private readonly orderService = new OrderService()
  ) {}

  stream = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = paramsSchema.safeParse(request.params);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid order ID");
    }

    const orderId = parsed.data.id;

    // Enforce authorization before opening the SSE stream
    await this.orderService.getById(
      orderId,
      request.user.sub,
      request.user.role,
      request.user.riderId
    );

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    let closed = false;
    let timer: NodeJS.Timeout | undefined;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    };

    const sendSnapshot = async () => {
      if (closed) return;
      try {
        const snapshot = await this.trackingService.getSnapshot(orderId);
        reply.raw.write(`data: ${JSON.stringify(snapshot)}\n\n`);
        if (TERMINAL_STATUSES.has(snapshot.status)) {
          cleanup();
        }
      } catch {
        cleanup();
      }
    };

    reply.raw.on("close", cleanup);

    await sendSnapshot();
    if (!closed) {
      timer = setInterval(() => {
        void sendSnapshot();
      }, POLL_INTERVAL_MS);
    }

    // Tell Fastify we are managing the raw response lifecycle
    return reply;
  };
}