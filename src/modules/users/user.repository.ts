import { eq } from "drizzle-orm";
import { db } from "../../db";
import { users } from "../../db/schema";
import type { UserProfile } from "./user.types";

const profileSelection = {
  id: users.id,
  email: users.email,
  role: users.role,
  name: users.name,
  createdAt: users.createdAt,
};

export class UserRepository {
  async findById(id: string): Promise<UserProfile | null> {
    const [row] = await db.select(profileSelection).from(users).where(eq(users.id, id));
    return row ?? null;
  }

  async updateName(id: string, name: string): Promise<UserProfile | null> {
    const [row] = await db
      .update(users)
      .set({ name })
      .where(eq(users.id, id))
      .returning(profileSelection);
    return row ?? null;
  }
}