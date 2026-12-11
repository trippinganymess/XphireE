import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";
import { loadDatabaseEnv } from "./src/env";

loadDatabaseEnv(resolve("../../.env"));

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
