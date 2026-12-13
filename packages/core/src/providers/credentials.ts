import { z } from "zod";
import type { AppConfig } from "../config";

export type ProviderCredentialCategory = "ai" | "search" | "ats" | "enrichment" | "mail";
export type ProviderCredentialFieldKind = "secret" | "url" | "text";

export interface ProviderCredentialField {
  key: keyof AppConfig;
  label: string;
  kind: ProviderCredentialFieldKind;
  hint?: string;
}

export interface ProviderCredentialDefinition {
  name: string;
  category: ProviderCredentialCategory;
  description: string;
  fields: readonly ProviderCredentialField[];
}

const catalog = {
  exa: {
    name: "Exa",
    category: "search",
    description: "AI-native web search.",
    fields: [{ key: "EXA_API_KEY", label: "API key", kind: "secret" }]
  },
  langsearch: {
    name: "LangSearch",
    category: "search",
    description: "Web search API used by the LangSearch engine in Discover.",
    fields: [{ key: "LANGSEARCH_API_KEY", label: "API key", kind: "secret" }]
  },
  tavily: {
    name: "Tavily",
    category: "search",
    description: "Search API built for agent and research workflows.",
    fields: [{ key: "TAVILY_API_KEY", label: "API key", kind: "secret" }]
  },
  google_custom_search: {
    name: "Google Custom Search",
    category: "search",
    description: "Requires both the Custom Search JSON API key and the Programmable Search Engine ID.",
    fields: [
      { key: "GOOGLE_CUSTOM_SEARCH_API_KEY", label: "API key", kind: "secret" },
      {
        key: "GOOGLE_CUSTOM_SEARCH_ENGINE_ID",
        label: "Search engine ID (cx)",
        kind: "text",
        hint: "The cx value from Programmable Search Engine."
      }
    ]
  },
  brave: {
    name: "Brave Search", category: "search", description: "Brave Web Search API.",
    fields: [{ key: "BRAVE_SEARCH_API_KEY", label: "API key", kind: "secret" }]
  },
  searxng: {
    name: "SearXNG",
    category: "search",
    description: "Optional public JSON instance. Leave blank to start SearXNG automatically with Docker.",
    fields: [{
      key: "SEARXNG_URL",
      label: "Instance URL",
      kind: "url",
      hint: "Public base URL only, for example https://search.example.com."
    }]
  },
  openrouter: {
    name: "OpenRouter",
    category: "ai",
    description: "Uses free models for fast extraction, reasoning, and embeddings when a route does not specify another provider.",
    fields: [{ key: "OPENROUTER_API_KEY", label: "API key", kind: "secret" }]
  },
  openai: {
    name: "OpenAI",
    category: "ai",
    description: "Used when AI_PROVIDER_FAST, AI_PROVIDER_REASONING, or AI_EMBEDDING_PROVIDER selects OpenAI.",
    fields: [{ key: "OPENAI_API_KEY", label: "API key", kind: "secret" }]
  },
  anthropic: {
    name: "Anthropic",
    category: "ai",
    description: "Used when an AI model route selects Anthropic.",
    fields: [{ key: "ANTHROPIC_API_KEY", label: "API key", kind: "secret" }]
  },
  gemini: {
    name: "Google Gemini",
    category: "ai",
    description: "Used when an AI model route selects Gemini.",
    fields: [{ key: "GEMINI_API_KEY", label: "API key", kind: "secret" }]
  },
  workable: {
    name: "Workable",
    category: "ats",
    description: "Enables public Workable board discovery.",
    fields: [{ key: "WORKABLE_API_TOKEN", label: "API token", kind: "secret" }]
  },
  serpapi: {
    name: "SerpAPI",
    category: "search",
    description: "Search results via the SerpAPI engine.",
    fields: [{ key: "SERPAPI_API_KEY", label: "API key", kind: "secret" }]
  },
  firecrawl: {
    name: "Firecrawl",
    category: "search",
    description: "Web scraping and crawling via the Firecrawl API.",
    fields: [{ key: "FIRECRAWL_API_KEY", label: "API key", kind: "secret" }]
  },
  github: {
    name: "GitHub",
    category: "enrichment",
    description: "Public GitHub enrichment for profiles and repositories.",
    fields: [{ key: "GITHUB_TOKEN", label: "Personal access token", kind: "secret" }]
  },
  hunter: {
    name: "Hunter",
    category: "enrichment",
    description: "Email discovery and verification via Hunter.",
    fields: [{ key: "HUNTER_API_KEY", label: "API key", kind: "secret" }]
  },
  prospeo: {
    name: "Prospeo",
    category: "enrichment",
    description: "Professional contact enrichment via Prospeo.",
    fields: [{ key: "PROSPEO_API_KEY", label: "API key", kind: "secret" }]
  },
  zerobounce: {
    name: "ZeroBounce",
    category: "enrichment",
    description: "Email verification via ZeroBounce.",
    fields: [{ key: "ZEROBOUNCE_API_KEY", label: "API key", kind: "secret" }]
  },
  pdl: {
    name: "People Data Labs",
    category: "enrichment",
    description: "People enrichment via People Data Labs.",
    fields: [{ key: "PDL_API_KEY", label: "API key", kind: "secret" }]
  },
  apollo: {
    name: "Apollo",
    category: "enrichment",
    description: "People and company enrichment via Apollo.",
    fields: [{ key: "APOLLO_API_KEY", label: "API key", kind: "secret" }]
  },
  clearbit: {
    name: "Clearbit",
    category: "enrichment",
    description: "Company and domain enrichment via Clearbit.",
    fields: [{ key: "CLEARBIT_API_KEY", label: "API key", kind: "secret" }]
  },
  gmail: {
    name: "Gmail",
    category: "mail",
    description: "OAuth credentials for sending mail through Gmail.",
    fields: [
      { key: "GMAIL_CLIENT_ID", label: "Client ID", kind: "text" },
      { key: "GMAIL_CLIENT_SECRET", label: "Client secret", kind: "secret" }
    ]
  },
  microsoft: {
    name: "Microsoft Graph",
    category: "mail",
    description: "OAuth credentials for sending mail through Microsoft Graph.",
    fields: [
      { key: "MICROSOFT_CLIENT_ID", label: "Client ID", kind: "text" },
      { key: "MICROSOFT_CLIENT_SECRET", label: "Client secret", kind: "secret" }
    ]
  }
} as const satisfies Record<string, ProviderCredentialDefinition>;

export type ProviderCredentialKey = keyof typeof catalog;

/** The editable credential surface. Only catalog fields can be stored in provider_configs. */
export const providerCredentialCatalog: Record<ProviderCredentialKey, ProviderCredentialDefinition> = catalog;

export const providerCredentialKeys = Object.keys(catalog) as ProviderCredentialKey[];
export const providerCredentialKeySchema = z.enum(providerCredentialKeys as [ProviderCredentialKey, ...ProviderCredentialKey[]]);

export function providerCredentialFields(key: ProviderCredentialKey): readonly ProviderCredentialField[] {
  return providerCredentialCatalog[key].fields;
}

export function providerCredentialValueSchema(kind: ProviderCredentialFieldKind) {
  const value = z.string().trim().min(1, "Enter a value.").max(4096, "The value is too long.")
    .refine((input) => !/[\r\n]/.test(input), "Enter a single-line value.");
  return kind === "url" ? value.pipe(z.url({ protocol: /^https?$/ })) : value;
}
