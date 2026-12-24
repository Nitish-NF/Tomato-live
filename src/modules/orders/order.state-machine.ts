import { AppError } from "../../lib/errors";
import type { OrderStatus } from "../../config/constants";

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["READY", "CANCELLED"],
  READY: ["PICKED_UP", "CANCELLED"],
  PICKED_UP: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export function assertValidOrderTransition(
  current: OrderStatus,
  next: OrderStatus
): void {
  const allowed = ALLOWED_TRANSITIONS[current] ?? [];
  if (!allowed.includes(next)) {
    throw new AppError(
      409,
      "INVALID_ORDER_TRANSITION",
      `Cannot transition order from ${current} to ${next}`
    );
  }
}