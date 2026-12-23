export const OFFER_TTL = 30;
export const RIDER_OFFLINE_TIMEOUT = 60;
export const LOCATION_UPDATE_INTERVAL = 5;

export const USER_ROLES = ["customer", "restaurant", "rider", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ORDER_STATUS = [
  "PLACED",
  "ACCEPTED",
  "READY",
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUS)[number];

export const PAYMENT_STATES = ["PENDING", "SUCCEEDED", "FAILED", "REFUNDED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATES)[number];