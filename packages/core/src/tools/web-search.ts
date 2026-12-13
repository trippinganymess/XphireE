import Exa from "exa-js";
import { z } from "zod";
import type { AppConfig } from "../config";
import { canonicalizeDomain } from "../domain/entity-resolution";
import { searchEngines, searchEngineSchema } from "../providers/search-engines";
import { localSearxng } from "./local-searxng";
import { quarantineDuckDuckGoResults } from "../security/quarantine";
import { guardedFetch, reportSourceBlocked, SourceThrottledError, type FetchResult } from "../security/ssrf";
import { employerOwnsHost } from "./ats";
import { parseSourceJson, postingUrlSchema, provenanceSchema, providerFetch, type ToolContract } from "./contract";
import type { SourceContext } from "./discovery-sources";
import { localSearchSource, writeLocalSearchSnapshot, writeSnapshot } from "./snapshot-store";

export const searchInput = z.strictObject({
  engine: searchEngineSchema.optional(),
  query: z.string().trim().min(1).max(10_000),
  domains: z.array(z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i)).max(100).optional(),
  dateRange: z.strictObject({ start: z.iso.date().optional(), end: z.iso.date().optional() }).optional(),
  limit: z.int().min(1).max(100).optional()
});
const searchOutput = z.strictObject({
  urls: z.array(postingUrlSchema), notice: z.string().optional(),
  evidence: provenanceSchema.extend({
    sourceUrl: z.union([z.literal(localSearchSource), provenanceSchema.shape.sourceUrl])
  }).optional()
});
const searchEnvelope = z.object({ results: z.array(z.unknown()) });
export type SearchOptions = Omit<z.infer<typeof searchInput>, "query">;
type SearchRequest = z.infer<typeof searchInput> & { limit: number };
const langSearchEnvelope = z.object({
  code: z.literal([200, "200"]),
  data: z.object({ webPages: z.object({ value: z.array(z.unknown()) }).optional() })
});
const googleEnvelope = z.object({ kind: z.literal("customsearch#search"), items: z.array(z.unknown()).optional() });
const urlHit = z.object({ url: postingUrlSchema });
const linkHit = z.object({ link: z.string() });

async function searchExa({ query, limit, domains, dateRange }: SearchRequest, config: AppConfig) {
  const origin = "https://api.exa.ai";
  let evidence: z.infer<typeof provenanceSchema> | undefined;
  const exa = new Exa(config.EXA_API_KEY!, {
    baseURL: origin, warnings: "silent",
    fetch: providerFetch(origin, async (response) => {
      evidence = await writeSnapshot(response.body, response.url, config.DATA_SNAPSHOT_DIR);
    })
  });
  // The SDK otherwise requests remote page text by default. Page retrieval runs separately.
  const response = await exa.search(query, {
    type: "auto", contents: false, numResults: limit, includeDomains: domains,
    startPublishedDate: dateRange?.start, endPublishedDate: dateRange?.end
  });
  if (!evidence) throw new Error("Missing Exa snapshot.");
  return { hits: searchEnvelope.parse(response).results, evidence };
}

function jsonRequest(key: string, body: object) {
  return {
    method: "POST" as const, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  };
}

function formRequest(fields: Record<string, string>, accept: string) {
  return {
    method: "POST" as const, headers: { "content-type": "application/x-www-form-urlencoded", accept },
    body: new URLSearchParams(fields).toString()
  };
}

async function requestSearch(url: string, options: Parameters<typeof guardedFetch>[1] = {}) {
  const response = await guardedFetch(url, options, { retryThrottled: true });
  if (response.status === 429 || response.status === 503) throw new SourceThrottledError("throttled", response.status);
  return response;
}

