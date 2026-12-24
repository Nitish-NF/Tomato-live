export interface RestaurantRecord {
  id: string;
  ownerId: string;
  name: string;
  lat: number;
  lng: number;
  isOpen: boolean;
  createdAt: Date;
}

export interface CreateRestaurantInput {
  ownerId: string;
  name: string;
  lat: number;
  lng: number;
  isOpen: boolean;
}

export interface UpdateRestaurantInput {
  name?: string;
  lat?: number;
  lng?: number;
  isOpen?: boolean;
}