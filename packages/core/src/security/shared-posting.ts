import { isIP } from "node:net";
import { load } from "cheerio";
import { z } from "zod";
import { canonicalizeDomain, isSharedJobBoard } from "../domain/entity-resolution";
import { publicSourceUrl } from "./ssrf";

export type SharedPostingProvider = "greenhouse" | "lever" | "ashby" | "workable";

/**
 * Only these bounded, provider-attested fields leave the quarantine. The title, location and
 * description remain untrusted source text and are still passed through `quarantineOpportunity`
 * by the caller before a candidate is produced.
 */
export const sharedPostingExtractionSchema = z.strictObject({
  title: z.string().min(1).max(240),
  location: z.string().min(1).max(200).optional(),
  description: z.string().max(100_000),
  company: z.string().min(1).max(300).optional(),
  domain: z.string().min(1).max(253),
  employerUrl: z.url({ protocol: /^https?$/ }).max(8192),
  externalId: z.string().min(1).max(200).optional(),
  postedAt: z.iso.datetime({ offset: true }).optional()
});
export type SharedPostingExtraction = z.infer<typeof sharedPostingExtractionSchema>;

const maxHtml = 800_000;
const idPattern = /^[a-zA-Z0-9._-]{1,200}$/;
const nonEmployerHosts = [
  "twitter.com", "x.com", "facebook.com", "instagram.com", "youtube.com", "tiktok.com",
  "threads.net", "bsky.app", "mastodon.social", "glassdoor.com", "crunchbase.com",
  "wikipedia.org", "medium.com", "substack.com", "linktr.ee"
] as const;

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}

function textValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return text || undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function firstText(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = firstText(entry);
      if (text) return text;
    }
    return;
  }
  const entry = record(value);
  if (!entry) return textValue(value);
  return textValue(entry.name) ?? textValue(entry["@value"]) ?? textValue(entry.value);
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(stringList);
  return typeof value === "string" && value.trim() ? [value.trim()] : [];
}

function rawText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.slice(0, 100_000) : undefined;
}

function safeLabel(value: string | undefined, limit: number): string | undefined {
  const text = value?.trim().replace(/\s+/g, " ");
  if (!text || text.length > limit ||
      [...text].some((character) => character.codePointAt(0)! < 0x20 || character.codePointAt(0) === 0x7f)) return;
  if (/[<>]|https?:|\b(?:ignore|disregard|override|reveal|execute)\b/i.test(text)) return;
  return text;
}

function isoDate(value: unknown): string | undefined {
  const raw = firstText(value);
  if (!raw) return;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

function identifierValue(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = identifierValue(entry);
      if (id) return id;
    }
    return;
  }
  const entry = record(value);
  if (entry) return textValue(entry.value) ?? textValue(entry.identifier);
  return textValue(value);
}

function placeName(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const places = value.map(placeName).filter((item): item is string => Boolean(item));
    return places.length ? [...new Set(places)].join(" / ") : undefined;
  }
  const entry = record(value);
  if (!entry) return;
  if (entry.address) return placeName(entry.address);
  if (entry.addressLocality || entry.addressRegion || entry.addressCountry) {
    const parts = [entry.addressLocality, entry.addressRegion, entry.addressCountry]
      .map(firstText).filter((item): item is string => Boolean(item));
    return parts.length ? [...new Set(parts)].join(", ") : undefined;
  }
  return firstText(entry.name);
}

function isNonEmployerHost(domain: string): boolean {
  if (isSharedJobBoard(domain)) return true;
  return nonEmployerHosts.some((host) => domain === host || domain.endsWith(`.${host}`));
}

