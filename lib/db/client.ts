import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { __rewindSql?: ReturnType<typeof postgres> };

function makeClient() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // prepare:false is required for Supabase's transaction pooler (pgbouncer).
  return postgres(url, { prepare: false, max: 5, idle_timeout: 20 });
}

const sqlClient = globalForDb.__rewindSql ?? makeClient();
if (process.env.NODE_ENV !== "production") globalForDb.__rewindSql = sqlClient;

export const db = drizzle(sqlClient, { schema });
export { schema };
