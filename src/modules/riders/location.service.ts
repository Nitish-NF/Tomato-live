import type Redis from "ioredis";
import type { NearbyRider } from "./rider.types";

const RIDERS_GEO_KEY = "riders:geo";
const HEARTBEAT_TTL_SECONDS = 60;

export function riderHeartbeatKey(riderId: string): string {
  return `riders:heartbeat:${riderId}`;
}

export class LocationService {
  constructor(private readonly redis: Redis) {}

  async setRiderLocation(riderId: string, lat: number, lng: number): Promise<void> {
    // Redis GEO uses longitude first, then latitude
    await this.redis
      .multi()
      .geoadd(RIDERS_GEO_KEY, lng, lat, riderId)
      .set(riderHeartbeatKey(riderId), "1", "EX", HEARTBEAT_TTL_SECONDS)
      .exec();
  }

  async removeRiderLocation(riderId: string): Promise<void> {
    await this.redis
      .multi()
      .zrem(RIDERS_GEO_KEY, riderId)
      .del(riderHeartbeatKey(riderId))
      .exec();
  }

  async isOnline(riderId: string): Promise<boolean> {
    const exists = await this.redis.exists(riderHeartbeatKey(riderId));
    return exists === 1;
  }

  async findNearby(
    lat: number,
    lng: number,
    radiusKm: number,
    limit: number
  ): Promise<NearbyRider[]> {
    const raw = (await this.redis.geosearch(
      RIDERS_GEO_KEY,
      "FROMLONLAT",
      lng,
      lat,
      "BYRADIUS",
      radiusKm,
      "km",
      "ASC",
      "WITHDIST",
      "WITHCOORD"
    )) as Array<[string, string, [string, string]]>;

    if (!raw || raw.length === 0) {
      return [];
    }

    const pipeline = this.redis.pipeline();
    for (const [riderId] of raw) {
      pipeline.exists(riderHeartbeatKey(riderId));
    }
    const heartbeats = await pipeline.exec();

    const results: NearbyRider[] = [];
    raw.forEach(([riderId, distStr, [lngStr, latStr]], idx) => {
      const online = heartbeats?.[idx]?.[1] === 1;
      results.push({
        riderId,
        distanceKm: Number(Number(distStr).toFixed(3)),
        lng: Number(lngStr),
        lat: Number(latStr),
        online,
      });
    });

    return results.filter((r) => r.online).slice(0, limit);
  }
}