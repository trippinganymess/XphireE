import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema/index.ts";

export type Database = NodePgDatabase<typeof schema>;

let defaultPool: Pool | undefined;
let defaultDb: Database | undefined;

export function createPool(connectionString?: string): Pool {
  if (connectionString !== undefined) {
    return new Pool({ connectionString });
  }

  if (defaultPool) return defaultPool;
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to connect to Opportunity OS PostgreSQL");
  }

  defaultPool = new Pool({ connectionString: process.env.DATABASE_URL });
  return defaultPool;
}

export function createDb(pool?: Pool): Database {
  if (pool) return drizzle(pool, { schema });

  defaultDb ??= drizzle(createPool(), { schema });
  return defaultDb;
}
