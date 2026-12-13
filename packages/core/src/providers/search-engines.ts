import { z } from "zod";
import type { AppConfig } from "../config";

export const searchEngines = {
  exa: { name: "Exa", credentials: ["EXA_API_KEY"] },
  langsearch: { name: "LangSearch", credentials: ["LANGSEARCH_API_KEY"] },
  tavily: { name: "Tavily", credentials: ["TAVILY_API_KEY"] },
  google_custom_search: { name: "Google Custom Search", credentials: ["GOOGLE_CUSTOM_SEARCH_API_KEY", "GOOGLE_CUSTOM_SEARCH_ENGINE_ID"] },
  duckduckgo: { name: "DuckDuckGo", credentials: [] },
  searxng: { name: "SearXNG", credentials: [] },
  brave: { name: "Brave Search", credentials: ["BRAVE_SEARCH_API_KEY"] }
} as const satisfies Record<string, { name: string; credentials: readonly (keyof AppConfig)[] }>;

export type SearchEngine = keyof typeof searchEngines;
export const searchEngineSchema = z.enum(Object.keys(searchEngines) as SearchEngine[]);
