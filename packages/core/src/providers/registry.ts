import type { AiProvider, AppConfig } from "../config";

const adapters = [
  { category: "ats", key: "greenhouse", name: "Greenhouse", credentials: [] },
  { category: "ats", key: "lever", name: "Lever", credentials: [] },
  { category: "ats", key: "ashby", name: "Ashby", credentials: [] },
  { category: "ats", key: "workable", name: "Workable", credentials: ["WORKABLE_API_TOKEN"] },
  { category: "search", key: "exa", name: "Exa", credentials: ["EXA_API_KEY"] },
  { category: "search", key: "tavily", name: "Tavily", credentials: ["TAVILY_API_KEY"] },
  { category: "search", key: "brave", name: "Brave Search", credentials: ["BRAVE_SEARCH_API_KEY"] },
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

const aiCredential = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY"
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
export type ProviderHealthOverrides = Partial<Record<ProviderKey | AiProvider, ProviderHealthOverride>>;

const statusDetail: Record<ProviderHealthStatus, string> = {
  Active: "Provider credentials are configured.",
  "Missing Key": "Configure the required provider credentials.",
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
    const unsupportedRoute = key === "embeddings" && provider === "anthropic";
    const status = configuredStatus(hasCredentials, unsupportedRoute || override.degraded);
    const detail = unsupportedRoute && hasCredentials ? "Select OpenAI, Gemini, or mock for embeddings." : statusDetail[status];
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
    const status = configuredStatus(hasCredentials, override?.degraded);
    const detail = isPublic ? "Public ATS feed." : statusDetail[status];
    return { key, name, category, provider: key, status, detail, requiredEnvVars: [...credentials] };
  });

  return [...aiHealth, ...adapterHealth, {
    key: "mock", name: "Mock mail", category: "mail", provider: "mock", status: "Mock",
    detail: statusDetail.Mock, requiredEnvVars: []
  }];
}
