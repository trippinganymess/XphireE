import { beforeEach, expect, it, vi } from "vitest";
import type { AppConfig } from "../config";
import type { FetchResult } from "../security/ssrf";
import { webSearchTool } from "../tools/web-search";
import type { SourceContext } from "../tools/discovery-sources";

const fetchMock = vi.hoisted(() => vi.fn());
const blockedMock = vi.hoisted(() => vi.fn());
const snapshotMock = vi.hoisted(() => vi.fn());

vi.mock("../security/ssrf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../security/ssrf")>();
  return { ...actual, guardedFetch: fetchMock, reportSourceBlocked: blockedMock };
});

vi.mock("../tools/snapshot-store", () => ({
  localSearchSource: "docker://opportunity-os-searxng/search",
  writeLocalSearchSnapshot: snapshotMock,
  writeSnapshot: snapshotMock
}));

const provenance = {
  sourceUrl: "https://snapshot.example/search",
  retrievedAt: "2026-01-01T00:00:00.000Z",
  contentHash: "a".repeat(64),
  snapshotPath: "/tmp/snapshot"
};

function config(overrides: Partial<AppConfig> = {}) {
  return {
    SEARXNG_URL: "https://searx.example",
    DATA_SNAPSHOT_DIR: "/tmp/snapshots",
    ...overrides
  } as unknown as AppConfig;
}

function context(overrides: Partial<AppConfig> = {}): SourceContext {
  return { workspaceId: "workspace", runId: "run", config: config(overrides) };
}

function response(status: number, url: string, body: string, headers: Record<string, string> = {}): FetchResult {
  return { status, url, headers: new Headers(headers), body: new TextEncoder().encode(body) };
}

const searxResults = JSON.stringify({ results: [{ url: "https://example.com/jobs" }] });

beforeEach(() => {
  fetchMock.mockReset();
  blockedMock.mockReset();
  snapshotMock.mockReset().mockResolvedValue(provenance);
});

it("returns a safe notice and uses SearXNG when DuckDuckGo is rate limited", async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("duckduckgo")) return response(429, url, "captcha secret from provider", { "retry-after": "0" });
    return response(200, "https://searx.example/search", searxResults);
  });

  const result = await webSearchTool.run({ query: "engineer" }, context());

  expect(result.urls).toEqual(["https://example.com/jobs"]);
  expect(result.notice).toContain("DuckDuckGo is temporarily rate limited.");
  expect(result.notice).toContain("Used SearXNG instead.");
  expect(result.notice).not.toContain("captcha secret");
});

it("treats a DuckDuckGo 202 CAPTCHA as blocked and falls back", async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("duckduckgo")) return response(202, url, '<form id="challenge-form"></form>');
    return response(200, "https://searx.example/search", searxResults);
  });

  const result = await webSearchTool.run({ query: "engineer" }, context());

  expect(blockedMock).toHaveBeenCalledWith("https://html.duckduckgo.com/html/");
  expect(result.urls).toEqual(["https://example.com/jobs"]);
  expect(result.notice).toContain("DuckDuckGo is temporarily blocking automated requests.");
});

it("returns one safe notice when both keyless providers are throttled", async () => {
  fetchMock.mockImplementation(async (url: string) =>
    response(429, url, "provider body with secret", { "retry-after": "120" }));

  const result = await webSearchTool.run({ query: "engineer" }, context());

  expect(result.urls).toEqual([]);
  expect(result.notice).toBe(
    "DuckDuckGo and SearXNG are temporarily rate limited or blocking automated requests. Try again later.");
  expect(result.notice).not.toContain("secret");
});

it("returns a safe notice for a throttled keyed provider instead of throwing", async () => {
  fetchMock.mockResolvedValue(response(503, "https://api.tavily.com/search", "provider body with secret"));

  const result = await webSearchTool.run({ query: "engineer", engine: "tavily" },
    context({ TAVILY_API_KEY: "fixture-key" }));

  expect(result.urls).toEqual([]);
  expect(result.notice).toBe("Tavily is temporarily rate limited. Try again later.");
  expect(result.notice).not.toContain("secret");
});
