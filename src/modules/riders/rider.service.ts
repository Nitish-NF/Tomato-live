import type Redis from "ioredis";
import { AppError } from "../../lib/errors";
import { LocationService } from "./location.service";
import { RiderRepository } from "./rider.repository";
import type { NearbyRider, RiderRecord } from "./rider.types";

export class RiderService {
  private readonly repo: RiderRepository;
  private readonly location: LocationService;

  constructor(redis: Redis, repo = new RiderRepository()) {
    this.repo = repo;
    this.location = new LocationService(redis);
  }

  async getMyProfile(userId: string): Promise<RiderRecord & { online: boolean }> {
    const rider = await this.repo.findByUserId(userId);
    if (!rider) {
      throw new AppError(404, "RIDER_NOT_FOUND", "Rider profile not found");
    }
    const online = await this.location.isOnline(rider.id);
    return { ...rider, online };
  }

  async updateMyLocation(
    userId: string,
    lat: number,
    lng: number
  ): Promise<RiderRecord & { online: true }> {
    const rider = await this.repo.findByUserId(userId);
    if (!rider) {
      throw new AppError(404, "RIDER_NOT_FOUND", "Rider profile not found");
    }

    await this.location.setRiderLocation(rider.id, lat, lng);
    const updated = await this.repo.updateLocation(rider.id, lat, lng);
    if (!updated) {
      throw new AppError(404, "RIDER_NOT_FOUND", "Rider profile not found");
    }

    return { ...updated, online: true };
  }

  async setOffline(userId: string): Promise<{ riderId: string; online: false }> {
    const rider = await this.repo.findByUserId(userId);
    if (!rider) {
      throw new AppError(404, "RIDER_NOT_FOUND", "Rider profile not found");
    }
    await this.location.removeRiderLocation(rider.id);
    return { riderId: rider.id, online: false };
  }

  async updateCapacity(userId: string, capacity: number): Promise<RiderRecord> {
    const rider = await this.repo.findByUserId(userId);
    if (!rider) {
      throw new AppError(404, "RIDER_NOT_FOUND", "Rider profile not found");
    }
    const updated = await this.repo.updateCapacity(rider.id, capacity);
    if (!updated) {
      throw new AppError(404, "RIDER_NOT_FOUND", "Rider profile not found");
    }
    return updated;
  }

  async findNearby(
    lat: number,
    lng: number,
    radiusKm: number,
    limit: number
  ): Promise<NearbyRider[]> {
    return this.location.findNearby(lat, lng, radiusKm, limit);
  }
}