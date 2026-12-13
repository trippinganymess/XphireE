import { setTimeout as delay } from "node:timers/promises";
import Bottleneck from "bottleneck";
import robotsParser from "robots-parser";
import {
  MAX_BODY_BYTES, pinnedRequest, publicUrl, untilAborted, USER_AGENT,
  type FetchOptions, type FetchResult
} from "./network-transport.ts";

export { MAX_BODY_BYTES, USER_AGENT } from "./network-transport.ts";
export type { FetchResult } from "./network-transport.ts";

export const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT = 20_000;
/** Total wall-clock delay a worker may spend retrying one throttled request. */
const MAX_RETRY_DELAY_MS = 1_500;
const MAX_THROTTLE_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 300;
const JITTER_MS = 200;
const DEFAULT_COOLDOWN_MS = 15_000;
const CAPTCHA_COOLDOWN_MS = 5 * 60_000;
const MAX_COOLDOWN_MS = 24 * 60 * 60_000;
const throttleStatus = new Set([429, 503]);
const ASHBY_API_ORIGIN = "https://api.ashbyhq.com";
const BRAVE_API_ORIGIN = "https://api.search.brave.com";
const ROBOTS_UNAVAILABLE = "Source robots policy is unavailable or denies access.";
const redirects = new Set([301, 302, 303, 307, 308]);
const hosts = new Bottleneck.Group({
  minTime: 250, maxConcurrent: 1, highWater: 64, strategy: Bottleneck.strategy.OVERFLOW
});
const hostTiming = new WeakMap<Bottleneck, { last: number; next: number }>();
type RobotsPolicy = ReturnType<typeof robotsParser> | null;
const rulesCache = new Map<string, { expires: number; rules: Promise<RobotsPolicy> }>();
type Scope = (url: URL) => void;

export type ThrottleReason = "throttled" | "blocked";

/**
 * A safe, provider-agnostic signal that a host asked us to slow down. It deliberately omits
 * response bodies, credentials and host names so it can be surfaced in worker notices.
 */
export class SourceThrottledError extends Error {
  constructor(
    readonly reason: ThrottleReason = "throttled",
    readonly status?: number,
    readonly retryAfterMs?: number
  ) {
    super(reason === "blocked" ? "Source is blocking automated requests." : "Source is temporarily rate limiting requests.");
    this.name = "SourceThrottledError";
  }
}

type Cooldown = { until: number; reason: ThrottleReason; status?: number };
const cooldowns = new Map<string, Cooldown>();

/** Retry-After is either delta-seconds or an HTTP date. Invalid values are ignored. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(Number(trimmed) * 1_000, 24 * 60 * 60_000);
  const at = Date.parse(trimmed);
  if (!Number.isFinite(at)) return undefined;
  return Math.max(0, Math.min(at - now, 24 * 60 * 60_000));
}

function boundedCooldown(ms: number | undefined, fallback = DEFAULT_COOLDOWN_MS) {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return fallback;
  return Math.min(ms, MAX_COOLDOWN_MS);
}

function cooldownFor(hostname: string) {
  const key = hostname.toLowerCase();
  const entry = cooldowns.get(key);
  if (!entry) return undefined;
  if (entry.until <= Date.now()) {
    cooldowns.delete(key);
    return undefined;
  }
  return entry;
}

function throttleError(entry: Cooldown) {
  return new SourceThrottledError(entry.reason, entry.status, Math.max(0, entry.until - Date.now()));
}

function recordCooldown(url: URL, status: number | undefined, retryAfterMs: number | undefined, reason: ThrottleReason = "throttled") {
  const key = url.hostname.toLowerCase();
  const until = Date.now() + boundedCooldown(retryAfterMs);
  const current = cooldowns.get(key);
  if (!current || current.until < until) {
    if (!current && cooldowns.size >= 1024) cooldowns.delete(cooldowns.keys().next().value!);
    cooldowns.set(key, { until, reason, status });
  }
}

/**
 * Remember that a host presented a CAPTCHA/block page. Discovery calls fail closed for the
 * bounded cooldown; they never rotate identity, proxies or user agent to get around it.
 */
export function reportSourceBlocked(input: string, retryAfterMs = CAPTCHA_COOLDOWN_MS) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return;
  }
  recordCooldown(url, undefined, retryAfterMs, "blocked");
}

const credentialName = /(?:key|token|secret|signature|credential|password|passwd|authorization|session|^auth$|^sig$|^code$)/i;
function credentialQuery(url: URL) {
  return [...url.searchParams].filter(([name, value]) => {
    // Greenhouse's public embed URL calls its numeric posting ID "token".
    if (name === "token" && /^\d+$/.test(value) && /^boards(?:\.eu)?\.greenhouse\.io$/.test(url.hostname) && url.pathname === "/embed/job_app") return false;
    return credentialName.test(name);
  });
}

