import type Redis from "ioredis";
import { AppError } from "../../lib/errors";
import { LocationService } from "../riders/location.service";
import { DispatchRepository } from "./dispatch.repository";
import type { DispatchResult } from "./dispatch.types";

export class DispatchService {
  private readonly repo: DispatchRepository;
  private readonly location: LocationService;

  constructor(redis: Redis, repo = new DispatchRepository()) {
    this.repo = repo;
    this.location = new LocationService(redis);
  }

  async dispatchOrder(
    orderId: string,
    radiusKm: number,
    maxCandidates: number,
    offerTtlSeconds: number
  ): Promise<DispatchResult> {
    const order = await this.repo.findOrderById(orderId);
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }
    if (!["PLACED", "ACCEPTED", "READY"].includes(order.status)) {
      throw new AppError(
        409,
        "ORDER_NOT_DISPATCHABLE",
        `Order in status ${order.status} cannot be dispatched`
      );
    }

    const nearby = await this.location.findNearby(
      order.pickupLat,
      order.pickupLng,
      radiusKm,
      maxCandidates * 2
    );

    const nearbyIds = nearby.map((r) => r.riderId);
    const eligibleRiders = await this.repo.findEligibleRiders(nearbyIds);
    const selectedIds = eligibleRiders.slice(0, maxCandidates).map((r) => r.id);

    const expiresAt = new Date(Date.now() + offerTtlSeconds * 1000);
    const createdOffers = await this.repo.createOffersWithOutbox(
      orderId,
      selectedIds,
      expiresAt
    );

    return {
      orderId,
      offersCreated: createdOffers.length,
      candidateRiderIds: createdOffers.map((o) => o.riderId),
      expiresAt,
    };
  }

  async listMyOffers(riderId: string) {
    return this.repo.listPendingOffersForRider(riderId);
  }

  async acceptOffer(offerId: string, riderId: string) {
    try {
      const outcome = await this.repo.acceptOfferAtomically(offerId, riderId);
      if ("reason" in outcome) {
        if (outcome.reason === "OFFER_NOT_FOUND") {
          throw new AppError(404, "OFFER_NOT_FOUND", "Offer not found for this rider");
        }
        throw new AppError(409, outcome.reason, `Cannot accept offer: ${outcome.reason}`);
      }
      return outcome;
    } catch (err) {
      if (err instanceof Error && err.message === "ORDER_ALREADY_ASSIGNED") {
        throw new AppError(
          409,
          "ORDER_ALREADY_ASSIGNED",
          "Order has already been accepted by another rider"
        );
      }
      throw err;
    }
  }

  async rejectOffer(offerId: string, riderId: string) {
    const updated = await this.repo.rejectOffer(offerId, riderId);
    if (!updated) {
      throw new AppError(404, "OFFER_NOT_FOUND", "Pending offer not found for this rider");
    }
    return updated;
  }
}