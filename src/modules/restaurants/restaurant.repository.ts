import { and, eq } from "drizzle-orm";
import { db } from "../../db";
import { restaurants } from "../../db/schema";
import type {
  CreateRestaurantInput,
  RestaurantRecord,
  UpdateRestaurantInput,
} from "./restaurant.types";

export class RestaurantRepository {
  async create(input: CreateRestaurantInput): Promise<RestaurantRecord> {
    const [row] = await db
      .insert(restaurants)
      .values({
        ownerId: input.ownerId,
        name: input.name,
        lat: input.lat,
        lng: input.lng,
        isOpen: input.isOpen,
      })
      .returning();
    if (!row) {
      throw new Error("Failed to insert restaurant");
    }
    return row;
  }

  async findById(id: string): Promise<RestaurantRecord | null> {
    const [row] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, id));
    return row ?? null;
  }

  async list(onlyOpen?: boolean): Promise<RestaurantRecord[]> {
    if (onlyOpen) {
      return db.select().from(restaurants).where(eq(restaurants.isOpen, true));
    }
    return db.select().from(restaurants);
  }

  async updateByOwner(
    id: string,
    ownerId: string,
    patch: UpdateRestaurantInput
  ): Promise<RestaurantRecord | null> {
    const [row] = await db
      .update(restaurants)
      .set(patch)
      .where(and(eq(restaurants.id, id), eq(restaurants.ownerId, ownerId)))
      .returning();
    return row ?? null;
  }
}