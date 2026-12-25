import type { OrderStatus } from "../../config/constants";

export interface OrderRecord {
  id: string;
  customerId: string;
  restaurantId: string;
  status: OrderStatus;
  total: number;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
  delayReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateOrderInput {
  customerId: string;
  restaurantId: string;
  total: number;
  pickupLat?: number;
  pickupLng?: number;
  dropLat: number;
  dropLng: number;
  idempotencyKey?: string;
}

export interface TransitionOrderInput {
  orderId: string;
  nextStatus: OrderStatus;
  actorId: string;
  actorRole: string;
  actorRiderId?: string;
  delayReason?: string;
}

export function serializeOrder(order: OrderRecord) {
  return {
    id: order.id,
    customerId: order.customerId,
    restaurantId: order.restaurantId,
    status: order.status,
    total: order.total,
    pickupLat: order.pickupLat,
    pickupLng: order.pickupLng,
    dropLat: order.dropLat,
    dropLng: order.dropLng,
    delayReason: order.delayReason,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}