import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { createConnection, type AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { MAX_BODY_BYTES, pinnedRequest, publicUrl, resolvePublicAddress } from "../security/network-transport.ts";
import {
  guardedFetch, guardedPageFetch, guardedSourceHop, parseRetryAfter, publicSourceUrl,
  reportSourceBlocked, SourceThrottledError
} from "../security/ssrf.ts";

const resolver = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: resolver }));
const positive = "93.184.216.34";
const second = "93.184.216.35";
const ashbyOrigin = "https://api.ashbyhq.com";
const ashbyFeedPath = "/posting-api/job-board/linear?includeCompensation=true";
const ashbyFeed = ashbyOrigin + ashbyFeedPath;
const pins: (string | undefined)[] = [];
const seen: { host: string; path: string; method: string; key?: string; body: string; time: number }[] = [];
let serve: (request: http.IncomingMessage, response: http.ServerResponse) => void;
const server = http.createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  seen.push({ host: request.headers.host!, path: request.url!, method: request.method!,
    key: request.headers["x-custom-key"] as string | undefined, body: Buffer.concat(chunks).toString(), time: Date.now() });
  serve(request, response);
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  // Exercise the real HTTP parser, request headers and response stream. The test's socket
  // factory records the transport's selected IP, then substitutes only the local fixture wire.
  const connect: typeof http.Agent.prototype.createConnection = (options) => {
    if (!options.lookup) throw new Error("A source socket was opened without a pin.");
    options.lookup(String(options.host), { all: false }, (_error, address) => {
      pins.push(typeof address === "string" ? address : undefined);
    });
    return createConnection({ host: "127.0.0.1", port });
  };
  vi.spyOn(http.Agent.prototype, "createConnection").mockImplementation(connect);
  vi.spyOn(https.Agent.prototype, "createConnection").mockImplementation(connect);
});

beforeEach(() => {
  resolver.mockReset().mockResolvedValue([{ address: positive, family: 4 }]);
  seen.length = 0;
  pins.length = 0;
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404);
    response.end("fixture");
  };
});

afterAll(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

it("rejects non-web protocols, userinfo, local names and non-public address families", () => {
  for (const input of ["file:///etc/hosts", "http://user:secret@source.example", "http://localhost.",
    "http://node.localhost", "http://127.1", "http://0.0.0.0", "http://10.1.2.3", "http://172.31.2.2",
    "http://192.168.0.1", "http://169.254.169.254", "http://100.64.0.1", "http://224.0.0.1", "http://[::1]",
    "http://[fc00::1]", "http://[fe80::42]", "https://[::ffff:127.0.0.1]", "http://[64:ff9b::1]"]) {
    expect(() => publicUrl(input)).toThrow();
  }
  expect(() => publicSourceUrl("https://source.example/?access_token=private")).toThrow(/credential/);
  expect(() => publicSourceUrl("https://www.linkedin.com/jobs")).toThrow(/manual/);
});

it("requires every DNS answer to be public and pins one answer without re-resolving for the socket", async () => {
  resolver.mockResolvedValueOnce([{ address: positive, family: 4 }, { address: "::1", family: 6 }]);
  await expect(resolvePublicAddress(publicUrl("http://mixed.example/"))).rejects.toThrow(/not public/);
  resolver.mockResolvedValueOnce([{ address: second, family: 4 }, { address: positive, family: 4 }])
    .mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
  await pinnedRequest(publicUrl("http://pin.example/"), {}, 1024, AbortSignal.timeout(2000));
  expect(pins).toEqual([second]);
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(seen[0]?.host).toBe("pin.example");
});

it("pins a public DNS64 destination or its equivalent validated A record", async () => {
  const translated = "64:ff9b::6356:1e12";
  const native = "99.86.30.18";
  const url = publicUrl("http://dns64.example/jobs");
  resolver.mockResolvedValueOnce([{ address: translated, family: 6 }, { address: native, family: 4 }])
    .mockResolvedValueOnce([{ address: translated, family: 6 }]);
  await pinnedRequest(url, {}, 1024, AbortSignal.timeout(2000));
  await pinnedRequest(url, {}, 1024, AbortSignal.timeout(2000));
  expect(pins).toEqual([native, translated]);
});

it("rejects mixed DNS64 answers containing non-public IPv4 destinations or local-use translation prefixes", async () => {
  const url = publicUrl("http://dns64.example/jobs");
  for (const address of ["64:ff9b::7f00:1", "64:ff9b::0a00:1", "64:ff9b::a9fe:a9fe",
    "64:ff9b::c0a8:1", "64:ff9b::6440:1", "64:ff9b::e000:1", "64:ff9b:1::6356:1e12"]) {
    resolver.mockResolvedValueOnce([{ address: positive, family: 4 }, { address, family: 6 }]);
    await expect(resolvePublicAddress(url)).rejects.toThrow(/not public/);
    expect(() => publicUrl("http://[" + address + "]/")).toThrow(/not public/);
  }
  expect(pins).toEqual([]);
});

it("checks robots at a redirect's destination and never opens its disallowed path", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") {
      response.end(request.headers.host === "next.example" ? "User-agent: *\nDisallow: /closed" : "");
    } else {
      response.writeHead(302, { location: "http://next.example/closed" }).end();
    }
  };
  await expect(guardedPageFetch("http://first.example/open")).rejects.toThrow(/robots/);
  expect(seen.map(({ host, path }) => host + path)).toEqual(["first.example/robots.txt", "first.example/open", "next.example/robots.txt"]);
});

