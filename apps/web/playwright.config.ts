import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const baseURL = "http://127.0.0.1:3185";
const inngestURL = "http://127.0.0.1:8295";
const snapshotDir = fileURLToPath(new URL("./test-results/snapshots", import.meta.url));
process.env.DATA_SNAPSHOT_DIR = snapshotDir;
process.env.OPPORTUNITY_OS_E2E_DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5432/opportunity_os_e2e";
const databaseURL = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
if (!new URL(databaseURL).pathname.endsWith("_e2e")) {
  throw new Error("Playwright requires a dedicated database with a name ending in _e2e");
}

process.env.E2E_OWNER_PASSWORD ??= randomBytes(24).toString("hex");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL,
    trace: "on-first-retry"
  },
  webServer: [{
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
      DATA_SNAPSHOT_DIR: snapshotDir,
      INNGEST_DEV: "1",
      INNGEST_BASE_URL: inngestURL,
      INNGEST_APP_ID: "opportunity-os-e2e",
      AI_PROVIDER_FAST: "mock",
      AI_PROVIDER_REASONING: "mock",
      AI_EMBEDDING_PROVIDER: "mock",
      MAIL_PROVIDER_DEFAULT: "mock",
      EXA_API_KEY: "",
      TAVILY_API_KEY: "",
      SERPAPI_API_KEY: "",
      BRAVE_SEARCH_API_KEY: "",
      WORKABLE_API_TOKEN: ""
    }
  }, {
    command: "pnpm --workspace-root exec inngest dev --host 127.0.0.1 --port 8295 --no-discovery --poll-interval 1 " +
      "--connect-gateway-port 8296 --connect-gateway-grpc-port 50152 --connect-executor-grpc-port 50153 " +
      "-u " + baseURL + "/api/inngest",
    url: inngestURL + "/health"
  }],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] }
    }
  ]
});