/** Source URLs may become provenance or be handed to a renderer. API keys belong on service requests only. */
export function publicSourceUrl(input: string): URL {
  const url = publicUrl(input);
  if (credentialQuery(url).length) throw new Error("A source URL contains credential parameters.");
  if (/(?:^|\.)(?:linkedin\.com|lnkd\.in)$/.test(url.hostname)) throw new Error("LinkedIn sources require manual import.");
  return url;
}

export function redirectTarget(base: URL, location: string): URL {
  try {
    return publicUrl(new URL(location, base).href);
  } catch {
    throw new Error("Invalid or non-public source redirect.");
  }
}

async function paced(url: URL, options: FetchOptions, limit: number, crawlDelay: number,
  signal: AbortSignal, retryThrottled = false) {
  const host = hosts.key(url.hostname.toLowerCase());
  if (crawlDelay > REQUEST_TIMEOUT) throw new Error("Source crawl delay exceeds the request deadline.");
  const blocked = cooldownFor(url.hostname);
  if (blocked) throw throttleError(blocked);
  return untilAborted(host.schedule(async () => {
    signal.throwIfAborted();
    // Re-check inside the per-host queue so concurrent callers cannot slip past a cooldown
    // that an earlier request in the same host just established.
    const queued = cooldownFor(url.hostname);
    if (queued) throw throttleError(queued);
    const timing = hostTiming.get(host);
    const remaining = timing ? Math.max(timing.last + crawlDelay, timing.next) - Date.now() : 0;
    if (remaining > 0) await delay(remaining, undefined, { signal });
    signal.throwIfAborted();
    for (let attempt = 0; ; attempt++) {
      const now = Date.now();
      hostTiming.set(host, { last: now, next: now + crawlDelay });
      const result = await pinnedRequest(url, options, limit, signal);
      if (!throttleStatus.has(result.status)) return result;
      const retryAfter = parseRetryAfter(result.headers.get("retry-after"));
      const canRetry = retryThrottled && attempt + 1 < MAX_THROTTLE_ATTEMPTS &&
        (retryAfter === undefined || retryAfter <= MAX_RETRY_DELAY_MS);
      if (!canRetry) {
        recordCooldown(url, result.status, retryAfter);
        return result;
      }
      const backoff = Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_RETRY_DELAY_MS);
      const wait = Math.max(crawlDelay, retryAfter ?? 0, backoff + Math.floor(Math.random() * JITTER_MS));
      await delay(wait, undefined, { signal });
      signal.throwIfAborted();
    }
  }), signal);
}

async function loadRobots(origin: string, scope: Scope, signal: AbortSignal): Promise<RobotsPolicy> {
  const canonical = new URL("/robots.txt", origin);
  let url = canonical;
  // Robots retrieval is the anonymous policy bootstrap (RFC 9309 §2.3.1.2). Redirects
  // here get the same destination, DNS, byte, time and pacing checks as the first hop.
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    scope(url);
    const result = await paced(url, {}, 512 * 1024, 0, signal);
    const location = result.headers.get("location");
    if (redirects.has(result.status) && location) {
      url = redirectTarget(url, location);
      continue;
    }
    // RFC 9309 §2.3.1.3 permits access when robots.txt is unavailable.
    // The caller evaluates the direct Ashby 401 for each request.
    if (hop === 0 && origin === ASHBY_API_ORIGIN && result.status === 401) return null;
    // Brave requires authentication and returns 403 to anonymous policy requests.
    if (hop === 0 && origin === BRAVE_API_ORIGIN && result.status === 403) return null;
    if (result.status === 404 || result.status === 410) return robotsParser(canonical.href, "");
    if (result.status < 200 || result.status >= 300) throw new Error(ROBOTS_UNAVAILABLE);
    return robotsParser(canonical.href, new TextDecoder().decode(result.body));
  }
  throw new Error("Source robots redirect limit exceeded.");
}

function robotsFor(url: URL, scope: Scope, signal: AbortSignal) {
  const cached = rulesCache.get(url.origin);
  if (cached && cached.expires > Date.now()) return untilAborted(cached.rules, signal);
  if (rulesCache.size >= 1024) rulesCache.delete(rulesCache.keys().next().value!);
  const rules = loadRobots(url.origin, scope, signal);
  rulesCache.set(url.origin, { expires: Date.now() + 5 * 60_000, rules });
  const evict = () => {
    if (rulesCache.get(url.origin)?.rules === rules) rulesCache.delete(url.origin);
  };
  // Let concurrent callers share the lookup. Recheck robots on the next request after an unavailable policy.
  rules.then((policy) => {
    if (policy === null) evict();
  }, evict);
  return untilAborted(rules, signal);
}

