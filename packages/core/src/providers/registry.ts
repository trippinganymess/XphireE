import type { AiProvider, AppConfig } from "../config";
import type { ProviderCredentialKey } from "./credentials";
import { isOpenRouterFreeModel } from "./openrouter-models";
import { searchEngines, type SearchEngine } from "./search-engines";

const adapters = [
  { category: "ats", key: "greenhouse", name: "Greenhouse", credentials: [] },
  { category: "ats", key: "lever", name: "Lever", credentials: [] },
  { category: "ats", key: "ashby", name: "Ashby", credentials: [] },
  { category: "ats", key: "workable", name: "Workable", credentials: ["WORKABLE_API_TOKEN"] },
  ...Object.entries(searchEngines).map(([key, engine]) => ({ category: "search" as const, key: key as SearchEngine, ...engine })),
  { category: "search", key: "serpapi", name: "SerpAPI", credentials: ["SERPAPI_API_KEY"] },
  { category: "enrichment", key: "github", name: "GitHub", credentials: ["GITHUB_TOKEN"] },
  { category: "enrichment", key: "hunter", name: "Hunter", credentials: ["HUNTER_API_KEY"] },
  { category: "enrichment", key: "prospeo", name: "Prospeo", credentials: ["PROSPEO_API_KEY"] },
  { category: "enrichment", key: "zerobounce", name: "ZeroBounce", credentials: ["ZEROBOUNCE_API_KEY"] },
  { category: "enrichment", key: "pdl", name: "People Data Labs", credentials: ["PDL_API_KEY"] },
  { category: "enrichment", key: "apollo", name: "Apollo", credentials: ["APOLLO_API_KEY"] },
  { category: "enrichment", key: "clearbit", name: "Clearbit", credentials: ["CLEARBIT_API_KEY"] },
  { category: "mail", key: "gmail", name: "Gmail", credentials: ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET"] },
  {
    category: "mail", key: "microsoft", name: "Microsoft Graph",
    credentials: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"]
  }
] as const satisfies ReadonlyArray<{
  category: string;
  key: string;
  name: string;
  credentials: readonly (keyof AppConfig)[];
}>;

export const aiCredential = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY"
} as const satisfies Record<Exclude<AiProvider, "mock">, keyof AppConfig>;

type Adapter = (typeof adapters)[number];
type AiTier = "model_fast" | "model_reasoning" | "embeddings";

export type ProviderCategory = "ai" | Adapter["category"];
export type ProviderKey = AiTier | Adapter["key"] | "mock";
export type ProviderHealthStatus = "Active" | "Missing Key" | "Degraded" | "Mock";

export interface ProviderHealthItem {
  key: ProviderKey;
  name: string;
  category: ProviderCategory;
  provider: Adapter["key"] | AiProvider;
  status: ProviderHealthStatus;
  detail: string;
  requiredEnvVars: (keyof AppConfig)[];
  model?: string;
}

export interface ProviderHealthOverride {
  hasCredentials?: boolean;
  degraded?: boolean;
}

/** Repository-derived state keyed by adapter provider or AI tier. */
export type ProviderHealthOverrides = Partial<Record<ProviderKey | AiProvider | ProviderCredentialKey, ProviderHealthOverride>>;

const statusDetail: Record<ProviderHealthStatus, string> = {
  Active: "Provider credentials are configured.",
  "Missing Key": "Save credentials in Settings or configure the required provider credentials.",
  Degraded: "The provider is configured and has a reported issue.",
  Mock: "Uses the local mock adapter."
};

function configuredStatus(hasCredentials: boolean, degraded?: boolean): ProviderHealthStatus {
  if (!hasCredentials) {
    return "Missing Key";
  }
  return degraded ? "Degraded" : "Active";
}

export function getProviderHealthReport(config: AppConfig, dbOverrides: ProviderHealthOverrides = {}): ProviderHealthItem[] {
  const routes = [
    { key: "model_fast", name: "Fast model", provider: config.AI_PROVIDER_FAST, model: config.AI_MODEL_FAST },
    { key: "model_reasoning", name: "Reasoning model", provider: config.AI_PROVIDER_REASONING, model: config.AI_MODEL_REASONING },
    { key: "embeddings", name: "Embeddings", provider: config.AI_EMBEDDING_PROVIDER, model: config.AI_EMBEDDING_MODEL }
  ] as const;

  const aiHealth = routes.map(({ key, name, provider, model }): ProviderHealthItem => {
    if (provider === "mock") {
      return { key, name, category: "ai", provider, model, status: "Mock", detail: statusDetail.Mock, requiredEnvVars: [] };
    }

    const override = { ...dbOverrides[provider], ...dbOverrides[key] };
    const credential = aiCredential[provider];
    const hasCredentials = override.hasCredentials ?? Boolean(config[credential]);
    const isEmbedding = key === "embeddings";
    const unsupportedRoute = isEmbedding && provider === "anthropic" ? "Select OpenAI, Gemini, OpenRouter, or mock for embeddings." :
      provider === "openrouter" && !isOpenRouterFreeModel(model, isEmbedding) ?
        "DisabledAdapter. Select a free OpenRouter model for this route." : undefined;
    const status = configuredStatus(hasCredentials, Boolean(unsupportedRoute) || override.degraded);
    const detail = hasCredentials && unsupportedRoute ? unsupportedRoute : statusDetail[status];
    return {
      key,
      name,
      category: "ai",
      provider,
      model,
      status,
      detail: `${provider} / ${model}. ${detail}`,
      requiredEnvVars: [credential]
    };
  });

  const adapterHealth = adapters.map(({ category, key, name, credentials }): ProviderHealthItem => {
    const override = dbOverrides[key];
    const isPublic = credentials.length === 0;
    const hasCredentials = isPublic ||
      (override?.hasCredentials ?? credentials.every((credential) => Boolean(config[credential])));
    const unavailableMail = category === "mail" && hasCredentials;
    const status = configuredStatus(hasCredentials, key === "serpapi" || unavailableMail || override?.degraded);
    const detail = key === "serpapi" && hasCredentials ? "Search paths are disallowed by the provider’s robots.txt." :
      key === "searxng" && !config.SEARXNG_URL ? "Starts on demand with Docker." :
      unavailableMail ? "Mailbox delivery is disabled in this build. Local outreach uses mock mail." :
        status === "Active" && isPublic ? (category === "ats" ? "Public ATS feed." : "No API key required.") :
          statusDetail[status];
    return { key, name, category, provider: key, status, detail, requiredEnvVars: [...credentials] };
  });

  return [...aiHealth, ...adapterHealth, {
    key: "mock", name: "Mock mail", category: "mail", provider: "mock", status: "Mock",
    detail: statusDetail.Mock, requiredEnvVars: []
  }];
}
