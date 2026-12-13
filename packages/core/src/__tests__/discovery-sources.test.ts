import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config";
import { createDiscoveryPlan, discoveryRequestSchema, matchesDiscoveryGoal } from "../agents/discovery-plan";
import type { SearchEngine } from "../providers/search-engines";
import { guardedFetch, guardedPageFetch } from "../security/ssrf";
import { localSearxng } from "../tools/local-searxng";
import { discoverBoard, discoverPage, searchDiscoveryUrls, type DiscoveryBoard, type SourceContext } from "../tools/discovery-sources";
import { discoverHackerNews } from "../tools/hacker-news";

vi.mock("../security/ssrf", async (original) => ({
  ...await original<typeof import("../security/ssrf")>(), guardedFetch: vi.fn(), guardedPageFetch: vi.fn()
}));
vi.mock("../tools/local-searxng", () => ({ localSearxng: vi.fn() }));
const transport = vi.mocked(guardedFetch);
const pageTransport = vi.mocked(guardedPageFetch);
const board: DiscoveryBoard = { provider: "greenhouse", token: "acme", domain: "acme.example", company: "Acme" };
const greenhouse = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true&pay_transparency=true";
let ctx: SourceContext;
let snapshotDir: string;

function response(url: string, data: unknown, status = 200, contentType = "application/json") {
  return { url, status, body: Buffer.from(typeof data === "string" ? data : JSON.stringify(data)),
    headers: new Headers({ "content-type": contentType }) };
}

beforeEach(async () => {
  vi.resetAllMocks();
  snapshotDir = await mkdtemp(join(tmpdir(), "opportunity-source-"));
  ctx = { workspaceId: "workspace-A", runId: "run-A", config: loadConfig({
    AUTH_SECRET: "test-only-discovery-source-auth-secret", AUTH_LOCAL_PASSWORD: "fixture", ENCRYPTION_KEY: "ab".repeat(32),
    DATA_SNAPSHOT_DIR: snapshotDir
  }) };
});
afterEach(async () => { await rm(snapshotDir, { recursive: true, force: true }); });

describe("Hacker News hiring discovery", () => {
  const title = "Ask HN: Who is hiring? (December 2026)";
  const author = "whoishiring";
  const threadUrl = "https://hn.algolia.com/api/v1/items/100";
  const comment = {
    id: 101, parent_id: 100, type: "comment", created_at: "2026-12-01T17:00:00.000Z",
    text: 'Acme | Senior Platform Engineer | Remote (Europe)<p>We use FPGA systems. <a href="https://jobs.acme.example/roles/123">Apply</a><script>COBOL</script>'
  };
  const thread = {
    id: 100, type: "story", title, author, children: [
      comment, { ...comment, id: 102, parent_id: 101 },
      { ...comment, id: 103, text: comment.text.replace("jobs.acme.example", "unrelated.example") },
      { ...comment, id: 104, text: "Location: Pune | Seeking Platform Engineer roles | https://personal.example" },
    ]
  };

  it("saves only grounded top-level hiring posts and keeps their original source evidence", async () => {
    const searchUrl = "https://hn.algolia.com/api/v1/search_by_date?" +
      new URLSearchParams({ query: "Ask HN: Who is hiring?", tags: "story,author_whoishiring", hitsPerPage: "10" });
    const source = response(threadUrl, thread);
    transport.mockResolvedValueOnce(response(searchUrl, { hits: [{ objectID: "100", title, author }] })).mockResolvedValueOnce(source);
    ctx.keywords = ["FPGA", "COBOL"];

    const { candidates } = await discoverHackerNews(undefined, ctx);
    expect(candidates).toHaveLength(1);
    const candidate = candidates[0]!;
    expect(candidate).toMatchObject({
      title: "Senior Platform Engineer", company: "Acme", domain: "acme.example", location: "Remote (Europe)",
      source: "hacker_news", url: "https://news.ycombinator.com/item?id=101", postedAt: comment.created_at,
      evidence: { sourceUrl: threadUrl, contentHash: createHash("sha256").update(source.body).digest("hex") }
    });
    expect(candidate.summary).toContain("FPGA");
    expect(candidate.summary).not.toContain("COBOL");
    expect(await readFile(candidate.evidence.snapshotPath)).toEqual(source.body);
    expect(transport.mock.calls.map(([url]) => url)).toEqual([searchUrl, threadUrl]);
    const { criteria, sources } = createDiscoveryPlan(discoveryRequestSchema.parse({
      query: "remote FPGA", source: "hacker_news"
    }), null, [board]);
    expect(sources).toEqual([{ kind: "hacker_news" }]);
    expect(criteria.searchWeb).toBe(false);
    expect(matchesDiscoveryGoal(candidate, criteria, new Date(comment.created_at))).toBe(true);
    expect(matchesDiscoveryGoal(candidate, { ...criteria, goal: "COBOL" }, new Date(comment.created_at))).toBe(false);
  });

  it("routes pasted and watched comments to Hacker News and verifies their hiring-thread parent", async () => {
    const url = "https://news.ycombinator.com/item?id=101";
    const { sources } = createDiscoveryPlan(discoveryRequestSchema.parse({ query: url }), null, []);
    expect(sources).toEqual([{ kind: "hacker_news", id: 101 }]);
    const commentUrl = "https://hn.algolia.com/api/v1/items/101";
    transport.mockResolvedValueOnce(response(commentUrl, comment)).mockResolvedValueOnce(response(threadUrl, thread));
    expect((await discoverHackerNews(101, ctx)).candidates[0]).toMatchObject({ url, evidence: { sourceUrl: commentUrl } });

    transport.mockResolvedValueOnce(response(commentUrl, comment))
      .mockResolvedValueOnce(response(threadUrl, { ...thread, author: "other" }));
    expect((await discoverHackerNews(101, { ...ctx })).candidates).toEqual([]);
  });
});