it("revalidates DNS after retrieving robots and fails closed on a private answer", async () => {
  resolver.mockResolvedValueOnce([{ address: positive, family: 4 }])
    .mockResolvedValueOnce([{ address: "10.2.3.4", family: 4 }]);
  await expect(guardedFetch("http://changing.example/jobs")).rejects.toThrow(/not public/);
  expect(seen.map((hit) => hit.path)).toEqual(["/robots.txt"]);
});

it("paces same-host requests including concurrent callers, and shares the robots lookup", async () => {
  await Promise.all([guardedFetch("http://pace.example/a"), guardedFetch("http://pace.example/b")]);
  expect(seen.map((hit) => hit.path).sort()).toEqual(["/a", "/b", "/robots.txt"]);
  expect(seen[1]!.time - seen[0]!.time).toBeGreaterThan(200);
  expect(seen[2]!.time - seen[1]!.time).toBeGreaterThan(200);
});

it("honors the source's crawler-specific delay and rejects non-public redirects before dialing", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.end("User-agent: OpportunityOS\nCrawl-delay: 1");
    else response.writeHead(302, { location: "http://127.0.0.1/internal" }).end();
  };
  await expect(guardedPageFetch("http://delayed.example/")).rejects.toThrow(/non-public/);
  expect(seen).toHaveLength(2);
  expect(seen[1]!.time - seen[0]!.time).toBeGreaterThan(900);
});

it("fails closed for unavailable robots and enforces a five-redirect budget", async () => {
  serve = (_request, response) => { response.writeHead(503).end(); };
  await expect(guardedFetch("http://unavailable.example/jobs")).rejects.toThrow(/robots/);
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else response.writeHead(302, { location: "/again" }).end();
  };
  await expect(guardedFetch("http://loop.example/start")).rejects.toThrow(/redirect limit/);
  expect(seen.filter((hit) => hit.path === "/again")).toHaveLength(5);
});

