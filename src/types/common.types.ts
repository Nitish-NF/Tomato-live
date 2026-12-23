import type { OrderStatus, UserRole } from "../config/constants";

export type { OrderStatus, UserRole };

export interface JwtUserPayload {
  sub: string;
  role: UserRole;
  riderId?: string;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}