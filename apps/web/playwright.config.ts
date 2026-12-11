import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";

const baseURL = "http://127.0.0.1:3185";
process.env.OPPORTUNITY_OS_E2E_DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5432/opportunity_os_e2e";
const databaseURL = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
if (!new URL(databaseURL).pathname.endsWith("_e2e")) {
  throw new Error("Playwright requires a dedicated database with a name ending in _e2e");
}

process.env.E2E_OWNER_PASSWORD ??= randomBytes(24).toString("hex");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: 0,
  use: {
    baseURL,
    trace: "on-first-retry"
  },
  webServer: {
    command: "pnpm --filter @opportunity-os/db db:migrate && pnpm start --hostname 127.0.0.1 --port 3185",
    url: `${baseURL}/login`,
    env: {
      APP_URL: baseURL,
      AUTH_URL: baseURL,
      AUTH_LOCAL_EMAIL: "owner-e2e@opportunity.local",
      AUTH_LOCAL_PASSWORD: process.env.E2E_OWNER_PASSWORD,
      AUTH_SECRET: randomBytes(32).toString("hex"),
      ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      DATABASE_URL: databaseURL,
      AI_PROVIDER_FAST: "mock",
      AI_PROVIDER_REASONING: "mock",
      AI_EMBEDDING_PROVIDER: "mock",
      MAIL_PROVIDER_DEFAULT: "mock",
      EXA_API_KEY: ""
    }
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] }
    }
  ]
});