it("preserves service credentials only on same-origin hops and never includes them in robots requests", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else if (request.url === "/start") response.writeHead(307, { location: "/same" }).end();
    else response.writeHead(307, { location: "http://elsewhere.example/" }).end();
  };
  await expect(guardedFetch("http://service.example/start", {
    method: "POST", headers: { "X-Custom-Key": "fixture-secret" }, body: "private input"
  })).rejects.toThrow(/cannot change origin/);
  expect(seen.map(({ path, key, body }) => [path, key, body])).toEqual([
    ["/robots.txt", undefined, ""], ["/start", "fixture-secret", "private input"], ["/same", "fixture-secret", "private input"]
  ]);
  for (const [url, options] of [
    ["http://service.example/foreign?api_key=secret", {}],
    ["http://service.example/foreign", { headers: { "X-Other": "secret" } }],
    ["http://service.example/foreign", { method: "POST", body: "private" }]
  ] as const) {
    await expect(guardedFetch(url, options)).rejects.toThrow(/cannot change origin/);
  }
  expect(seen.every((hit) => hit.host === "service.example")).toBe(true);
});

it("rejects oversized compressed/inflated bytes, declared body sizes and stalled responses", async () => {
  const url = publicUrl("http://bounds.example/file");
  serve = (_request, response) => { response.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(2048))); };
  await expect(pinnedRequest(url, {}, 512, AbortSignal.timeout(2000))).rejects.toThrow(/byte limit/);
  serve = (_request, response) => { response.writeHead(200, { "content-length": MAX_BODY_BYTES + 1 }).flushHeaders(); };
  await expect(pinnedRequest(url, {}, 512, AbortSignal.timeout(2000))).rejects.toThrow(/byte limit/);
  serve = (_request, response) => { response.writeHead(200).flushHeaders(); };
  await expect(pinnedRequest(url, {}, 512, AbortSignal.timeout(100))).rejects.toThrow();
});

it("removes service keys from returned provenance and rejects credential-echoing bodies", async () => {
  const result = await guardedFetch("http://keyed.example/search?q=engineer&api_key=fixture-key");
  expect(result.url).toBe("http://keyed.example/search?q=engineer");
  expect(seen.at(-1)?.path).toContain("api_key=fixture-key");
  serve = (_request, response) => { response.end("echoed fixture-key"); };
  await expect(guardedFetch("http://keyed.example/search", { headers: { authorization: "Bearer fixture-key" } }))
    .rejects.toThrow("Source response contains request credentials.");
});

it("fetches Ashby's anonymous public feed when its canonical robots URL returns 401", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(401).end();
    else response.end('{"jobs":[]}');
  };
  await expect(guardedFetch(ashbyFeed)).resolves.toMatchObject({ status: 200, url: ashbyFeed });
  expect(seen.map(({ path, method, body }) => [path, method, body])).toEqual([
    ["/robots.txt", "GET", ""], [ashbyFeedPath, "GET", ""]
  ]);
});

it("keeps the Ashby robots 401 limited to anonymous HTTPS API requests sharing the lookup", async () => {
  serve = (request, response) => response.writeHead(request.url === "/robots.txt" ? 401 : 200).end();
  const requests = [
    guardedFetch(ashbyFeed, { method: "GET" }),
    guardedFetch(ashbyOrigin + "/job.list"),
    guardedFetch(ashbyOrigin + "/posting-api/job-board/linear/private"),
    guardedFetch(ashbyFeed + "&api_key=fixture-key"),
    guardedFetch(ashbyFeed, { headers: { Authorization: "Bearer fixture-key" } }),
    guardedFetch(ashbyFeed, { headers: { Cookie: "session=fixture-key" } }),
    guardedFetch(ashbyFeed, { method: "POST" }),
    guardedFetch(ashbyFeed, { body: "" }),
    guardedFetch(ashbyFeed.replace("https:", "http:")),
    guardedFetch(ashbyFeed.replace("api.ashbyhq.com", "ashby.example")),
    guardedPageFetch(ashbyFeed),
    guardedSourceHop(ashbyFeed, vi.fn(), AbortSignal.timeout(2000))
  ];
  const [allowed, ...blocked] = requests;
  await Promise.all([
    expect(allowed).resolves.toMatchObject({ status: 200 }),
    ...blocked.map((request) => expect(request).rejects.toThrow(/robots policy/))
  ]);
  expect(seen.filter(({ path }) => path !== "/robots.txt").map(({ path }) => path)).toEqual([ashbyFeedPath]);
});

