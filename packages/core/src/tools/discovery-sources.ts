import type { z } from "zod";
import { fastExtractionRoute } from "../ai/client";
import type { AppConfig } from "../config";
import { canonicalizeDomain, canonicalizeOpportunityUrl, isSharedJobBoard } from "../domain/entity-resolution";
import { quarantineOpportunity } from "../security/quarantine";
import { atsTool, employerOwnsHost, sharedPostingId } from "./ats";
import { boardSchema, candidateSchema, candidatesSchema, postingUrlSchema, runTool, type ToolContract } from "./contract";
import { fetchPage } from "./fetch-page";
import { discoverSharedPosting, sharedPostingSource } from "./shared-posting";
import { webSearchTool, type SearchOptions } from "./web-search";

export type DiscoveryBoard = z.infer<typeof boardSchema>;
export type DiscoveryCandidate = z.infer<typeof candidateSchema>;
export type SourceContext = {
  workspaceId: string;
  runId: string;
  config: AppConfig;
  renderPage?: (url: string, allowedDomains: string[]) => Promise<string>;
  boards?: readonly DiscoveryBoard[];
  keywords?: readonly string[];
  search?: SearchOptions;
  maxAgeMs?: number;
};

export function searchDiscoveryUrls(query: string, context: SourceContext) {
  return runTool(webSearchTool, { ...context.search, query }, context);
}

export function discoverBoard(board: DiscoveryBoard, context: SourceContext) {
  return runTool(atsTool, board, context);
}

function employerFor(url: URL, boards: readonly DiscoveryBoard[]) {
  const domain = canonicalizeDomain(url.href);
  if (isSharedJobBoard(domain)) {
    const matches = boards.filter((board) => sharedPostingId(url, board) !== undefined);
    if (!matches.length) return { kind: "shared-unknown" as const };
    if (new Set(matches.map((board) => board.domain)).size !== 1) return { kind: "shared-conflict" as const };
    return { kind: "employer" as const, domain: matches[0]!.domain, board: matches[0] };
  }
  const board = boards.filter((item) => employerOwnsHost(domain, item.domain)).sort((a, b) => b.domain.length - a.domain.length)[0];
  return { kind: "employer" as const, domain: board?.domain ?? domain, board };
}

type EmployerMatch = ReturnType<typeof employerFor>;
type Employer = Extract<EmployerMatch, { kind: "employer" }>;

const openingPath = /\/(?:jobs?|careers?|positions?|openings?|roles?|vacanc(?:y|ies))(?:\/|$)/i;
const openingLabel = /\b(?:job|career|position|opening|role|vacanc(?:y|ies)|apply)\b/i;

/**
 * A directory page can legitimately link to dozens of destinations. Rank only same-employer or
 * recognized ATS opening links, then bound how many are fetched.
 */
function rankOpeningLinks(links: readonly { url: string; label?: string }[], page: URL, keywords: readonly string[] = []) {
  const pageDomain = canonicalizeDomain(page.href);
  const ranked: { url: URL; score: number }[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    let url: URL;
    try {
      url = new URL(link.url);
    } catch {
      continue;
    }
    if (url.hash || url.href === page.href || !/^https?:$/.test(url.protocol) || url.username || url.password) continue;
    const domain = canonicalizeDomain(url.href);
    const sharedAts = sharedPostingSource(url);
    const sameEmployer = employerOwnsHost(domain, pageDomain) || employerOwnsHost(pageDomain, domain);
    if (!sharedAts && !sameEmployer) continue;
    const path = url.pathname.toLowerCase();
    const jobPath = openingPath.test(path) || /\/(?:\d{3,}|[0-9a-f]{8,})(?:\/|$)/i.test(path);
    const jobLabel = openingLabel.test(link.label ?? "");
    if (!sharedAts && !jobPath && !jobLabel) continue;
    const key = canonicalizeOpportunityUrl(url.href);
    if (seen.has(key)) continue;
    seen.add(key);
    const description = (path + " " + (link.label ?? "")).toLowerCase().replace(/[-_]+/g, " ");
    const relevant = keywords.some((term) => term.length >= 2 && description.includes(term.toLowerCase()));
    ranked.push({ url, score: (relevant ? 5 : 0) + (sharedAts ? 6 : 4) + (jobPath ? 2 : 0) + (jobLabel ? 1 : 0) });
  }
  return ranked.sort((left, right) => right.score - left.score || left.url.href.localeCompare(right.url.href));
}

const MAX_DIRECTORY_LINKS = 3;
const MAX_JSON_LD_OPENINGS = 3;