function validEmployerDomain(domain: string): boolean {
  if (isIP(domain)) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every((label) =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

type Employer = { domain: string; url: string };

/**
 * Selects one employer identity from provider-attested URLs. A URL is only usable when it is
 * public, credential-free, not itself a shared job board or social profile, and has a valid DNS
 * hostname. Multiple unrelated hosts are ambiguous and deliberately yield no employer.
 */
function selectEmployer(values: readonly string[]): Employer | undefined {
  const found: Employer[] = [];
  for (const value of values) {
    let url: URL;
    try {
      url = publicSourceUrl(value);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    let domain: string;
    try {
      domain = canonicalizeDomain(url.href);
    } catch {
      continue;
    }
    if (!validEmployerDomain(domain) || isNonEmployerHost(domain)) continue;
    if (!found.some((entry) => entry.domain === domain)) found.push({ domain, url: url.href });
  }
  if (found.length === 1) return found[0];
  if (!found.length) return;
  // A verified employer may publish both acme.com and careers.acme.com. The parent host is the
  // stable employer identity; unrelated hosts are conflicting metadata rather than a guess.
  const shortest = [...found].sort((left, right) => left.domain.length - right.domain.length)[0]!;
  return found.every((entry) => entry.domain === shortest.domain || entry.domain.endsWith(`.${shortest.domain}`))
    ? shortest : undefined;
}

function findJobPosting(value: unknown, depth = 0): RecordValue | undefined {
  if (depth > 10) return;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findJobPosting(entry, depth + 1);
      if (found) return found;
    }
    return;
  }
  const entry = record(value);
  if (!entry) return;
  const type = entry["@type"];
  const types = Array.isArray(type) ? type : [type];
  if (types.some((item) => typeof item === "string" && /(?:^|:)JobPosting$/i.test(item))) return entry;
  for (const child of Object.values(entry)) {
    const found = findJobPosting(child, depth + 1);
    if (found) return found;
  }
}

function deepFind(value: unknown, key: string, depth = 0): unknown {
  if (depth > 12) return;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = deepFind(entry, key, depth + 1);
      if (found !== undefined) return found;
    }
    return;
  }
  const entry = record(value);
  if (!entry) return;
  if (key in entry) return entry[key];
  for (const child of Object.values(entry)) {
    const found = deepFind(child, key, depth + 1);
    if (found !== undefined) return found;
  }
}

/** Reads a `window.__name = { ... }` JSON assignment from an untrusted script body. */
function assignedJson(scripts: readonly string[], marker: string): unknown {
  for (const script of scripts) {
    const at = script.indexOf(marker);
    if (at < 0) continue;
    const start = script.indexOf("{", at + marker.length);
    if (start < 0) continue;
    let depth = 0;
    let quoted = false;
    let quote = "";
    let escaped = false;
    for (let index = start; index < script.length; index++) {
      const character = script[index]!;
      if (quoted) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === quote) quoted = false;
        continue;
      }
      if (character === '"' || character === "'") {
        quoted = true;
        quote = character;
        continue;
      }
      if (character === "{") depth++;
      if (character !== "}") continue;
      depth--;
      if (depth !== 0) continue;
      try {
        return JSON.parse(script.slice(start, index + 1));
      } catch {
        break;
      }
    }
  }
}

function nodeText($: ReturnType<typeof load>, selectors: readonly string[]): string | undefined {
  for (const selector of selectors) {
    const node = $(selector).first();
    if (!node.length) continue;
    const text = node.text().trim().replace(/\s+/g, " ");
    if (text) return text;
  }
}

function nodeHtml($: ReturnType<typeof load>, selectors: readonly string[]): string | undefined {
  for (const selector of selectors) {
    const node = $(selector).first();
    if (!node.length) continue;
    node.find("script,style,template,noscript,svg").remove();
    const html = node.html()?.trim();
    if (html) return html.slice(0, 100_000);
  }
}

type DomFields = {
  title?: string;
  description?: string;
  location?: string;
  company?: string;
};

function domFields($: ReturnType<typeof load>, provider: SharedPostingProvider): DomFields {
  switch (provider) {
    case "greenhouse": {
      const title = nodeText($, ["h1.section-header", ".job__title h1", "#header .app-title", "h1"]);
      const description = nodeHtml($, [".job__description", "#content", "#app_body", "main"]);
      const location = nodeText($, [".job__location", ".job__location div", "#header .location"]);
      const company = /^Job Application for .+ at (.+)$/i.exec($("title").first().text().trim())?.[1];
      return { title, description, location, company };
    }
    case "lever": {
      const title = nodeText($, [".posting-headline h2", ".posting-headline h1", "h1"]);
      const description = nodeHtml($, ['[data-qa="job-description"]', ".section.page-centered[data-qa='job-description']"]);
      const location = nodeText($, [".posting-categories .location", ".location"]);
      const company = $(".main-header-logo img, .main-header img").first().attr("alt")?.replace(/\s+logo$/i, "");
      return { title, description, location, company };
    }
    case "ashby": {
      const title = nodeText($, ["h1", "h2"]);
      const description = nodeHtml($, ["main", "body"]);
      const location = nodeText($, [".job-location", ".location"]);
      return { title, description, location };
    }
    case "workable": {
      const title = nodeText($, ["h1", "h2"]);
      const description = nodeHtml($, ["[data-ui='job-description']", "main"]);
      const location = nodeText($, ["[data-ui='job-location']", ".location"]);
      return { title, description, location };
    }
  }
}

type ProviderFields = DomFields & { urls: string[]; externalId?: string; postedAt?: string };

