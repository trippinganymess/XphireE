import { createHash } from "node:crypto";
import { z } from "zod";
import { fastExtractionRoute } from "../ai/client";
import { canonicalizeDomain } from "../domain/entity-resolution";
import { InvalidExtraction, quarantineOpportunity } from "../security/quarantine";
import { guardedFetch } from "../security/ssrf";
import { boardSchema, candidatesSchema, parseSourceJson, postingUrlSchema, type ToolContract } from "./contract";
import type { DiscoveryBoard, DiscoveryCandidate, SourceContext } from "./discovery-sources";
import { writeSnapshot } from "./fetch-page";

const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const id = z.union([z.string().regex(idPattern), z.int().nonnegative().transform(String)]);
const text = z.string().nullish();
const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

function isoDate(value: string | number | null | undefined): string | undefined {
  if (typeof value !== "number" && !date.safeParse(value).success) return;
  const parsed = new Date(value as string | number);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

type Posting = {
  id: string; externalId: string; title: string; location?: string; url: string;
  postedAt?: string; updatedAt?: string; description: string
};

export function employerOwnsHost(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Tenant and posting identifiers derived solely from the provider's public URL format. */
export function sharedPostingId(url: URL, board: DiscoveryBoard): string | undefined {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const [tenant, second, third] = path;
  let posting: string | undefined;
  switch (board.provider) {
    case "greenhouse":
      if (!/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/.test(host)) return;
      if (tenant === board.token && second === "jobs" && path.length === 3) posting = third;
      if (url.pathname === "/embed/job_app" && url.searchParams.get("for") === board.token) {
        posting = url.searchParams.get("token") ?? undefined;
      }
      break;
    case "lever":
      if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
        if (tenant === board.token && (path.length === 2 || (path.length === 3 && third === "apply"))) posting = second;
      }
      break;
    case "ashby":
      if (host === "jobs.ashbyhq.com" && tenant === board.token &&
          (path.length === 2 || (path.length === 3 && third === "application"))) posting = second;
      break;
    case "workable":
      if (host === "apply.workable.com" && tenant === board.token && second === "j") posting = third;
      if (host === `${board.token.toLowerCase()}.workable.com` && (tenant === "jobs" || tenant === "j")) posting = second;
      break;
  }
  return posting && idPattern.test(posting) ? posting : undefined;
}

function actualUrl(value: string | null | undefined): URL | undefined {
  const parsed = postingUrlSchema.safeParse(value);
  return parsed.success ? new URL(parsed.data) : undefined;
}

function postingUrl(board: DiscoveryBoard, value: string | null | undefined, postingId: string, fallback: string): string {
  const supplied = actualUrl(value);
  if (supplied) {
    const knownEmployer = employerOwnsHost(canonicalizeDomain(supplied.href), board.domain);
    const knownBoard = sharedPostingId(supplied, board) === postingId;
    // This tenantless Workable shortlink is bound to a shortcode in the authenticated API record.
    const workableShortlink = board.provider === "workable" && supplied.hostname === "apply.workable.com" &&
      supplied.pathname.replace(/\/$/, "") === `/j/${postingId}`;
    if (knownEmployer || knownBoard || workableShortlink) return supplied.href;
  }
  return fallback;
}

const greenhouseJob = z.object({
  id, internal_job_id: id.nullish(), title: z.string(), absolute_url: text, content: text,
  location: z.object({ name: text }).nullish(), first_published: text, updated_at: text
});
const leverJob = z.object({
  id, text: z.string(), hostedUrl: text, categories: z.object({ location: text, commitment: text, team: text }).nullish(),
  createdAt: z.number().nullish(), descriptionPlain: text, description: text, openingPlain: text,
  additionalPlain: text, additional: text, lists: z.array(z.object({ text, content: text })).nullish(), workplaceType: text
});
const ashbyJob = z.object({
  id: id.nullish(), title: z.string(), location: text, jobUrl: text, publishedAt: text, department: text,
  employmentType: text, descriptionPlain: text, descriptionHtml: text, isListed: z.boolean().optional()
});
const workableJob = z.object({
  id: id.nullish(), shortcode: id, title: z.string(), state: text, shortlink: text, url: text, application_url: text,
  published_at: text, created_at: text, description: text, requirements: text, benefits: text,
  location: z.object({ location_str: text, city: text, region: text, country: text }).nullish()
});

function readPosting(
  raw: unknown, board: DiscoveryBoard, apiHost: string
): Posting | "unlisted" | undefined {
  const token = board.token;
  switch (board.provider) {
    case "greenhouse": {
      const row = greenhouseJob.safeParse(raw).data;
      if (!row) return;
      return {
        id: row.id, externalId: row.internal_job_id ?? row.id, title: row.title,
        location: row.location?.name ?? undefined, postedAt: isoDate(row.first_published), updatedAt: isoDate(row.updated_at),
        url: postingUrl(board, row.absolute_url, row.id, `https://job-boards.greenhouse.io/${token}/jobs/${row.id}`),
        description: row.content ?? ""
      };
    }
    case "lever": {
      const row = leverJob.safeParse(raw).data;
      if (!row) return;
      const site = apiHost === "api.eu.lever.co" ? "jobs.eu.lever.co" : "jobs.lever.co";
      return {
        id: row.id, externalId: row.id, title: row.text, location: row.categories?.location ?? undefined,
        postedAt: isoDate(row.createdAt), url: postingUrl(board, row.hostedUrl, row.id, `https://${site}/${token}/${row.id}`),
        description: [
          row.descriptionPlain || row.description, row.openingPlain, row.categories?.team, row.categories?.commitment,
          row.workplaceType, ...(row.lists ?? []).flatMap((section) => [section.text, section.content]), row.additionalPlain || row.additional
        ].filter(Boolean).join("\n")
      };
    }
    case "ashby": {
      const row = ashbyJob.safeParse(raw).data;
      if (!row) return;
      if (row.isListed === false) return "unlisted";
      const url = actualUrl(row.jobUrl);
      const postingId = row.id ?? (url && sharedPostingId(url, board));
      if (!postingId) return;
      return {
        id: postingId, externalId: postingId, title: row.title, location: row.location ?? undefined,
        postedAt: isoDate(row.publishedAt),
        url: postingUrl(board, row.jobUrl, postingId, `https://jobs.ashbyhq.com/${token}/${postingId}`),
        description: [row.descriptionPlain || row.descriptionHtml, row.department, row.employmentType].filter(Boolean).join("\n")
      };
    }
    case "workable": {
      const row = workableJob.safeParse(raw).data;
      if (!row) return;
      if (row.state && row.state !== "published") return "unlisted";
      const location = row.location;
      return {
        id: row.shortcode, externalId: row.shortcode, title: row.title,
        location: location?.location_str || [location?.city, location?.region, location?.country].filter(Boolean).join(", ") || undefined,
        url: postingUrl(board, row.shortlink || row.application_url || row.url, row.shortcode,
          `https://apply.workable.com/${token}/j/${row.shortcode}/`),
        postedAt: isoDate(row.published_at), description: [row.description, row.requirements, row.benefits].filter(Boolean).join("\n")
      };
    }
  }
}

function boardUrl({ provider, token }: DiscoveryBoard): URL {
  switch (provider) {
    case "greenhouse": return new URL(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true&pay_transparency=true`);
    case "lever": return new URL(`https://api.lever.co/v0/postings/${token}?mode=json`);
    case "ashby": return new URL(`https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`);
    case "workable": {
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(token)) throw new Error("Invalid Workable account subdomain.");
      return new URL(`https://${token}.workable.com/spi/v3/jobs?state=published&include_fields=description&limit=100`);
    }
  }
}

const jobsEnvelope = z.object({
  jobs: z.array(z.unknown()), paging: z.object({ next: z.string().nullable().optional() }).nullish()
});

function nextWorkablePage(current: URL, link: string): URL {
  let next: URL;
  try { next = new URL(link, current); } catch { throw new Error("Invalid Workable pagination link."); }
  if (next.origin !== current.origin || next.pathname !== current.pathname || next.username || next.password) {
    throw new Error("Invalid Workable pagination endpoint.");
  }
  next.searchParams.set("state", "published");
  next.searchParams.set("include_fields", "description");
  next.hash = "";
  return next;
}

function preferPosting(current: Posting, other: Posting): boolean {
  const diff = (current.updatedAt ?? "").localeCompare(other.updatedAt ?? "");
  return diff > 0 || (diff === 0 && current.id.localeCompare(other.id) < 0);
}

export const atsTool: ToolContract<DiscoveryBoard, z.infer<typeof candidatesSchema>, SourceContext> = {
  name: "fetch_ats_board", input: boardSchema, output: candidatesSchema,
  async run(board, context) {
    const token = board.provider === "workable" ? context.config.WORKABLE_API_TOKEN : undefined;
    if (board.provider === "workable" && !token) {
      return { candidates: [], notice: "Missing Key (WORKABLE_API_TOKEN). Workable discovery is disabled." };
    }
    let endpoint: URL | undefined = boardUrl(board);
    const extraction = fastExtractionRoute(context);
    const candidates: DiscoveryCandidate[] = [];
    const emitted = new Set<string>();
    const visited = new Set<string>();
    const notices = new Set<string>();
    let skipped = 0;
    while (endpoint) {
      if (visited.has(endpoint.href) || visited.size >= 100) {
        notices.add("Workable pagination stopped before the end of the feed.");
        break;
      }
      visited.add(endpoint.href);
      const response = await guardedFetch(endpoint.href, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
      const final = new URL(response.url);
      if (final.origin !== endpoint.origin || final.pathname.replace(/\/$/, "") !== endpoint.pathname.replace(/\/$/, "")) {
        throw new Error("Unexpected ATS API redirect.");
      }
      if (response.status === 404 && board.provider === "lever" && endpoint.host === "api.lever.co") {
        endpoint.hostname = "api.eu.lever.co";
        continue;
      }
      if (response.status !== 200) throw new Error(`The ${board.provider} board returned HTTP ${response.status}.`);
      const payload = parseSourceJson(response.body);
      const envelope = board.provider === "lever" ? undefined : jobsEnvelope.safeParse(payload).data;
      const rows = envelope?.jobs ?? (board.provider === "lever" && Array.isArray(payload) ? payload : undefined);
      if (!rows) throw new Error("The ATS response did not contain a job list.");
      const evidence = await writeSnapshot(response.body, response.url, context.config.DATA_SNAPSHOT_DIR);
      const postings = new Map<string, { representative: Posting; locations: Set<string> }>();
      for (const raw of rows) {
        const row = readPosting(raw, board, endpoint.host);
        if (row === "unlisted") continue;
        if (!row) { skipped++; continue; }
        // Greenhouse publishes location-specific posts under one internal requisition.
        const group = postings.get(row.externalId) ?? { representative: row, locations: new Set<string>() };
        if (row.location) group.locations.add(row.location);
        if (preferPosting(row, group.representative)) group.representative = row;
        postings.set(row.externalId, group);
      }
      for (const { representative: row, locations } of postings.values()) {
        if (emitted.has(row.externalId)) continue;
        const additionalLocations = [...locations].filter((place) => place !== row.location).sort();
        let fields;
        try {
          fields = await quarantineOpportunity({ kind: "posting", title: row.title, location: row.location, additionalLocations,
            description: row.description }, extraction.select, context.keywords);
        } catch (error) {
          if (!(error instanceof InvalidExtraction)) throw error;
          skipped++;
          continue;
        }
        if (!fields) { skipped++; continue; }
        emitted.add(row.externalId);
        candidates.push({
          ...fields, source: board.provider, domain: board.domain, company: board.company,
          url: row.url, externalId: row.externalId, postedAt: row.postedAt, updatedAt: row.updatedAt,
          contentHash: createHash("sha256").update(JSON.stringify({ ...row, additionalLocations })).digest("hex"), evidence
        });
      }
      const next = envelope?.paging?.next;
      endpoint = board.provider === "workable" && next ? nextWorkablePage(endpoint, next) : undefined;
    }
    if (extraction.notice) notices.add(extraction.notice);
    if (skipped) notices.add(`Skipped ${skipped} posting(s) without validated fields.`);
    return { candidates, notice: [...notices].join(" ") || undefined };
  }
};
