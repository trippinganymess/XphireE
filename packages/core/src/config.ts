import { z } from "zod";
import { openRouterFreeChat, openRouterFreeEmbedding } from "./providers/openrouter-models";
import { decodeEncryptionKey } from "./security/crypto";

const placeholder = /^REPLACE_WITH_/i;

const requiredSecret = z.string()
  .refine((value) => value.trim().length > 0, "Secret is required")
  .refine((value) => !placeholder.test(value.trimStart()), "Replace the REPLACE_WITH_ placeholder");

const optionalKey = z.string().trim().optional().transform((value) => {
  return value && !placeholder.test(value) ? value : undefined;
});

const nonempty = z.string().trim().min(1);
const httpUrl = z.url({ protocol: /^https?$/ });
const envBoolean = z.stringbool({ truthy: ["true", "1"], falsy: ["false", "0"] });
const envInteger = z.string().trim().regex(/^\d+$/).transform(Number);

export const aiProviderSchema = z.enum(["mock", "openai", "anthropic", "gemini", "openrouter"]);
export type AiProvider = z.infer<typeof aiProviderSchema>;

const envSchema = z.object({
  APP_URL: httpUrl.default("http://localhost:3000"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  AUTH_SECRET: requiredSecret.refine((value) => value.trim().length >= 32, "AUTH_SECRET must have at least 32 characters"),
  AUTH_LOCAL_EMAIL: z.string().trim().toLowerCase().pipe(z.email()).default("owner@opportunity.local"),
  AUTH_LOCAL_PASSWORD: requiredSecret,
  ENCRYPTION_KEY: requiredSecret.refine((value) => {
    try {
      decodeEncryptionKey(value);
      return true;
    } catch {
      return false;
    }
  }, "ENCRYPTION_KEY must be 32 bytes encoded as hex or base64"),
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }).optional(),

  INNGEST_APP_ID: nonempty.default("opportunity-os"),
  INNGEST_DEV: envBoolean.default(false),
  INNGEST_EVENT_KEY: optionalKey,
  INNGEST_SIGNING_KEY: optionalKey,
  INNGEST_BASE_URL: httpUrl.optional(),

  AI_PROVIDER_FAST: aiProviderSchema.optional(),
  AI_MODEL_FAST: nonempty.optional(),
  AI_PROVIDER_REASONING: aiProviderSchema.optional(),
  AI_MODEL_REASONING: nonempty.optional(),
  AI_EMBEDDING_PROVIDER: aiProviderSchema.optional(),
  AI_EMBEDDING_MODEL: nonempty.optional(),
  AI_EMBEDDING_DIMENSIONS: envInteger.pipe(z.literal(1536)).default(1536),
  OPENAI_API_KEY: optionalKey,
  ANTHROPIC_API_KEY: optionalKey,
  GEMINI_API_KEY: optionalKey,
  OPENROUTER_API_KEY: optionalKey,

  EXA_API_KEY: optionalKey,
  LANGSEARCH_API_KEY: optionalKey,
  TAVILY_API_KEY: optionalKey,
  GOOGLE_CUSTOM_SEARCH_API_KEY: optionalKey,
  GOOGLE_CUSTOM_SEARCH_ENGINE_ID: optionalKey,
  SEARXNG_URL: optionalKey.pipe(httpUrl.optional()),
  BRAVE_SEARCH_API_KEY: optionalKey,
  SERPAPI_API_KEY: optionalKey,
  FIRECRAWL_API_KEY: optionalKey,
  WORKABLE_API_TOKEN: optionalKey,
  GITHUB_TOKEN: optionalKey,
  HUNTER_API_KEY: optionalKey,
  PROSPEO_API_KEY: optionalKey,
  ZEROBOUNCE_API_KEY: optionalKey,
  PDL_API_KEY: optionalKey,
  APOLLO_API_KEY: optionalKey,
  CLEARBIT_API_KEY: optionalKey,

  MAIL_PROVIDER_DEFAULT: z.enum(["mock", "gmail", "microsoft"]).default("mock"),
  GMAIL_CLIENT_ID: optionalKey,
  GMAIL_CLIENT_SECRET: optionalKey,
  GMAIL_REDIRECT_URI: httpUrl.optional(),
  MICROSOFT_CLIENT_ID: optionalKey,
  MICROSOFT_CLIENT_SECRET: optionalKey,
  MICROSOFT_TENANT_ID: nonempty.default("common"),
  MICROSOFT_REDIRECT_URI: httpUrl.optional(),

  DEFAULT_DAILY_SEND_CAP: envInteger.pipe(z.number().int().nonnegative()).default(15),
  DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD: envInteger.pipe(z.number().int().min(0).max(100)).default(50),
  AUTO_SEND_TIER_A: envBoolean.default(false),
  OPEN_TRACKING_ENABLED: envBoolean.default(false),
  DATA_SNAPSHOT_DIR: nonempty.default("./data/snapshots")
}).transform((config) => {
  const defaultProvider = config.OPENROUTER_API_KEY ? "openrouter" : "mock";
  const fastProvider = config.AI_PROVIDER_FAST ?? defaultProvider;
  const reasoningProvider = config.AI_PROVIDER_REASONING ?? defaultProvider;
  const embeddingProvider = config.AI_EMBEDDING_PROVIDER ?? defaultProvider;
  return {
    ...config,
    AI_PROVIDER_FAST: fastProvider,
    AI_MODEL_FAST: config.AI_MODEL_FAST ?? (fastProvider === "openrouter" ? openRouterFreeChat : "gpt-4o-mini"),
    AI_PROVIDER_REASONING: reasoningProvider,
    AI_MODEL_REASONING: config.AI_MODEL_REASONING ?? (reasoningProvider === "openrouter" ? openRouterFreeChat : "claude-sonnet-4-20250514"),
    AI_EMBEDDING_PROVIDER: embeddingProvider,
    AI_EMBEDDING_MODEL: config.AI_EMBEDDING_MODEL ?? (embeddingProvider === "openrouter" ? openRouterFreeEmbedding : "text-embedding-3-small")
  };
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return envSchema.parse(env);
}