describe("public ATS adapters", () => {
  it("groups Greenhouse locations by requisition, uses the newest update, and snapshots the exact response", async () => {
    const data = { jobs: [
      { id: 10, internal_job_id: 88, title: "Engineer", location: { name: "Toronto" }, updated_at: "2026-10-20T12:00:00Z" },
      { id: 11, internal_job_id: 88, title: "R&amp;D Engineer", location: { name: "Montr&eacute;al" },
        content: "&lt;p&gt;The role uses TypeScript and FPGA design.&lt;/p&gt;",
        first_published: "2026-10-10T10:00:00Z", updated_at: "2026-10-21T12:00:00Z",
        absolute_url: "https://job-boards.greenhouse.io/acme/jobs/11?utm_medium=fixture&gh_src=listing" },
      { id: 12, internal_job_id: null, title: "Office Manager", absolute_url: "https://unrelated.example/jobs/12" }
    ] };
    const source = response(greenhouse, data);
    transport.mockResolvedValue(source);
    ctx.keywords = ["FPGA", "COBOL"];
    const result = await discoverBoard(board, ctx);
    expect(transport).toHaveBeenCalledExactlyOnceWith(greenhouse, undefined);
    expect(result.notice).toContain("MockAdapter");
    expect(result.candidates).toHaveLength(2);
    const [first, second] = result.candidates;
    expect(first).toMatchObject({
      title: "R&D Engineer", location: "Montréal / Toronto", company: "Acme", domain: "acme.example", externalId: "88",
      postedAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-21T12:00:00.000Z",
      source: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/11",
      evidence: { sourceUrl: greenhouse, contentHash: createHash("sha256").update(source.body).digest("hex") }
    });
    expect(first?.summary).toContain("FPGA");
    expect(first?.summary).toContain("TypeScript");
    expect(first?.summary).not.toContain("COBOL");
    expect(await readFile(first!.evidence.snapshotPath)).toEqual(source.body);
    expect(second).toMatchObject({ externalId: "12", url: "https://job-boards.greenhouse.io/acme/jobs/12" });
    expect(second?.postedAt).toBeUndefined();
    const replay = await discoverBoard(board, ctx);
    expect(replay).toEqual(result);
    expect(transport).toHaveBeenCalledTimes(1);

    data.jobs[2]!.title = "Senior Office Manager";
    transport.mockResolvedValue(response(greenhouse, data));
    const fresh = await discoverBoard(board, { ...ctx, maxAgeMs: 0 });
    expect(fresh.candidates[0]?.contentHash).toBe(first?.contentHash);
    expect(fresh.candidates[1]?.contentHash).not.toBe(second?.contentHash);
    expect(fresh.candidates[0]?.evidence.contentHash).not.toBe(first?.evidence.contentHash);
  });

  it("tries the EU Lever host only after a US 404 and keeps the public regional posting identity", async () => {
    const us = "https://api.lever.co/v0/postings/acme?mode=json";
    const eu = "https://api.eu.lever.co/v0/postings/acme?mode=json";
    transport.mockResolvedValueOnce(response(us, {}, 404)).mockResolvedValueOnce(response(eu, [{
      id: "posting-7", text: "Platform Engineer", categories: { location: "Amsterdam" },
      createdAt: Date.parse("2026-11-02T12:00:00Z"), descriptionPlain: "Our stack includes PostgreSQL.",
      hostedUrl: "https://jobs.eu.lever.co/acme/posting-7?lever-source=social"
    }]));
    const input = { ...board, provider: "lever" as const };
    const result = await discoverBoard(input, ctx);
    expect(transport.mock.calls.map(([url]) => url)).toEqual([us, eu]);
    expect(result.candidates).toMatchObject([{ externalId: "posting-7", title: "Platform Engineer", location: "Amsterdam",
      url: "https://jobs.eu.lever.co/acme/posting-7", postedAt: "2026-11-02T12:00:00.000Z", evidence: { sourceUrl: eu } }]);
    transport.mockReset().mockResolvedValueOnce(response(us, "contact support: private body", 429));
    await expect(discoverBoard(input, { ...ctx, maxAgeMs: 0 })).rejects.toThrow("The lever board returned HTTP 429.");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("derives Ashby IDs from the supplied tenant's posting URLs and skips unlisted or unidentifiable jobs", async () => {
    const api = "https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true";
    transport.mockResolvedValue(response(api, { jobs: [
      { title: "Designer", location: "Paris", jobUrl: "https://jobs.ashbyhq.com/acme/ashby-id", publishedAt: "2026-09-01" },
      { title: "Unlisted role", id: "secret-id", isListed: false },
      { title: "Ambiguous employer", jobUrl: "https://jobs.ashbyhq.com/elsewhere/unknown" }
    ] }));
    const result = await discoverBoard({ ...board, provider: "ashby" }, ctx);
    expect(result.candidates).toMatchObject([{ externalId: "ashby-id", title: "Designer", domain: board.domain,
      postedAt: "2026-09-01T00:00:00.000Z" }]);
    expect(result.notice).toContain("Skipped 1");
  });

  it("uses Workable's account credential only at its jobs endpoint and follows published-job pagination", async () => {
    const input = { ...board, provider: "workable" as const };
    expect(await discoverBoard(input, ctx)).toMatchObject({ candidates: [], notice: expect.stringContaining("Missing Key") });
    expect(transport).not.toHaveBeenCalled();
    const enabled = { ...ctx, config: { ...ctx.config, WORKABLE_API_TOKEN: "fixture-workable-secret" } };
    transport.mockImplementation(async (url) => response(url, new URL(url).searchParams.has("since_id") ?
      { jobs: [{ shortcode: "P2", title: "Nurse", state: "published", location: { city: "York", country: "UK" } }] } :
      { jobs: [{ shortcode: "D1", title: "Internal draft", state: "draft" }], paging: { next: "/spi/v3/jobs?since_id=20" } }));
    const result = await discoverBoard(input, enabled);
    expect(result.candidates).toMatchObject([{ externalId: "P2", location: "York, UK", url: "https://apply.workable.com/acme/j/P2/" }]);
    for (const [url, options] of transport.mock.calls) {
      expect(new URL(url).origin).toBe("https://acme.workable.com");
      expect(new URL(url).searchParams.get("state")).toBe("published");
      expect(options?.headers).toEqual({ Authorization: "Bearer fixture-workable-secret" });
    }
    transport.mockReset().mockImplementation(async (url) => response(url, {
      jobs: [], paging: { next: "https://other.workable.com/spi/v3/jobs" }
    }));
    await expect(discoverBoard(input, { ...enabled })).rejects.toThrow("Invalid Workable pagination endpoint.");
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("web discovery", () => {
  it("keeps two employer fragment routes distinct through the board and search, with fragment-free HTTP evidence", async () => {
    const base = "https://careers.acme.example/portal";
    const routes = [base + "#/details/1", base + "#/details/2"];
    const unsafe = base + "#/details/3?step=apply&amp;session_id=private-capability";
    transport.mockResolvedValueOnce(response(greenhouse, { jobs: [
      { id: 101, title: "Design Engineer", absolute_url: base + "?utm_source=board#/details/1" },
      { id: 102, title: "Design Engineer", absolute_url: routes[1] },
      { id: 103, title: "Design Engineer", absolute_url: unsafe }
    ] }));
    const { candidates } = await discoverBoard(board, ctx);
    expect(candidates.map(({ url }) => url)).toEqual([...routes, "https://job-boards.greenhouse.io/acme/jobs/103"]);
    expect(candidates.every(({ evidence }) => evidence.sourceUrl === greenhouse)).toBe(true);
    expect(JSON.stringify(candidates)).not.toContain("private-capability");

    transport.mockImplementationOnce(async (url) => response(url, { results: [
      { url: unsafe }, { url: base + "#access_token=private-capability" },
      { url: base + "?utm_session=private-capability#/details/2" }, ...routes.map((url) => ({ url }))
    ] }));
    const found = await searchDiscoveryUrls("two openings", { ...ctx, search: { engine: "exa" }, config: { ...ctx.config, EXA_API_KEY: "fixture-exa" } });
    expect(found.urls).toEqual(routes);
    for (const route of found.urls) {
      expect(await discoverPage(route, ctx)).toMatchObject({ candidates: [], notice: expect.stringMatching(/fragment route/) });
    }
    await expect(discoverPage(unsafe, ctx)).rejects.toThrow("Invalid input for discover_page.");
    expect(pageTransport).not.toHaveBeenCalled();
  });

  it("requests only Exa search results, validates URLs, and preserves a snapshot without releasing search snippets", async () => {
    ctx.search = { engine: "exa" };
    const keyless = await searchDiscoveryUrls("remote design", ctx);
    expect(keyless).toMatchObject({ urls: [], notice: expect.stringContaining("Missing Key") });
    expect(transport).not.toHaveBeenCalled();
    const enabled = { ...ctx, config: { ...ctx.config, EXA_API_KEY: "fixture-exa-key" }, search: {
      engine: "exa" as const, limit: 3, domains: ["acme.example"], dateRange: { start: "2026-11-01" }
    } };
    const url = "https://acme.example/careers/designer";
    transport.mockImplementation(async (api) => response(api, { results: [
      { url: url + "?utm_source=top", title: "Arbitrary provider title", text: "Untrusted search snippet" },
      { url }, { url: "https://other.example/vacancy" }, { url: url + "?api_key=private" }, { url: "file:///tmp/not-public" }
    ] }));
    const search = await searchDiscoveryUrls("remote design", enabled);
    expect(search.urls).toEqual([url]);
    const [api, options] = transport.mock.calls[0]!;
    expect(api).toBe("https://api.exa.ai/search");
    expect(options?.headers?.["x-api-key"]).toBe("fixture-exa-key");
    expect(JSON.parse(options!.body!)).toEqual({ query: "remote design", type: "auto", numResults: 3,
      includeDomains: ["acme.example"], startPublishedDate: "2026-11-01" });
    expect(search.evidence?.sourceUrl).toBe(api);
    expect(JSON.stringify(search)).not.toContain("Untrusted search snippet");
    expect(JSON.stringify(search)).not.toContain("fixture-exa-key");
  });

  const posting = "https://jobs.acme.example/careers/engineer";
  const hits = [{ url: posting + "?utm_source=search", snippet: "Untrusted search snippet" },
    { url: posting }, { url: "http://127.0.0.1/internal" }, { url: "https://other.example/engineer" }];
  const cases = [
    {
      engine: "langsearch", endpoint: "https://api.langsearch.com/v1/web-search", method: "POST",
      body: { code: "200", data: { webPages: { value: hits } } }
    },
    {
      engine: "tavily", endpoint: "https://api.tavily.com/search", method: "POST", body: { results: hits }
    },
    {
      engine: "google_custom_search", endpoint: "https://customsearch.googleapis.com/customsearch/v1", method: "GET",
      body: { kind: "customsearch#search", items: hits.map(({ url }) => ({ link: url })) }
    },
    {
      engine: "duckduckgo", endpoint: "https://html.duckduckgo.com/html/", method: "POST",
      body: hits.map(({ url }) => `<a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}">Job</a>`).join("")
    },
    {
      engine: "brave", endpoint: "https://api.search.brave.com/res/v1/web/search", method: "GET",
      body: { type: "search", web: { results: hits } }
    },
    {
      engine: "searxng", endpoint: "https://search.example/tools/search", method: "POST", body: { results: hits }
    }
  ] as const satisfies readonly { engine: SearchEngine; endpoint: string; method: string; body: unknown }[];

  it.each(cases)("uses only $engine and returns validated posting URLs", async ({ engine, endpoint, method, body }) => {
    Object.assign(ctx.config, {
      EXA_API_KEY: "fixture-exa", LANGSEARCH_API_KEY: "fixture-langsearch", TAVILY_API_KEY: "fixture-tavily",
      GOOGLE_CUSTOM_SEARCH_API_KEY: "fixture-google", GOOGLE_CUSTOM_SEARCH_ENGINE_ID: "fixture-cx",
      SEARXNG_URL: "https://search.example/tools/", BRAVE_SEARCH_API_KEY: "fixture-brave"
    });
    ctx.search = { engine, domains: ["acme.example"] };
    transport.mockResolvedValueOnce(response(endpoint, body));
    const search = await searchDiscoveryUrls("platform engineer", ctx);
    expect(search.urls).toEqual([posting]);
    expect(search.evidence).toMatchObject({ sourceUrl: endpoint });
    expect(JSON.stringify(search)).not.toContain("Untrusted search snippet");
    expect(transport).toHaveBeenCalledTimes(1);
    const [requestUrl, options] = transport.mock.calls[0]!;
    const parsed = new URL(requestUrl);
    expect(parsed.origin + parsed.pathname).toBe(endpoint);
    expect(options?.method ?? "GET").toBe(method);
    switch (engine) {
      case "google_custom_search":
        expect(Object.fromEntries(parsed.searchParams)).toEqual({ q: "platform engineer", key: "fixture-google", cx: "fixture-cx", num: "10" });
        break;
      case "langsearch":
      case "tavily":
        expect(options?.headers?.authorization).toBe(`Bearer fixture-${engine}`);
        expect(JSON.parse(options!.body!)).toMatchObject({ query: "platform engineer" });
        break;
      case "searxng":
        expect(new URLSearchParams(options?.body).get("format")).toBe("json");
        break;
      case "duckduckgo":
        expect(new URLSearchParams(options?.body).get("q")).toBe("platform engineer");
        break;
      case "brave":
        expect(options?.headers?.["x-subscription-token"]).toBe("fixture-brave");
        break;
    }
  });

  it("surfaces missing selected credentials and DuckDuckGo challenges without falling back to Exa", async () => {
    ctx.config.EXA_API_KEY = "fixture-exa";
    ctx.search = { engine: "tavily" };
    await expect(searchDiscoveryUrls("platform engineer", ctx)).resolves.toMatchObject({
      urls: [], notice: expect.stringContaining("Missing Key (TAVILY_API_KEY)")
    });
    expect(transport).not.toHaveBeenCalled();

    delete ctx.search;
    transport.mockResolvedValueOnce(response("https://html.duckduckgo.com/html/", '<form id="challenge-form"></form>', 202));
    vi.mocked(localSearxng).mockResolvedValueOnce(Buffer.from(JSON.stringify({ results: hits })));
    const result = await searchDiscoveryUrls("platform engineer", ctx);
    expect(result.urls).toContain(posting);
    expect(result.notice).toContain("Used SearXNG");
    expect(result.evidence?.sourceUrl).toBe("docker://opportunity-os-searxng/search");
    expect(JSON.parse(await readFile(result.evidence!.snapshotPath, "utf8"))).toEqual({ results: hits });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("uses Docker without a URL and reports when both keyless engines fail", async () => {
    ctx.search = { engine: "searxng" };
    vi.mocked(localSearxng).mockRejectedValueOnce(new Error("private details"));
    transport.mockRejectedValueOnce(new Error("blocked"));
    await expect(searchDiscoveryUrls("platform engineer", ctx)).resolves.toMatchObject({
      urls: [], notice: expect.stringContaining("Start Docker")
    });
    expect(localSearxng).toHaveBeenCalledWith("platform engineer");
  });

  it("keeps shared ATS identities scoped to the configured tenant and rejects conflicting or redirected employers", async () => {
    const url = "https://jobs.lever.co/acme/42";
    const lever = { ...board, provider: "lever" as const };
    pageTransport.mockResolvedValue(response(url, "Job title: Senior Engineer\nLocation: Remote", 200, "text/plain"));
    expect((await discoverPage(url, ctx)).candidates).toEqual([]);
    expect((await discoverPage(url, { ...ctx, maxAgeMs: 0, boards: [{ ...lever, token: "other" }] })).candidates).toEqual([]);
    expect(pageTransport).toHaveBeenCalledTimes(2);
    pageTransport.mockClear();
    expect((await discoverPage(url, { ...ctx, boards: [lever, { ...lever, domain: "different.example" }] })).candidates).toEqual([]);
    expect(pageTransport).not.toHaveBeenCalled();
    const body = "Job title: Senior Engineer\nLocation: Remote\nCompany: Imaginary Employer\nPython experience required.";
    pageTransport.mockResolvedValue(response(url, body, 200, "text/plain"));
    const known = await discoverPage(url, { ...ctx, maxAgeMs: 0, boards: [lever] });
    expect(known.candidates).toMatchObject([{ title: "Senior Engineer", location: "Remote", domain: "acme.example",
      company: "Acme", externalId: "42", evidence: { sourceUrl: url } }]);
    expect(JSON.stringify(known)).not.toContain("Imaginary Employer");
    pageTransport.mockResolvedValue(response("https://jobs.lever.co/other/42", body, 200, "text/plain"));
    expect((await discoverPage(url, { ...ctx, boards: [lever], maxAgeMs: 0 })).candidates).toEqual([]);
  });

  it("locally extracts an employer page with a missing model key and never manufactures a role on a non-posting", async () => {
    const url = "https://acme.example/careers/product";
    const html = "<html><head><title>Product Designer</title></head><body><main><h1>Product Designer</h1>" +
      "<p>Location: Remote</p><p>Apply now. Work across product design.</p></main></body></html>";
    pageTransport.mockResolvedValue(response(url, html, 200, "text/html"));
    const config = { ...ctx.config, AI_PROVIDER_FAST: "openai" as const };
    const result = await discoverPage(url, { ...ctx, config });
    expect(result).toMatchObject({ candidates: [{ title: "Product Designer", location: "Remote", domain: board.domain, url }],
      notice: expect.stringContaining("Missing Key (OPENAI_API_KEY)") });
    expect(transport).not.toHaveBeenCalled();
    pageTransport.mockResolvedValue(response(url, "About our studio\nOur team designs software.", 200, "text/plain"));
    expect((await discoverPage(url, { ...ctx, maxAgeMs: 0 })).candidates).toEqual([]);
  });
});