async function searchHttp(engine: Exclude<keyof typeof searchEngines, "exa">, input: SearchRequest, config: AppConfig) {
  const { query, limit, domains, dateRange } = input;
  const start = dateRange?.start;
  const end = dateRange?.end;
  let response: FetchResult;
  let hits: unknown[];
  switch (engine) {
    case "brave": {
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.search = new URLSearchParams({ q: query, count: String(Math.min(limit, 20)) }).toString();
      response = await requestSearch(url.href, { headers: {
        accept: "application/json", "x-subscription-token": config.BRAVE_SEARCH_API_KEY!
      } });
      hits = z.object({ web: searchEnvelope.optional(), type: z.literal("search") })
        .parse(parseSourceJson(response.body)).web?.results ?? [];
      break;
    }
    case "langsearch": {
      const today = new Date().toISOString().slice(0, 10);
      const freshness = start ? `${start}..${end ?? today}` : end ? `1970-01-01..${end}` : undefined;
      response = await requestSearch("https://api.langsearch.com/v1/web-search", jsonRequest(config.LANGSEARCH_API_KEY!, {
        query, count: Math.min(limit, 50), includeDomains: domains, freshness
      }));
      hits = langSearchEnvelope.parse(parseSourceJson(response.body)).data.webPages?.value ?? [];
      break;
    }
    case "tavily":
      response = await requestSearch("https://api.tavily.com/search", jsonRequest(config.TAVILY_API_KEY!, {
        query, max_results: Math.min(limit, 20), include_domains: domains, start_date: start, end_date: end,
        include_answer: false, include_raw_content: false
      }));
      hits = searchEnvelope.parse(parseSourceJson(response.body)).results;
      break;
    case "google_custom_search": {
      const url = new URL("https://customsearch.googleapis.com/customsearch/v1");
      url.search = new URLSearchParams({
        q: query, key: config.GOOGLE_CUSTOM_SEARCH_API_KEY!, cx: config.GOOGLE_CUSTOM_SEARCH_ENGINE_ID!,
        num: String(Math.min(limit, 10))
      }).toString();
      response = await requestSearch(url.href, { headers: { accept: "application/json" } });
      const items = googleEnvelope.parse(parseSourceJson(response.body)).items ?? [];
      hits = items.map((item) => ({ url: linkHit.safeParse(item).data?.link }));
      break;
    }
    case "duckduckgo": {
      const url = "https://html.duckduckgo.com/html/";
      response = await requestSearch(url, formRequest({ q: query }, "text/html"));
      if (response.status === 202 || response.status === 403) {
        reportSourceBlocked(url);
        throw new SourceThrottledError("blocked", response.status);
      }
      if (response.status !== 200) throw new Error("Unexpected DuckDuckGo response status.");
      try {
        hits = quarantineDuckDuckGoResults(response.body);
      } catch {
        // A challenge page or unexpected empty shape is a block signal, not a transient format error.
        reportSourceBlocked(url);
        throw new SourceThrottledError("blocked", response.status);
      }
      break;
    }
    case "searxng": {
      if (!config.SEARXNG_URL) {
        const body = await localSearxng(query);
        hits = searchEnvelope.parse(parseSourceJson(body)).results;
        return { hits, evidence: await writeLocalSearchSnapshot(body, config.DATA_SNAPSHOT_DIR) };
      }
      const url = new URL(config.SEARXNG_URL);
      url.pathname = url.pathname.replace(/\/+$/, "") + "/search";
      url.search = "";
      url.hash = "";
      response = await requestSearch(url.href,
        formRequest({ q: query, format: "json", categories: "general" }, "application/json"));
      hits = searchEnvelope.parse(parseSourceJson(response.body)).results;
      break;
    }
  }
  if (response.status === 429 || response.status === 503) throw new SourceThrottledError("throttled", response.status);
  if (response.status !== 200) throw new Error("Unexpected search response status.");
  return { hits, evidence: await writeSnapshot(response.body, response.url, config.DATA_SNAPSHOT_DIR) };
}

function throttleNotice(name: string, error: unknown) {
  if (!(error instanceof SourceThrottledError)) return undefined;
  return error.reason === "blocked"
    ? `${name} is temporarily blocking automated requests.`
    : `${name} is temporarily rate limited.`;
}

export const webSearchTool: ToolContract<z.infer<typeof searchInput>, z.infer<typeof searchOutput>, SourceContext> = {
  name: "web_search", input: searchInput, output: searchOutput,
  async run({ engine = "duckduckgo", limit = 10, ...input }, { config }) {
    const { name, credentials } = searchEngines[engine];
    const missing = credentials.filter((credential) => !config[credential]);
    if (missing.length) return { urls: [], notice: `Missing Key (${missing.join(", ")}). ${name} web search is disabled.` };
    let results;
    let notice: string | undefined;
    const request = { ...input, limit };
    try {
      results = await (engine === "exa" ? searchExa(request, config) : searchHttp(engine, request, config));
    } catch (error) {
      const throttled = throttleNotice(name, error);
      if (engine !== "duckduckgo" && engine !== "searxng") {
        if (throttled) return { urls: [], notice: `${throttled} Try again later.` };
        throw new Error(`${name} web search failed.`);
      }
      const fallback = engine === "duckduckgo" ? "searxng" : "duckduckgo";
      try {
        results = await searchHttp(fallback, request, config);
        notice = throttled
          ? `${throttled} Used ${searchEngines[fallback].name} instead.`
          : `${name} was unavailable. Used ${searchEngines[fallback].name} instead.`;
      } catch (fallbackError) {
        if (throttled || fallbackError instanceof SourceThrottledError) {
          return { urls: [], notice: "DuckDuckGo and SearXNG are temporarily rate limited or blocking automated requests. Try again later." };
        }
        const action = config.SEARXNG_URL ? "Check the SearXNG URL and JSON support." :
          "Start Docker on the worker or set a public SearXNG URL in Settings.";
        return { urls: [], notice: `DuckDuckGo and SearXNG were unavailable. ${action}` };
      }
    }
    const urls = new Set<string>();
    const { domains } = input;
    for (const hit of results.hits) {
      const url = urlHit.safeParse(hit).data?.url;
      if (!url || (domains?.length && !domains.some((domain) => employerOwnsHost(canonicalizeDomain(url), canonicalizeDomain(domain))))) continue;
      urls.add(url);
      if (urls.size >= limit) break;
    }
    return { urls: [...urls], notice, evidence: results.evidence };
  }
};
