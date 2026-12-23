import crypto from "node:crypto";

export interface ParsedSignatureHeader {
  timestamp: number;
  signatures: string[];
}

export function parseSignatureHeader(header: string): ParsedSignatureHeader | null {
  if (!header) return null;

  let timestamp = NaN;
  const signatures: string[] = [];

  for (const part of header.split(",").map((p) => p.trim())) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();

    if (key === "t") {
      timestamp = Number(value);
    } else if (key === "v1" && value.length > 0) {
      signatures.push(value);
    }
  }

  if (!Number.isFinite(timestamp) || timestamp <= 0 || signatures.length === 0) {
    return null;
  }

  return { timestamp, signatures };
}

export function computeWebhookHmacSha256(
  secret: string,
  timestamp: number,
  rawBody: string | Buffer
): string {
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), bodyBuf]);
  return crypto.createHmac("sha256", secret).update(signedPayload).digest("hex");
}

export function verifyWebhookSignature(params: {
  signatureHeader: string | undefined;
  secret: string;
  rawBody: string | Buffer;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): { valid: boolean; reason?: string; timestamp?: number } {
  const {
    signatureHeader,
    secret,
    rawBody,
    toleranceSeconds = 300,
    nowSeconds = Math.floor(Date.now() / 1000),
  } = params;

  if (!signatureHeader) {
    return { valid: false, reason: "MISSING_SIGNATURE" };
  }

  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed) {
    return { valid: false, reason: "MALFORMED_SIGNATURE" };
  }

  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
    return {
      valid: false,
      reason: "TIMESTAMP_OUT_OF_TOLERANCE",
      timestamp: parsed.timestamp,
    };
  }

  const expectedHex = computeWebhookHmacSha256(secret, parsed.timestamp, rawBody);
  const expectedBuf = Buffer.from(expectedHex, "hex");

  const matched = parsed.signatures.some((sig) => {
    if (!/^[0-9a-fA-F]+$/.test(sig) || sig.length !== expectedHex.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, Buffer.from(sig, "hex"));
  });

  if (!matched) {
    return {
      valid: false,
      reason: "INVALID_SIGNATURE",
      timestamp: parsed.timestamp,
    };
  }

  return { valid: true, timestamp: parsed.timestamp };
}