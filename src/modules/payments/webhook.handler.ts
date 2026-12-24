import { env } from "../../config/env";
import crypto from "node:crypto";
import type IORedis from "ioredis";
import { AppError } from "../../lib/errors";
import { verifyWebhookSignature } from "../../lib/hmac";
import { PaymentRepository } from "./payment.repository";
import { webhookPayloadSchema } from "./payment.schema";
import type { WebhookResult } from "./payment.types";

export class WebhookHandler {
  constructor(
    private readonly repo = new PaymentRepository(),
    private readonly redisClient?: IORedis
  ) {}

  async handle(params: {
    rawBody: string | Buffer;
    signatureHeader: string | undefined;
    idempotencyHeader?: string;
  }): Promise<WebhookResult> {
    const secret = env.WEBHOOK_SECRET;
    const toleranceSeconds = Number(process.env.WEBHOOK_TOLERANCE_SECONDS ?? 300);

    const verification = verifyWebhookSignature({
      signatureHeader: params.signatureHeader,
      secret,
      rawBody: params.rawBody,
      toleranceSeconds,
    });

    if (!verification.valid) {
      throw new AppError(
        401,
        "INVALID_WEBHOOK_SIGNATURE",
        `Webhook verification failed: ${verification.reason ?? "INVALID"}`
      );
    }

    let rawJson: unknown;
    try {
      const text = Buffer.isBuffer(params.rawBody)
        ? params.rawBody.toString("utf8")
        : params.rawBody;
      rawJson = JSON.parse(text);
    } catch {
      throw new AppError(400, "INVALID_JSON", "Webhook body is not valid JSON");
    }

    const parsed = webhookPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid webhook payload");
    }

    const event = parsed.data;
    const eventId = event.id;
    const payloadHash = crypto.createHash("sha256").update(params.rawBody).digest("hex");

    const targetStatus = event.type.endsWith("succeeded")
      ? "SUCCEEDED"
      : event.type.endsWith("refunded")
        ? "REFUNDED"
        : "FAILED";

    const result = await this.repo.applyWebhookOutcomeTx({
      eventId,
      orderId: event.data.order_id,
      eventType: event.type,
      targetStatus,
      amount: event.data.amount,
      providerRef: event.data.providerRef,
      payloadHash,
    });

    return {
      received: true,
      duplicate: result.duplicate,
      eventId,
      orderId: event.data.order_id,
      paymentStatus: result.payment?.status ?? targetStatus,
    };
  }
}