async function checkedHop(url: URL, options: FetchOptions, scope: Scope, signal: AbortSignal,
  allowUnavailablePolicy = false, retryThrottled = true) {
  scope(url);
  const rules = await robotsFor(url, scope, signal);
  if (rules === null) {
    if (!allowUnavailablePolicy) throw new Error(ROBOTS_UNAVAILABLE);
    return paced(url, options, MAX_BODY_BYTES, 0, signal, retryThrottled);
  }
  if (rules.isAllowed(url.href, USER_AGENT) !== true) throw new Error("Source path is disallowed by robots.txt.");
  const crawlDelay = (rules.getCrawlDelay(USER_AGENT) ?? 0) * 1000;
  return paced(url, options, MAX_BODY_BYTES, crawlDelay, signal, retryThrottled);
}

/** Used by the browser's validating proxy. The browser receives redirects as redirects. */
export function guardedSourceHop(input: string, assertAllowed: Scope, signal: AbortSignal): Promise<FetchResult> {
  return checkedHop(publicSourceUrl(input), {}, (url) => {
    publicSourceUrl(url.href);
    assertAllowed(url);
  }, AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]));
}

async function follow(input: string, options: FetchOptions, sourceOnly: boolean, retryThrottled: boolean): Promise<FetchResult> {
  const original = publicUrl(input);
  if (options.method !== undefined && options.method !== "GET" && options.method !== "POST") throw new Error("Unsupported source request method.");
  const serviceRequest = options.method === "POST" || options.body !== undefined || Object.keys(options.headers ?? {}).length > 0;
  // Ashby's public job postings API documents a GET with an optional includeCompensation flag.
  const allowAshbyRobots401 = !sourceOnly && !serviceRequest
    && original.origin === ASHBY_API_ORIGIN
    && /^\/posting-api\/job-board\/[a-z0-9][a-z0-9._-]{0,149}$/i.test(original.pathname)
    && (original.search === "" || /^\?includeCompensation=(true|false)$/.test(original.search));
  const allowBraveRobots403 = !sourceOnly && original.origin === BRAVE_API_ORIGIN
    && original.pathname === "/res/v1/web/search" && (options.method ?? "GET") === "GET"
    && Boolean(options.headers?.["x-subscription-token"]) && !options.body;
  const secrets = new Set(credentialQuery(original).map(([, value]) => value).filter(Boolean));
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (credentialName.test(name) || /^(?:cookie|x-)/i.test(name)) {
      const secret = value.replace(/^(?:Basic|Bearer)\s+/i, "").trim();
      if (secret) secrets.add(secret);
    }
  }
  const scope = (url: URL) => {
    if (sourceOnly) publicSourceUrl(url.href);
    if (url.origin !== original.origin && (serviceRequest || secrets.size || credentialQuery(url).length)) {
      throw new Error("A credentialed or POST source request cannot change origin.");
    }
  };
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT);
  let url = original;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const result = await checkedHop(url, options, scope, signal,
      hop === 0 && (allowAshbyRobots401 || allowBraveRobots403), retryThrottled);
    const location = result.headers.get("location");
    if (!redirects.has(result.status) || !location) {
      const body = Buffer.from(result.body.buffer, result.body.byteOffset, result.body.byteLength);
      const provenance = new URL(result.url);
      for (const [name] of credentialQuery(provenance)) provenance.searchParams.delete(name);
      if ([...secrets].some((secret) => body.includes(secret) || provenance.href.includes(secret))) {
        throw new Error("Source response contains request credentials.");
      }
      return { ...result, url: provenance.href };
    }
    url = redirectTarget(url, location);
    scope(url);
    for (const [, value] of credentialQuery(url)) if (value) secrets.add(value);
    if (result.status === 303 || ((result.status === 301 || result.status === 302) && options.method === "POST")) {
      options = { method: "GET", headers: options.headers };
    }
  }
  throw new Error("Source redirect limit exceeded.");
}

export interface GuardedFetchPolicy {
  /**
   * Search APIs use POST for read-only queries. Callers can opt in explicitly; generic
   * POSTs stay single-shot so a retry cannot duplicate a side effect.
   */
  retryThrottled?: boolean;
}

export function guardedFetch(url: string, options: FetchOptions = {}, policy: GuardedFetchPolicy = {}): Promise<FetchResult> {
  return follow(url, options, false, policy.retryThrottled ?? (options.method ?? "GET") === "GET");
}

export function guardedPageFetch(url: string): Promise<FetchResult> {
  return follow(url, {}, true, true);
}
