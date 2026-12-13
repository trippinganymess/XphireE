import { describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { providerCredentialInputSchema } from "../providers/provider-config";
import { providerCredentialCatalog } from "../providers/credentials";
import { getProviderHealthReport } from "../providers/registry";

describe("provider credential input", () => {
  it("trims a known provider credential", () => {
    expect(providerCredentialInputSchema.parse({
      providerKey: "tavily",
      values: { TAVILY_API_KEY: "  tvly-fixture  " }
    })).toEqual({
      providerKey: "tavily",
      values: { TAVILY_API_KEY: "tvly-fixture" }
    });
  });

  it("rejects empty, unknown, multiline, and malformed URL values", () => {
    expect(providerCredentialInputSchema.safeParse({ providerKey: "exa", values: {} }).success)
      .toBe(false);
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "exa",
      values: { TAVILY_API_KEY: "wrong-provider" }
    }).success).toBe(false);
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "exa",
      values: { EXA_API_KEY: "line-one\nline-two" }
    }).success).toBe(false);
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "searxng",
      values: { SEARXNG_URL: "not-a-url" }
    }).success).toBe(false);
  });

  it("accepts one half of a multi-field provider so an existing value can be kept", () => {
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "google_custom_search",
      values: { GOOGLE_CUSTOM_SEARCH_API_KEY: "only-the-key" }
    }).success).toBe(true);
  });
});

describe("expanded credential catalog", () => {
  it("covers the newly added search, enrichment, and mail providers", () => {
    for (const key of [
      "serpapi", "firecrawl", "github", "hunter", "prospeo", "zerobounce",
      "pdl", "apollo", "clearbit", "gmail", "microsoft"
    ] as const) {
      expect(providerCredentialCatalog[key].fields.length).toBeGreaterThan(0);
    }
    expect(providerCredentialCatalog.gmail.fields.map((field) => field.key)).toEqual([
      "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET"
    ]);
    expect(providerCredentialCatalog.microsoft.fields.map((field) => field.key)).toEqual([
      "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"
    ]);
    expect(providerCredentialCatalog.pdl.name).toBe("People Data Labs");
    expect(providerCredentialCatalog.gmail.name).toBe("Gmail");
    expect(providerCredentialCatalog.microsoft.name).toBe("Microsoft Graph");
  });

  it("accepts credentials for hunter, firecrawl, and gmail", () => {
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "hunter",
      values: { HUNTER_API_KEY: "  hunter-fixture  " }
    }).success).toBe(true);
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "firecrawl",
      values: { FIRECRAWL_API_KEY: "firecrawl-fixture" }
    }).success).toBe(true);
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "gmail",
      values: { GMAIL_CLIENT_ID: "gmail-client-id", GMAIL_CLIENT_SECRET: "gmail-secret" }
    }).success).toBe(true);
  });

  it("rejects cross-provider values for new providers", () => {
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "hunter",
      values: { FIRECRAWL_API_KEY: "wrong-provider" }
    }).success).toBe(false);
    expect(providerCredentialInputSchema.safeParse({
      providerKey: "gmail",
      values: { GMAIL_CLIENT_ID: "gmail-client-id", GRID_API_KEY: "unknown" }
    }).success).toBe(false);
  });
});

describe("OpenRouter provider health", () => {
  const env = {
    AUTH_SECRET: "openrouter-config-fixture-auth-secret",
    AUTH_LOCAL_PASSWORD: "fixture-password",
    ENCRYPTION_KEY: "ab".repeat(32)
  };

  it("reports a missing key for an explicitly selected OpenRouter tier", () => {
    const health = getProviderHealthReport(loadConfig({ ...env, AI_PROVIDER_FAST: "openrouter" }));
    expect(health).toContainEqual(expect.objectContaining({
      key: "model_fast", provider: "openrouter", status: "Missing Key", requiredEnvVars: ["OPENROUTER_API_KEY"]
    }));
  });

  it("disables paid chat models and rejects the free chat router for embeddings", () => {
    const health = getProviderHealthReport(loadConfig({
      ...env,
      OPENROUTER_API_KEY: "fixture-openrouter-key",
      AI_MODEL_FAST: "openrouter/auto",
      AI_EMBEDDING_MODEL: "openrouter/free"
    }));
    expect(health).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "model_fast", provider: "openrouter", status: "Degraded" }),
      expect.objectContaining({ key: "model_reasoning", provider: "openrouter", status: "Active" }),
      expect.objectContaining({ key: "embeddings", provider: "openrouter", status: "Degraded" })
    ]));
  });
});
