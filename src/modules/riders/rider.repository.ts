import { eq } from "drizzle-orm";
import { db } from "../../db";
import { riders } from "../../db/schema";
import type { RiderRecord } from "./rider.types";

export class RiderRepository {
  async findById(id: string): Promise<RiderRecord | null> {
    const [row] = await db.select().from(riders).where(eq(riders.id, id));
    return row ?? null;
  }

  async findByUserId(userId: string): Promise<RiderRecord | null> {
    const [row] = await db.select().from(riders).where(eq(riders.userId, userId));
    return row ?? null;
  }

  async updateLocation(id: string, lat: number, lng: number): Promise<RiderRecord | null> {
    const [row] = await db
      .update(riders)
      .set({
        lastLat: lat,
        lastLng: lng,
        lastSeenAt: new Date(),
      })
      .where(eq(riders.id, id))
      .returning();
    return row ?? null;
  }

  async updateCapacity(id: string, capacity: number): Promise<RiderRecord | null> {
    const [row] = await db
      .update(riders)
      .set({ capacity })
      .where(eq(riders.id, id))
      .returning();
    return row ?? null;
  }
}