it("retrieves newly available Ashby robots rules after a 401 and enforces Disallow", async () => {
  vi.resetModules();
  const { guardedFetch: fetchWithFreshCache } = await import("../security/ssrf.ts");
  serve = (request, response) => response.writeHead(request.url === "/robots.txt" ? 401 : 200).end();
  await expect(fetchWithFreshCache(ashbyFeed)).resolves.toMatchObject({ status: 200 });
  serve = (_request, response) => {
    response.end("User-agent: *\nDisallow: /posting-api/job-board/");
  };
  await expect(fetchWithFreshCache(ashbyFeed)).rejects.toThrow(/disallowed by robots/);
  expect(seen.map(({ path }) => path)).toEqual(["/robots.txt", ashbyFeedPath, "/robots.txt"]);
});

it.each([403, 429, 503])("blocks the Ashby feed when robots returns HTTP %i", async (status) => {
  vi.resetModules();
  const { guardedFetch: isolatedFetch } = await import("../security/ssrf.ts");
  serve = (_request, response) => response.writeHead(status).end();
  await expect(isolatedFetch(ashbyFeed)).rejects.toThrow(/robots policy/);
  expect(seen.map(({ path }) => path)).toEqual(["/robots.txt"]);
});

it("returns a 401 from the Ashby feed itself to its caller", async () => {
  serve = (_request, response) => response.writeHead(401).end();
  const path = "/posting-api/job-board/linear?includeCompensation=false";
  await expect(guardedFetch(ashbyOrigin + path)).resolves.toMatchObject({ status: 401 });
  expect(seen.map((hit) => hit.path)).toEqual(["/robots.txt", path]);
});

it("requires normal robots checks on both robots and feed redirects", async () => {
  const feedPath = "/posting-api/job-board/linear";
  const feed = ashbyOrigin + feedPath;
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(302, { location: "/rules" }).end();
    else response.writeHead(401).end();
  };
  await expect(guardedFetch(feed)).rejects.toThrow(/robots policy/);
  expect(seen.map(({ path }) => path)).toEqual(["/robots.txt", "/rules"]);

  seen.length = 0;
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(401).end();
    else response.writeHead(302, { location: "/posting-api/job-board/other" }).end();
  };
  await expect(guardedFetch(feed)).rejects.toThrow(/robots policy/);
  expect(seen.map(({ path }) => path)).toEqual(["/robots.txt", feedPath, "/robots.txt"]);
});

it("enforces response bounds for the Ashby robots lookup and DNS checks on the feed", async () => {
  serve = (_request, response) => response.writeHead(401, { "content-length": 512 * 1024 + 1 }).end();
  await expect(guardedFetch(ashbyFeed)).rejects.toThrow(/byte limit/);
  expect(seen.map(({ path }) => path)).toEqual(["/robots.txt"]);

  seen.length = 0;
  serve = (_request, response) => response.writeHead(401).end();
  resolver.mockResolvedValueOnce([{ address: positive, family: 4 }])
    .mockResolvedValueOnce([{ address: "10.2.3.4", family: 4 }]);
  await expect(guardedFetch(ashbyFeed)).rejects.toThrow(/not public/);
  expect(seen.map(({ path }) => path)).toEqual(["/robots.txt"]);
});

it("limits Brave's anonymous robots 403 to the authenticated search API and honors published rules", async () => {
  const url = "https://api.search.brave.com/res/v1/web/search?q=jobs";
  const options = { headers: { "x-subscription-token": "fixture-token" } };
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(403).end();
    else response.writeHead(request.headers["x-subscription-token"] ? 200 : 401).end();
  };
  await expect(guardedFetch(url, options)).resolves.toMatchObject({ status: 200 });
  await expect(guardedPageFetch(url)).rejects.toThrow(/robots/);
  await expect(guardedFetch(url.replace("search?", "other?"), options)).rejects.toThrow(/robots/);
  serve = (_, response) => response.end("User-agent: *\nDisallow: /res/");
  await expect(guardedFetch(url, options)).rejects.toThrow(/disallowed/);
});

