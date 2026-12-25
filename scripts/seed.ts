import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "../src/db";
import { restaurants, riders, users } from "../src/db/schema";

interface SeedManifest {
  runId: string;
  password: string;
  adminEmail: string;
  customerEmails: string[];
  ownerEmails: string[];
  restaurantIds: string[];
  riderIds: string[];
  riderEmails: string[];
}

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

async function ensureUser(params: {
  email: string;
  passwordHash: string;
  role: "admin" | "customer" | "restaurant" | "rider";
  name: string;
}): Promise<string> {
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, params.email));

  if (existing) {
    return existing.id;
  }

  const [created] = await db
    .insert(users)
    .values({
      email: params.email,
      passwordHash: params.passwordHash,
      role: params.role,
      name: params.name,
    })
    .returning({ id: users.id });

  if (!created) {
    throw new Error(`Failed to seed user ${params.email}`);
  }
  return created.id;
}

async function main() {
  const runId = getArg("--run-id", `eval-${Date.now()}`);
  const ridersCount = Number(getArg("--riders", "120"));
  const restaurantsCount = Number(getArg("--restaurants", "25"));
  const customersCount = Number(getArg("--customers", "30"));
  const password = process.env.EVAL_SEED_PASSWORD ?? "EvalPass!2026";
  const passwordHash = hashPassword(password);

  // Delhi NCR / Faridabad bounding box for deterministic coordinates
  const baseLat = 28.4089;
  const baseLng = 77.3178;

  const adminEmail = `${runId}.admin@tomato.local`;
  await ensureUser({
    email: adminEmail,
    passwordHash,
    role: "admin",
    name: `${runId} Admin`,
  });

  const customerEmails: string[] = [];
  for (let i = 0; i < customersCount; i++) {
    const email = `${runId}.cust.${i}@tomato.local`;
    await ensureUser({
      email,
      passwordHash,
      role: "customer",
      name: `${runId} Customer ${i}`,
    });
    customerEmails.push(email);
  }

  const ownerEmails: string[] = [];
  const restaurantIds: string[] = [];
  for (let i = 0; i < restaurantsCount; i++) {
    const email = `${runId}.owner.${i}@tomato.local`;
    const ownerId = await ensureUser({
      email,
      passwordHash,
      role: "restaurant",
      name: `${runId} Owner ${i}`,
    });
    ownerEmails.push(email);

    const lat = baseLat + ((i % 7) - 3) * 0.015;
    const lng = baseLng + (Math.floor(i / 7) - 2) * 0.015;

    const [createdRest] = await db
      .insert(restaurants)
      .values({
        ownerId,
        name: `${runId} Kitchen ${i}`,
        lat,
        lng,
        isOpen: true,
      })
      .returning({ id: restaurants.id });

    if (createdRest) {
      restaurantIds.push(createdRest.id);
    }
  }

  const riderIds: string[] = [];
  const riderEmails: string[] = [];
  for (let i = 0; i < ridersCount; i++) {
    const email = `${runId}.rider.${i}@tomato.local`;
    const userId = await ensureUser({
      email,
      passwordHash,
      role: "rider",
      name: `${runId} Rider ${i}`,
    });
    riderEmails.push(email);

    const lat = baseLat + ((i % 11) - 5) * 0.012;
    const lng = baseLng + (Math.floor(i / 11) - 5) * 0.012;

    const [createdRider] = await db
      .insert(riders)
      .values({
        userId,
        capacity: 3,
        activeCount: 0,
        lastLat: lat,
        lastLng: lng,
        lastSeenAt: new Date(),
      })
      .returning({ id: riders.id });

    if (createdRider) {
      riderIds.push(createdRider.id);
    }
  }

  const manifest: SeedManifest = {
    runId,
    password,
    adminEmail,
    customerEmails,
    ownerEmails,
    restaurantIds,
    riderIds,
    riderEmails,
  };

  const outDir = path.resolve(process.cwd(), ".eval");
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `${runId}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  console.log(
    JSON.stringify({
      seeded: true,
      runId,
      manifestPath,
      customers: customerEmails.length,
      restaurants: restaurantIds.length,
      riders: riderIds.length,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});