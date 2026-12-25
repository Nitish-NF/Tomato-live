import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { inArray, like, or } from "drizzle-orm";
import Redis from "ioredis";
import { db } from "../src/db";
import {
  assignments,
  offers,
  orders,
  payments,
  restaurants,
  riders,
  users,
} from "../src/db/schema";
import { env } from "../src/config/env";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

async function main() {
  const prefix = getArg("--prefix", "eval-");
  const deleteManifests = process.argv.includes("--delete-manifests");

  const matchedUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.email, `${prefix}%`));

  const userIds = matchedUsers.map((u) => u.id);
  let deletedUsersCount = 0;

  if (userIds.length > 0) {
    await db.transaction(async (tx) => {
      const matchedRestaurants = await tx
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(inArray(restaurants.ownerId, userIds));
      const restaurantIds = matchedRestaurants.map((r) => r.id);

      const matchedRiders = await tx
        .select({ id: riders.id })
        .from(riders)
        .where(inArray(riders.userId, userIds));
      const riderIds = matchedRiders.map((r) => r.id);

      const orderPredicates = [inArray(orders.customerId, userIds)];
      if (restaurantIds.length > 0) {
        orderPredicates.push(inArray(orders.restaurantId, restaurantIds));
      }

      const matchedOrders = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(or(...orderPredicates));
      const orderIds = matchedOrders.map((o) => o.id);

      if (orderIds.length > 0) {
        await tx.delete(assignments).where(inArray(assignments.orderId, orderIds));
        await tx.delete(offers).where(inArray(offers.orderId, orderIds));
        await tx.delete(payments).where(inArray(payments.orderId, orderIds));
        await tx.delete(orders).where(inArray(orders.id, orderIds));
      }

      if (riderIds.length > 0) {
        await tx.delete(assignments).where(inArray(assignments.riderId, riderIds));
        await tx.delete(offers).where(inArray(offers.riderId, riderIds));
        await tx.delete(riders).where(inArray(riders.id, riderIds));
      }

      if (restaurantIds.length > 0) {
        await tx.delete(restaurants).where(inArray(restaurants.id, restaurantIds));
      }

      const deleted = await tx
        .delete(users)
        .where(inArray(users.id, userIds))
        .returning({ id: users.id });
      deletedUsersCount = deleted.length;
    });
  }

  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  let deletedRedisKeys = 0;

  try {
    const patterns = [`*${prefix}*`, `idem:*${prefix}*`, `webhook:seen:*${prefix}*`];
    for (const pattern of patterns) {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 200);
        cursor = nextCursor;
        if (keys.length > 0) {
          deletedRedisKeys += await redis.del(...keys);
        }
      } while (cursor !== "0");
    }
  } finally {
    await redis.quit();
  }

  let deletedManifestsCount = 0;
  const evalDir = path.resolve(process.cwd(), ".eval");
  if (deleteManifests && fs.existsSync(evalDir)) {
    for (const file of fs.readdirSync(evalDir)) {
      if (file.startsWith(prefix) && file.endsWith(".json")) {
        fs.unlinkSync(path.join(evalDir, file));
        deletedManifestsCount++;
      }
    }
  }

  console.log(
    JSON.stringify({
      cleaned: true,
      prefix,
      deletedUsers: deletedUsersCount,
      deletedRedisKeys,
      deletedManifests: deletedManifestsCount,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});