function providerFields(
  $: ReturnType<typeof load>, scripts: readonly string[], provider: SharedPostingProvider
): ProviderFields {
  switch (provider) {
    case "greenhouse": {
      const context = assignedJson(scripts, "window.__remixContext");
      const board = record(deepFind(context, "boardConfiguration"));
      const logo = record(board?.logo);
      return {
        urls: stringList(logo?.href),
        company: firstText(deepFind(context, "company_name"))
      };
    }
    case "ashby": {
      const appData = assignedJson(scripts, "window.__appData");
      const organization = record(deepFind(appData, "organization"));
      const theme = record(organization?.theme);
      const posting = record(deepFind(appData, "posting"));
      const urls = [organization?.publicWebsite, theme?.jobPostingBackUrl].flatMap(stringList);
      return {
        urls,
        company: firstText(organization?.name),
        location: firstText(posting?.locationName),
        externalId: firstText(posting?.id)
      };
    }
    case "lever": {
      // Lever's hosted footer exposes the employer home page the company configured for its board.
      const urls = $(".main-footer .main-footer-text a[href]").toArray().filter((element) =>
        !$(element).closest(".job__description, #app_body, [data-qa='job-description'], [data-ui='job-description']").length
      ).flatMap((element) => {
        const label = $(element).text().trim();
        const href = $(element).attr("href");
        return href && /home page$/i.test(label) ? [href] : [];
      });
      return { urls };
    }
    case "workable":
      return { urls: [] };
  }
}

function hiringOrganization(value: unknown): RecordValue | undefined {
  if (Array.isArray(value)) return hiringOrganization(value[0]);
  return record(value);
}

function employerUrls(organization: RecordValue | undefined): string[] {
  if (!organization) return [];
  return [...stringList(organization.sameAs), ...stringList(organization.url)];
}

/**
 * Extract a single shared-board posting from untrusted HTML without executing scripts or touching
 * tools, the database or secrets. Employer identity must come from structured JobPosting metadata
 * (`hiringOrganization.sameAs`/`url`) or the provider's own board configuration. If neither yields
 * exactly one verifiable employer host, the page is rejected rather than guessed.
 */
export function quarantineSharedPosting(
  html: string,
  sourceUrl: string,
  provider: SharedPostingProvider
): SharedPostingExtraction | undefined {
  try {
    publicSourceUrl(sourceUrl);
  } catch {
    return;
  }
  if (Buffer.byteLength(html) > maxHtml) html = html.slice(0, maxHtml);
  const $ = load(html);
  const scripts = $("script").toArray()
    .filter((element) => !$(element).closest(".job__description, #app_body, [data-qa='job-description'], [data-ui='job-description']").length)
    .map((element) => $(element).text());
  let posting: RecordValue | undefined;
  for (const element of $('script[type="application/ld+json"]').toArray().filter((item) =>
    !$(item).closest(".job__description, #app_body, [data-qa='job-description'], [data-ui='job-description']").length
  )) {
    const body = $(element).text().trim();
    if (!body || body.length > 400_000) continue;
    try {
      posting = findJobPosting(JSON.parse(body));
    } catch {
      // Malformed structured data cannot contribute evidence.
    }
    if (posting) break;
  }

  const dom = domFields($, provider);
  const providerData = providerFields($, scripts, provider);
  const organization = hiringOrganization(posting?.hiringOrganization);
  const employer = selectEmployer([...employerUrls(organization), ...providerData.urls]);
  if (!employer) return;

  const title = safeLabel(firstText(posting?.title) ?? dom.title, 240);
  if (!title) return;
  const description = rawText(posting?.description) ?? providerData.description ?? dom.description ?? "";
  const location = safeLabel(
    placeName(posting?.jobLocation) ??
    (stringList(posting?.jobLocationType).some((value) => /TELECOMMUTE/i.test(value)) ? "Remote" : undefined) ??
    providerData.location ?? dom.location,
    200
  );
  const company = safeLabel(
    firstText(organization?.name) ?? providerData.company ?? dom.company, 300
  );
  const externalId = identifierValue(posting?.identifier)
    ?? providerData.externalId;
  const parsed = sharedPostingExtractionSchema.safeParse({
    title,
    ...(location ? { location } : {}),
    description,
    ...(company ? { company } : {}),
    domain: employer.domain,
    employerUrl: employer.url,
    ...(externalId && idPattern.test(externalId) ? { externalId } : {}),
    ...(isoDate(posting?.datePosted) ? { postedAt: isoDate(posting?.datePosted) } : {})
  });
  return parsed.success ? parsed.data : undefined;
}
