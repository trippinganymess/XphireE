import { randomBytes, randomUUID } from "node:crypto";
import { createDb, createPool } from "@opportunity-os/db";
import { providerConfigs, users, workspaces } from "@opportunity-os/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalActor } from "../auth/local-owner";
import { getProviderHealthReport } from "../providers/registry";
import {
  deleteProviderConfig,
  loadWorkspaceConfig,
  ProviderConfigError,
  providerCredentialInputSchema,
  readWorkspaceProviderSettings,
  saveProviderConfig
} from "../providers/provider-config";

const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;

describe.skipIf(!databaseUrl)("provider credentials in PostgreSQL (OPPORTUNITY_OS_E2E_DATABASE_URL)", () => {
  let actor: LocalActor;
  const workspaceIds: string[] = [];

  async function newActor() {
    const workspaceId = randomUUID();
    await createDb().insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "Provider config test" });
    const userId = randomUUID();
    await createDb().insert(users).values({ id: userId, workspaceId, email: `${userId}@test.example` });
    workspaceIds.push(workspaceId);
    return { userId, workspaceId };
  }

  const input = (providerKey: string, values: Record<string, string>) =>
    providerCredentialInputSchema.parse({ providerKey, values });

  beforeAll(() => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_e2e")) {
      throw new Error("Use a migrated _e2e database");
    }
    vi.stubEnv("DATABASE_URL", databaseUrl);
    vi.stubEnv("AUTH_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("AUTH_LOCAL_PASSWORD", "fixture-password");
    vi.stubEnv("ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("EXA_API_KEY", "");
    vi.stubEnv("TAVILY_API_KEY", "");
  });

  beforeEach(async () => {
    actor = await newActor();
  });

  afterEach(async () => {
    if (workspaceIds.length) {
      await createDb().delete(workspaces).where(eq(workspaces.id, workspaceIds.pop()!));
    }
  });

  afterAll(async () => {
    if (workspaceIds.length) {
      await createDb().delete(workspaces).where(eq(workspaces.id, workspaceIds.pop()!));
    }
    vi.unstubAllEnvs();
    if (databaseUrl) await createPool().end();
  });

  it("encrypts saved credentials, never returns them, and uses them ahead of environment fallbacks", async () => {
    vi.stubEnv("EXA_API_KEY", "env-exa-only");
    await saveProviderConfig(actor, input("tavily", { TAVILY_API_KEY: "  workspace-tavily-key  " }));
    await saveProviderConfig(actor, input("exa", { EXA_API_KEY: "workspace-exa-key" }));

    const [saved] = await createDb().select({ encrypted: providerConfigs.encryptedSecretsGcm })
      .from(providerConfigs).where(eq(providerConfigs.workspaceId, actor.workspaceId));
    expect(saved?.encrypted).toMatch(/^v1:/);
    expect(saved?.encrypted).not.toContain("workspace-tavily-key");

    const settings = await readWorkspaceProviderSettings(actor.workspaceId);
    expect(await loadWorkspaceConfig(actor.workspaceId)).toMatchObject({
      TAVILY_API_KEY: "workspace-tavily-key",
      EXA_API_KEY: "workspace-exa-key"
    });
    expect(settings.providers.find(({ key }) => key === "tavily")).toMatchObject({
      status: "Saved",
      saved: true,
      fields: [{ key: "TAVILY_API_KEY", source: "workspace", saved: true, configured: true }]
    });
    expect(JSON.stringify(settings.providers)).not.toContain("workspace-tavily-key");
    expect(JSON.stringify(settings.providers)).not.toContain("workspace-exa-key");
    expect(getProviderHealthReport(settings.config, settings.healthOverrides))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ key: "tavily", status: "Active" }),
        expect.objectContaining({ key: "exa", status: "Active" })
      ]));
  });

  it("reports environment-only credentials and restores the fallback after removal", async () => {
    vi.stubEnv("EXA_API_KEY", "env-exa-only");
    const before = await readWorkspaceProviderSettings(actor.workspaceId);
    expect(before.providers.find(({ key }) => key === "exa")).toMatchObject({
      status: "Environment",
      saved: false,
      fields: [{ source: "environment", saved: false, configured: true }]
    });

    await saveProviderConfig(actor, input("exa", { EXA_API_KEY: "workspace-exa-key" }));
    await deleteProviderConfig(actor, "exa");
    const after = await readWorkspaceProviderSettings(actor.workspaceId);
    expect(after.config.EXA_API_KEY).toBe("env-exa-only");
    expect(after.providers.find(({ key }) => key === "exa")).toMatchObject({
      status: "Environment",
      saved: false
    });
  });

  it("activates free OpenRouter routes for the workspace with a saved key", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", undefined);
    vi.stubEnv("AI_PROVIDER_FAST", undefined);
    vi.stubEnv("AI_PROVIDER_REASONING", "mock");
    vi.stubEnv("AI_EMBEDDING_PROVIDER", undefined);
    vi.stubEnv("AI_MODEL_FAST", undefined);
    vi.stubEnv("AI_EMBEDDING_MODEL", undefined);
    const key = `fixture-${randomUUID()}`;
    const baseConfig = await loadWorkspaceConfig(actor.workspaceId);
    expect(baseConfig.AI_PROVIDER_FAST).toBe("mock");

    await saveProviderConfig(actor, input("openrouter", { OPENROUTER_API_KEY: key }));
    const settings = await readWorkspaceProviderSettings(actor.workspaceId);
    expect(settings.config).toMatchObject({
      AI_PROVIDER_FAST: "openrouter",
      AI_MODEL_FAST: "openrouter/free",
      AI_PROVIDER_REASONING: "mock",
      AI_EMBEDDING_PROVIDER: "openrouter",
      OPENROUTER_API_KEY: key
    });
    expect(getProviderHealthReport(settings.config, settings.healthOverrides)).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "model_fast", provider: "openrouter", status: "Active" }),
      expect.objectContaining({ key: "model_reasoning", status: "Mock" }),
      expect.objectContaining({ key: "embeddings", provider: "openrouter", status: "Active" })
    ]));
    expect(JSON.stringify(settings.providers)).not.toContain(key);
    expect((await loadWorkspaceConfig(randomUUID())).AI_PROVIDER_FAST).toBe("mock");

    expect(await deleteProviderConfig(actor, "openrouter")).toBe(true);
    expect(await loadWorkspaceConfig(actor.workspaceId)).toEqual(baseConfig);
  });

  it("requires every field for a multi-field provider and merges partial updates", async () => {
    await expect(saveProviderConfig(actor, input("google_custom_search", {
      GOOGLE_CUSTOM_SEARCH_API_KEY: "google-only"
    }))).rejects.toBeInstanceOf(ProviderConfigError);
    expect(await createDb().select().from(providerConfigs)
      .where(eq(providerConfigs.workspaceId, actor.workspaceId))).toHaveLength(0);

    await saveProviderConfig(actor, input("google_custom_search", {
      GOOGLE_CUSTOM_SEARCH_API_KEY: "google-key",
      GOOGLE_CUSTOM_SEARCH_ENGINE_ID: "cx-first"
    }));
    await saveProviderConfig(actor, input("google_custom_search", {
      GOOGLE_CUSTOM_SEARCH_ENGINE_ID: "cx-second"
    }));
    expect(await loadWorkspaceConfig(actor.workspaceId)).toMatchObject({
      GOOGLE_CUSTOM_SEARCH_API_KEY: "google-key",
      GOOGLE_CUSTOM_SEARCH_ENGINE_ID: "cx-second"
    });
    expect(await createDb().select().from(providerConfigs)
      .where(eq(providerConfigs.workspaceId, actor.workspaceId))).toHaveLength(1);
  });
});
