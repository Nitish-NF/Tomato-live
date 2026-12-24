import { eq } from "drizzle-orm";
import { db } from "../../db";
import { assignments, orders } from "../../db/schema";
import { AppError } from "../../lib/errors";
import type { Coordinates } from "../../types/common.types";
import { EtaService, type TrackingCoordinates } from "./eta.service";

export interface TrackingSnapshot {
  orderId: string;
  status: string;
  riderLocation: TrackingCoordinates | null;
  etaMinutes: number;
}

export interface RiderGeoReader {
  getRiderCoordinates(riderId: string): Promise<Coordinates | null>;
}

export class TrackingService {
  constructor(
    private readonly etaService = new EtaService(),
    private readonly geoReader?: RiderGeoReader
  ) {}

  async getSnapshot(orderId: string): Promise<TrackingSnapshot> {
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId));

    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    const [assignment] = await db
      .select({ riderId: assignments.riderId })
      .from(assignments)
      .where(eq(assignments.orderId, orderId));

    let riderCoords: Coordinates | null = null;
    if (assignment) {
      riderCoords = await this.readRiderLocation(assignment.riderId);
    }

    const restaurantLocation: Coordinates = {
      lat: order.pickupLat,
      lng: order.pickupLng,
    };
    const customerLocation: Coordinates = {
      lat: order.dropLat,
      lng: order.dropLng,
    };

    const etaMinutes = this.etaService.calculateEtaMinutes({
      status: order.status,
      restaurantLocation,
      customerLocation,
      riderLocation: riderCoords,
    });

    return {
      orderId: order.id,
      status: order.status,
      riderLocation: riderCoords
        ? {
            latitude: riderCoords.lat,
            longitude: riderCoords.lng,
          }
        : null,
      etaMinutes,
    };
  }

 private async readRiderLocation(riderId: string): Promise<Coordinates | null> {
    if (this.geoReader) {
      return this.geoReader.getRiderCoordinates(riderId);
    }

    return null;
  }
}