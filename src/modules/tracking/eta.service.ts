import { haversineDistanceKm } from "../../lib/geo";
import type { Coordinates } from "../../types/common.types";

export interface TrackingCoordinates {
  latitude: number;
  longitude: number;
}

export interface EtaInput {
  status: string;
  restaurantLocation: Coordinates;
  customerLocation: Coordinates;
  riderLocation: Coordinates | null;
  prepTimeMinutes?: number;
  avgSpeedKmh?: number;
}

const DEFAULT_PREP_MINUTES = 12;
const DEFAULT_AVG_SPEED_KMH = 25;

export class EtaService {
  calculateEtaMinutes(input: EtaInput): number {
    if (input.status === "DELIVERED" || input.status === "CANCELLED") {
      return 0;
    }

    const avgSpeed = input.avgSpeedKmh ?? DEFAULT_AVG_SPEED_KMH;
    const prepMinutes = input.prepTimeMinutes ?? DEFAULT_PREP_MINUTES;
    const toMinutes = (km: number) => (km / avgSpeed) * 60;

    if (input.status === "PICKED_UP" || input.status === "OUT_FOR_DELIVERY") {
      const origin = input.riderLocation ?? input.restaurantLocation;
      return Math.max(1, Math.ceil(toMinutes(haversineDistanceKm(origin, input.customerLocation))));
    }

    const restToCustMinutes = toMinutes(
      haversineDistanceKm(input.restaurantLocation, input.customerLocation)
    );

    if (input.status === "READY") {
      const riderToRestKm = input.riderLocation
        ? haversineDistanceKm(input.riderLocation, input.restaurantLocation)
        : 0;
      return Math.max(1, Math.ceil(toMinutes(riderToRestKm) + restToCustMinutes));
    }

    const riderToRestMinutes = input.riderLocation
      ? toMinutes(haversineDistanceKm(input.riderLocation, input.restaurantLocation))
      : 0;
    return Math.max(1, Math.ceil(Math.max(prepMinutes, riderToRestMinutes) + restToCustMinutes));
  }
}