const pageTool: ToolContract<string, z.infer<typeof candidatesSchema>, SourceContext> = {
  name: "discover_page", input: postingUrlSchema, output: candidatesSchema,
  async run(url, context) {
    const requested = new URL(url);
    if (requested.hash) {
      // The HTTP snapshot describes the base document. It cannot attest the requested client-side route.
      return { candidates: [], notice: "This posting uses a fragment route. Use its ATS board to verify the individual opening." };
    }
    const boards = (context.boards ?? []).flatMap((item) => {
      const parsed = boardSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
    const conflict = "This shared posting is claimed by conflicting employer boards.";
    const evidenceOf = (page: Awaited<ReturnType<typeof fetchPage>>) => ({
      sourceUrl: page.sourceUrl, retrievedAt: page.retrievedAt, contentHash: page.contentHash, snapshotPath: page.snapshotPath
    });

    function jsonLdCandidates(page: Awaited<ReturnType<typeof fetchPage>>, finalUrl: URL, after: Employer): DiscoveryCandidate[] {
      const candidates: DiscoveryCandidate[] = [];
      const seen = new Set<string>();
      for (const posting of page.postings) {
        const postingUrl = posting.url ? new URL(posting.url) : finalUrl;
        const match = posting.url ? employerFor(postingUrl, boards) : after;
        // A shared posting without a configured employer domain cannot name a company safely.
        if (match.kind !== "employer" || match.domain !== after.domain) continue;
        if (!posting.url && page.postings.length > 1) continue;
        if (after.board && isSharedJobBoard(canonicalizeDomain(finalUrl.href)) &&
          sharedPostingId(postingUrl, after.board) !== sharedPostingId(finalUrl, after.board)) continue;
        const url = canonicalizeOpportunityUrl(posting.url ?? finalUrl.href);
        if (seen.has(url)) continue;
        seen.add(url);
        const board = match.board;
        const company = board?.company ?? posting.company;
        const externalId = board && board.provider !== "greenhouse" ? sharedPostingId(new URL(url), board) : undefined;
        candidates.push({
          title: posting.title,
          ...(company ? { company } : {}),
          domain: match.domain,
          url,
          ...(externalId ? { externalId } : {}),
          ...(posting.location ? { location: posting.location } : {}),
          ...(posting.postedAt ? { postedAt: posting.postedAt } : {}),
          contentHash: page.contentHash,
          source: "web_page",
          summary: posting.summary,
          evidence: evidenceOf(page)
        });
        if (candidates.length >= MAX_JSON_LD_OPENINGS) break;
      }
      return candidates;
    }

    function textCandidate(
      fields: NonNullable<Awaited<ReturnType<typeof quarantineOpportunity>>>,
      page: Awaited<ReturnType<typeof fetchPage>>,
      finalUrl: URL,
      after: Employer
    ): DiscoveryCandidate {
      const board = after.board;
      // Greenhouse's public posting ID can differ from the requisition's internal_job_id.
      const externalId = board && board.provider !== "greenhouse" ? sharedPostingId(finalUrl, board) : undefined;
      return {
        ...fields, domain: after.domain, ...(board?.company ? { company: board.company } : {}),
        url: canonicalizeOpportunityUrl(finalUrl.href), source: "web_page",
        ...(externalId ? { externalId } : {}), evidence: evidenceOf(page), contentHash: page.contentHash
      };
    }

    async function extract(input: string, follow: boolean): Promise<{ candidates: DiscoveryCandidate[]; notice?: string }> {
      const before = employerFor(new URL(input), boards);
      if (before.kind === "shared-conflict") return { candidates: [], notice: conflict };
      if (before.kind === "shared-unknown") return discoverSharedPosting(input, context);

      const page = await fetchPage(input, {
        snapshotDir: context.config.DATA_SNAPSHOT_DIR, keywords: context.keywords, renderPage: context.renderPage, maxAgeMs: context.maxAgeMs
      });
      const finalUrl = new URL(page.sourceUrl);
      const after = employerFor(finalUrl, boards);
      if (after.kind === "shared-conflict") return { candidates: [], notice: conflict };
      if (after.kind === "shared-unknown") return discoverSharedPosting(page.sourceUrl, context);
      if (!employerOwnsHost(after.domain, before.domain) && !employerOwnsHost(before.domain, after.domain)) {
        return { candidates: [], notice: "The source redirected to a different employer domain." };
      }

      const extraction = fastExtractionRoute(context);
      const grounded = jsonLdCandidates(page, finalUrl, after);
      if (grounded.length) return { candidates: grounded };
      if (page.hasPostingMetadata) {
        return { candidates: [], notice: "No current opening with a verified posting URL was found in the page metadata." };
      }

      const fields = await quarantineOpportunity({ kind: "page", text: page.text }, extraction.select, context.keywords);
      if (fields) return { candidates: [textCandidate(fields, page, finalUrl, after)], notice: extraction.notice };

      const notices = [extraction.notice, "The source did not identify a single validated opening."].filter(Boolean) as string[];
      if (!follow) return { candidates: [], notice: notices.join(" ") };

      const ranked = rankOpeningLinks(page.links, finalUrl, context.keywords).slice(0, MAX_DIRECTORY_LINKS);
      if (!ranked.length) return { candidates: [], notice: notices.join(" ") };
      const candidates: DiscoveryCandidate[] = [];
      const seen = new Set<string>();
      for (const link of ranked) {
        try {
          const child = await extract(link.url.href, false);
          for (const candidate of child.candidates) {
            const key = canonicalizeOpportunityUrl(candidate.url);
            if (seen.has(key)) continue;
            seen.add(key);
            candidates.push(candidate);
          }
        } catch {
          // One unreadable directory link must not hide the other ranked openings.
        }
      }
      if (candidates.length) return { candidates, notice: extraction.notice };
      notices.push(`No validated opening was found in the first ${ranked.length} opening link(s).`);
      return { candidates: [], notice: notices.join(" ") };
    }

    return extract(url, true);
  }
};

export function discoverPage(url: string, context: SourceContext) {
  return runTool(pageTool, url, context);
}
