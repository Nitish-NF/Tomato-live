import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../../db";
import { riders, users } from "../../db/schema";
import { AppError } from "../../lib/errors";
import type { AuthTokenResponse, LoginInput, RegisterInput } from "./auth.types";

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

export class AuthService {
  constructor(private readonly app: FastifyInstance) {}

  async register(input: RegisterInput): Promise<AuthTokenResponse> {
    const email = input.email.trim().toLowerCase();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing.length > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "Email is already registered");
    }

    const passwordHash = hashPassword(input.password);

    const { user, riderId } = await db.transaction(async (tx) => {
      const [createdUser] = await tx
        .insert(users)
        .values({
          email,
          passwordHash,
          role: input.role,
          name: input.name ?? null,
        })
        .returning();

      if (!createdUser) {
        throw new AppError(500, "USER_CREATE_FAILED", "Failed to create user");
      }

      let createdRiderId: string | undefined;
      if (createdUser.role === "rider") {
        const [rider] = await tx
          .insert(riders)
          .values({
            userId: createdUser.id,
            capacity: 2,
            activeCount: 0,
          })
          .returning({ id: riders.id });
        createdRiderId = rider?.id;
      }

      return { user: createdUser, riderId: createdRiderId };
    });

    const accessToken = this.app.jwt.sign({
      sub: user.id,
      role: user.role,
      ...(riderId ? { riderId } : {}),
    });

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
      },
    };
  }

  async login(input: LoginInput): Promise<AuthTokenResponse> {
    const email = input.email.trim().toLowerCase();
    const [user] = await db.select().from(users).where(eq(users.email, email));
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    let riderId: string | undefined;
    if (user.role === "rider") {
      const [rider] = await db
        .select({ id: riders.id })
        .from(riders)
        .where(eq(riders.userId, user.id));
      riderId = rider?.id;
    }

    const accessToken = this.app.jwt.sign({
      sub: user.id,
      role: user.role,
      ...(riderId ? { riderId } : {}),
    });

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
      },
    };
  }
}