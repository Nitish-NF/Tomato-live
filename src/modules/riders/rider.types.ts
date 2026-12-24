export interface RiderRecord {
  id: string;
  userId: string;
  capacity: number;
  activeCount: number;
  lastLat: number | null;
  lastLng: number | null;
  lastSeenAt: Date | null;
  createdAt: Date;
}

export interface NearbyRider {
  riderId: string;
  distanceKm: number;
  lat: number;
  lng: number;
  online: boolean;
}