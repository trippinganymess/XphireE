import { randomUUID } from "node:crypto";
import { createDb, createPool } from "@opportunity-os/db";
import { agentRuns, workspaces } from "@opportunity-os/db/schema";
import { and, eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { fastExtractionRoute } from "../ai/client";
import { loadConfig } from "../config";
import { quarantineOpportunity } from "../security/quarantine";
import { guardedFetch } from "../security/ssrf";

vi.mock("../security/ssrf", async (original) => ({
  ...await original<typeof import("../security/ssrf")>(), guardedFetch: vi.fn()
}));

const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
it.skipIf(!databaseUrl)("persists grounded and rejected model attempts in agent_runs", async () => {
  if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_e2e")) throw new Error("Use a migrated _e2e database");
  vi.stubEnv("DATABASE_URL", databaseUrl);
  const db = createDb();
  const workspaceId = randomUUID();
  try {
    await db.insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "Quarantine audit test" });
    const input = { kind: "posting" as const, title: "Site Engineer", description: "This text stays in quarantine." };
    const routes = [
      { provider: "openai", model: "gpt-4o-mini", costUsd: 0.0000108 },
      { provider: "openrouter", model: "meta/muse-ember-1.1:free", costUsd: 0 }
    ];
    for (const { provider, model, costUsd } of routes) {
      const runId = randomUUID();
      const config = loadConfig({ AUTH_SECRET: "fixture-only-postgres-audit-test-secret", AUTH_LOCAL_PASSWORD: "fixture",
        ENCRYPTION_KEY: "ab".repeat(32), AI_PROVIDER_FAST: provider, AI_MODEL_FAST: model,
        OPENAI_API_KEY: "fixture-only-model-credential", OPENROUTER_API_KEY: "fixture-only-model-credential" });
      const { select } = fastExtractionRoute({ config, workspaceId, runId });
      for (const titleIndex of [0, 10]) {
        vi.mocked(guardedFetch).mockImplementationOnce(async (url) => ({
          url, status: 200, headers: new Headers({ "content-type": "application/json" }),
          body: Buffer.from(JSON.stringify({ id: "completion", created: 1796188800, model,
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant",
              content: JSON.stringify({ titleIndex, locationIndex: null }) } }],
            usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48, cost: costUsd } }))
        }));
        const attempt = quarantineOpportunity(input, select);
        if (titleIndex === 0) await expect(attempt).resolves.toMatchObject({ title: "Site Engineer" });
        else await expect(attempt).rejects.toThrow(/ungrounded/);
      }
      const rows = await db.select().from(agentRuns)
        .where(and(eq(agentRuns.workspaceId, workspaceId), eq(agentRuns.runId, runId)));
      expect(rows.map(({ status }) => status).sort()).toEqual(["invalid_output", "succeeded"]);
      for (const row of rows) {
        expect(row).toMatchObject({ runId, model: `${provider}/${model}`, tokensIn: 40, tokensOut: 8,
          costUsd, toolsCalledJson: [], completedAt: expect.any(Date) });
      }
      expect(JSON.stringify(rows)).not.toMatch(/This text stays|fixture-only-model-credential/);
    }
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await createPool().end();
    vi.unstubAllEnvs();
  }
});
