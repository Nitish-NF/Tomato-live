import { AppError } from "../../lib/errors";
import { RestaurantRepository } from "./restaurant.repository";
import type {
  CreateRestaurantInput,
  RestaurantRecord,
  UpdateRestaurantInput,
} from "./restaurant.types";

export class RestaurantService {
  constructor(private readonly repo = new RestaurantRepository()) {}

  async create(input: CreateRestaurantInput): Promise<RestaurantRecord> {
    return this.repo.create(input);
  }

  async getById(id: string): Promise<RestaurantRecord> {
    const restaurant = await this.repo.findById(id);
    if (!restaurant) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", "Restaurant not found");
    }
    return restaurant;
  }

  async list(onlyOpen?: boolean): Promise<RestaurantRecord[]> {
    return this.repo.list(onlyOpen);
  }

  async update(
    id: string,
    actorId: string,
    actorRole: string,
    patch: UpdateRestaurantInput
  ): Promise<RestaurantRecord> {
    const existing = await this.getById(id);
    if (actorRole !== "admin" && existing.ownerId !== actorId) {
      throw new AppError(403, "FORBIDDEN", "Not the owner of this restaurant");
    }
    const updated = await this.repo.updateByOwner(id, existing.ownerId, patch);
    if (!updated) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", "Restaurant not found");
    }
    return updated;
  }
}