it("parses Retry-After delta-seconds, HTTP dates and invalid values", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  expect(parseRetryAfter("3", now)).toBe(3000);
  expect(parseRetryAfter("0", now)).toBe(0);
  expect(parseRetryAfter(new Date(now + 5_000).toUTCString(), now)).toBe(5_000);
  expect(parseRetryAfter("not-a-date", now)).toBeUndefined();
  expect(parseRetryAfter(null, now)).toBeUndefined();
});

it("honors Retry-After on 429 and retries the same source identity", async () => {
  let calls = 0;
  serve = (request, response) => {
    if (request.url === "/robots.txt") {
      response.writeHead(404).end();
      return;
    }
    calls++;
    if (calls === 1) response.writeHead(429, { "retry-after": "0" }).end("slow down");
    else response.end("fixture");
  };
  await expect(guardedFetch("http://retry.example/jobs")).resolves.toMatchObject({ status: 200 });
  const attempts = seen.filter(({ path }) => path === "/jobs");
  expect(attempts).toHaveLength(2);
  expect(new Set(attempts.map(({ host }) => host))).toEqual(new Set(["retry.example"]));
});

it("backs off repeated 503s, then fails closed on the same host without more requests", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else response.writeHead(503).end("busy");
  };
  await expect(guardedFetch("http://flaky.example/jobs")).resolves.toMatchObject({ status: 503 });
  expect(seen.filter(({ path }) => path === "/jobs")).toHaveLength(3);
  seen.length = 0;
  await expect(guardedFetch("http://flaky.example/jobs")).rejects.toBeInstanceOf(SourceThrottledError);
  expect(seen).toHaveLength(0);
});

it("does not sleep a worker for an excessive Retry-After and cools the host down", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else response.writeHead(429, { "retry-after": "120" }).end("slow down");
  };
  const started = Date.now();
  await expect(guardedFetch("http://longwait.example/jobs")).resolves.toMatchObject({ status: 429 });
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(seen.filter(({ path }) => path === "/jobs")).toHaveLength(1);
  seen.length = 0;
  await expect(guardedFetch("http://longwait.example/jobs")).rejects.toBeInstanceOf(SourceThrottledError);
  expect(seen).toHaveLength(0);
});

it("fails closed without a request for a host reported as blocked or CAPTCHA-gated", async () => {
  reportSourceBlocked("http://captcha.example/search");
  await expect(guardedFetch("http://captcha.example/search")).rejects.toBeInstanceOf(SourceThrottledError);
  expect(seen).toHaveLength(0);
});

it("shares one host cooldown with concurrent callers", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else response.writeHead(429, { "retry-after": "120" }).end("slow down");
  };
  const results = await Promise.allSettled([
    guardedFetch("http://concurrent.example/jobs"),
    guardedFetch("http://concurrent.example/jobs")
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const rejected = results.filter((result) => result.status === "rejected");
  expect(rejected).toHaveLength(1);
  expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(SourceThrottledError);
  expect(seen.filter(({ path }) => path === "/jobs")).toHaveLength(1);
});

it("observes a long Retry-After even when the original POST must not be retried", async () => {
  serve = (request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else response.writeHead(429, { "retry-after": "3600" }).end();
  };
  const url = "https://post-cooldown.example/search";
  await expect(guardedFetch(url, { method: "POST" })).resolves.toMatchObject({ status: 429 });
  const blocked = await guardedFetch(url).catch((error: unknown) => error);
  expect(blocked).toBeInstanceOf(SourceThrottledError);
  expect((blocked as SourceThrottledError).retryAfterMs).toBeGreaterThan(3_590_000);
  expect(seen.filter(({ path }) => path === "/search")).toHaveLength(1);
});
