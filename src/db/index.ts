import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../config/env";
import * as schema from "./schema";

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 20,
});

pool.on("error", (err) => console.error("[pg] idle client error:", err));

export const db = drizzle({ client: pool, schema });