import { createHash } from "node:crypto";
import { createDb } from "@opportunity-os/db";
import { auditLogs, companies, discoveryResults, discoveryRuns, evidence } from "@opportunity-os/db/schema";
import { and, eq } from "drizzle-orm";
import { canonicalizeDomain } from "../domain/entity-resolution";
import { InvalidOpportunityImport, lockOpportunityWorkspace, reconcileOpportunity, type ReconciliationTx } from "../domain/opportunity-reconciliation";
import { searchEngines } from "../providers/search-engines";
import { loadWorkspaceConfig } from "../providers/provider-config";
import { SourceThrottledError } from "../security/ssrf";
import { IsolatedBrowserUnavailableError } from "../tools/browser-renderer";
import { candidateSchema } from "../tools/contract";
import { discoverBoard, discoverPage, searchDiscoveryUrls, type DiscoveryCandidate, type SourceContext } from "../tools/discovery-sources";
import { discoverHackerNews } from "../tools/hacker-news";
import { activeDiscovery } from "./discovery";
import { discoverySearchBatch, criteriaSchema, discoveryKeywords, discoverySourceForUrl, matchesDiscoveryGoal, publicPostingUrl, sourcesSchema,
  type DiscoveryCriteria, type DiscoverySource } from "./discovery-plan";

export { beginDiscovery, claimDiscoveryDeliveries, completeDiscovery, deliverDiscovery, failDiscovery } from "./discovery";

type Run = typeof discoveryRuns.$inferSelect;
async function context(run: Run, criteria: DiscoveryCriteria, renderPage?: SourceContext["renderPage"]): Promise<SourceContext> {
  return { workspaceId: run.workspaceId, runId: run.id, config: await loadWorkspaceConfig(run.workspaceId),
    boards: criteria.boards, keywords: discoveryKeywords(criteria), renderPage };
}
function mergedNotices(notices: string[], additions: (string | undefined)[]) {
  return [...new Set([...notices, ...additions.filter((notice): notice is string => !!notice)])];
}

export async function planDiscoverySources(runId: string): Promise<number> {
  const run = await activeDiscovery(runId);
  if (!run) return 0;
  const sources = sourcesSchema.parse(run.sourcesJson);
  if (run.planReady) return sources.length;
  const criteria = criteriaSchema.parse(run.criteriaJson);
  const notices: string[] = [];
  if (criteria.searchWeb) {
    const sourceContext = await context(run, criteria);
    const engine = criteria.searchEngine ?? "duckduckgo";
    sourceContext.search = { engine };
    if (criteria.profile?.postedWithinDays != null) {
      const start = new Date((criteria.jobGoal ? Date.now() : run.createdAt.getTime()) - criteria.profile.postedWithinDays * 86_400_000);
      sourceContext.search.dateRange = { start: start.toISOString().slice(0, 10) };
    }
    const { base, limit, queries } = discoverySearchBatch(criteria);
    const seen = new Set(criteria.recentUrls ?? []);
    const urls = new Set<string>();
    for (const query of queries) {
      if (urls.size >= limit || !await activeDiscovery(runId)) break;
      sourceContext.search.limit = Math.min(10, limit - urls.size);
      try {
        let search = await searchDiscoveryUrls(query, sourceContext);
        // Preserve the original keyless retry for Mid when a quoted phrase is too restrictive.
        if ((criteria.effort ?? "mid") === "mid" && !search.urls.length && (!search.notice || search.evidence)
            && base !== query && (engine === "duckduckgo" || engine === "searxng")) {
          search = await searchDiscoveryUrls(base, sourceContext);
        }
        if (search.notice) notices.push(search.notice);
        if (!search.urls.length && search.notice && !search.evidence) break;
        for (const hit of search.urls) {
          const url = publicPostingUrl(hit);
          if (url && !seen.has(url)) urls.add(url);
          if (urls.size === limit) break;
        }
      } catch {
        notices.push(`${searchEngines[engine].name} web search could not complete. Available sources will still be checked.`);
        break;
      }
    }
    for (const url of urls) sources.push(discoverySourceForUrl(url));
  }
  if (!sources.length && !criteria.jobGoal) notices.push("No sources were available. Add a public board or a source URL, or configure web search.");
  const [planned] = await createDb().update(discoveryRuns).set({ planReady: true, sourcesJson: sources,
    notices: mergedNotices(run.notices, notices), step: "Sources planned" })
    .where(and(eq(discoveryRuns.id, run.id), eq(discoveryRuns.status, "running"), eq(discoveryRuns.planReady, false)))
    .returning({ id: discoveryRuns.id });
  if (planned) return sources.length;
  const current = await activeDiscovery(runId);
  return current ? sourcesSchema.parse(current.sourcesJson).length : 0;
}

const digest = (values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");

async function saveObservation(db: ReconciliationTx, run: Run, candidate: DiscoveryCandidate, canonicalUrl: string, sourceUrl: string) {
  const { workspaceId } = run;
  const proof = candidate.evidence;
  const retrievedAt = new Date(proof.retrievedAt);
  const domain = canonicalizeDomain(candidate.domain);
  const observation = { retrievedAt, updatedAt: candidate.updatedAt ? new Date(candidate.updatedAt) : undefined,
    contentHash: candidate.contentHash ?? digest([candidate.title, candidate.location, candidate.summary, candidate.postedAt, canonicalUrl]) };
  const resolved = await reconcileOpportunity(db, workspaceId, {
    domain: candidate.externalId || domain !== canonicalizeDomain(canonicalUrl) ? domain : undefined,
    canonical_domain: domain, canonical_url: canonicalUrl, external_id: candidate.externalId, company: candidate.company,
    title: candidate.title, location: candidate.location, source: candidate.source,
    posted_at: candidate.postedAt ? new Date(candidate.postedAt) : undefined
  }, observation);
  const observationKey = digest([resolved.id, sourceUrl, proof.contentHash, retrievedAt.toISOString()]);
  const [added] = await db.insert(evidence).values({ workspaceId, entityType: "opportunity", entityId: resolved.id,
    observationKey, sourceUrl: proof.sourceUrl, title: candidate.title, snippet: candidate.summary, claimSummary: candidate.summary,
    retrievedAt, expiresAt: new Date(retrievedAt.getTime() + 30 * 86_400_000), contentHash: proof.contentHash, snapshotPath: proof.snapshotPath })
    .onConflictDoNothing({ target: [evidence.workspaceId, evidence.observationKey] }).returning({ id: evidence.id });
  const saved = added ?? await db.query.evidence.findFirst({ columns: { id: true },
    where: and(eq(evidence.workspaceId, workspaceId), eq(evidence.observationKey, observationKey)) });
  if (!saved) throw new Error("The source evidence could not be resolved");
  const [inserted] = await db.insert(discoveryResults).values({ workspaceId, runId: run.id, opportunityId: resolved.id, evidenceId: saved.id,
    title: candidate.title, companyName: resolved.companyName, canonicalUrl, source: candidate.source })
    .onConflictDoNothing({ target: [discoveryResults.runId, discoveryResults.opportunityId] }).returning({ id: discoveryResults.id });
  await db.insert(auditLogs).values({ workspaceId, actorType: "worker", actorUserId: run.userId,
    action: "discovery." + resolved.change, entityType: "opportunity", entityId: resolved.id,
    metadataJson: { runId: run.id, evidenceId: saved.id, source: candidate.source } });
  return Boolean(inserted);
}

async function persistSource(run: Run, index: number, source: DiscoverySource, candidates: DiscoveryCandidate[], notice?: string) {
  const criteria = criteriaSchema.parse(run.criteriaJson);
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, run.workspaceId);
    const [current] = await db.select().from(discoveryRuns).where(eq(discoveryRuns.id, run.id)).for("update");
    if (!current || current.status !== "running" || current.scannedSources.includes(index)) return;

    if (criteria.round !== criteriaSchema.parse(current.criteriaJson).round) return true;
    const goal = criteria.jobGoal;
    const existing = goal ? await db.$count(discoveryResults, eq(discoveryResults.runId, run.id)) : 0;
    let invalid = 0;
    let conflicts = 0;
    let matches = 0;
    for (const input of candidates) {
      if (goal && existing + matches >= goal) break;
      const parsed = candidateSchema.safeParse(input);
      const candidate = parsed.data;
      const url = candidate && publicPostingUrl(input.url);
      const evidenceUrl = candidate && publicPostingUrl(input.evidence.sourceUrl);
      if (!candidate || !url || !evidenceUrl) { invalid++; continue; }
      if (!matchesDiscoveryGoal(candidate, criteria, goal ? new Date() : run.createdAt)) continue;
      try {
        if (await saveObservation(db, run, candidate, url, evidenceUrl)) matches++;
      } catch (error) {
        // Identity conflicts are detected before entity mutation. Database errors must retry the entire step.
        if (!(error instanceof InvalidOpportunityImport)) throw error;
        conflicts++;
      }
    }
    if (source.kind === "board" && candidates.length > invalid && !conflicts) {
      const { board } = source;
      const boardFields = { atsProvider: board.provider, atsBoardToken: board.token };
      await db.insert(companies).values({ workspaceId: run.workspaceId, canonicalDomain: board.domain,
        name: board.company ?? board.domain, ...boardFields }).onConflictDoUpdate({
        target: [companies.workspaceId, companies.canonicalDomain], set: boardFields
      });
    }
    const notices = mergedNotices(current.notices, [notice,
      invalid ? invalid + " posting(s) lacked validated public fields or evidence." : undefined,
      conflicts ? conflicts + " posting(s) conflicted with an existing posting identity and were skipped." : undefined]);
    const reached = goal !== undefined && existing + matches >= goal;
    await db.update(discoveryRuns).set({ scannedSources: [...current.scannedSources, index],
      step: reached ? "Job goal reached" : "Source processed", status: reached ? "completed" : "running", notices })
      .where(eq(discoveryRuns.id, run.id));
    if (reached) await db.insert(auditLogs).values({ workspaceId: run.workspaceId, actorType: "worker",
      actorUserId: run.userId, action: "discovery.completed", entityType: "discovery_run", entityId: run.id });
    await db.insert(auditLogs).values({ workspaceId: run.workspaceId, actorType: "worker", actorUserId: run.userId,
      action: "discovery.source_processed", entityType: "discovery_run", entityId: run.id,
      metadataJson: { index, source: source.kind === "board" ? source.board.provider : source.kind, matches, invalid, conflicts } });
    return reached;
  });
}

export async function scanDiscoverySource(runId: string, index: number, renderPage?: SourceContext["renderPage"]) {
  const run = await activeDiscovery(runId);
  if (!run) return true;
  if (run.scannedSources.includes(index)) return false;
  const source = sourcesSchema.parse(run.sourcesJson)[index];
  if (!run.planReady || !source) throw new Error("Unknown discovery source");
  const ctx = await context(run, criteriaSchema.parse(run.criteriaJson), renderPage);
  const label = source.kind === "hacker_news" ? "Hacker News hiring thread" :
    source.kind === "board" ? source.board.provider + " board for " + source.board.domain :
      "public page at " + new URL(source.url).hostname;
  await createDb().update(discoveryRuns).set({ step: "Checking " + label })
    .where(and(eq(discoveryRuns.id, runId), eq(discoveryRuns.status, "running")));
  let result;
  try {
    switch (source.kind) {
      case "board": result = await discoverBoard(source.board, ctx); break;
      case "hacker_news": result = await discoverHackerNews(source.id, ctx); break;
      case "page": result = await discoverPage(source.url, ctx); break;
    }
  } catch (error) {
    // Transport/model errors can contain provider responses, credentials, or source text.
    let notice = "The " + label + " could not be processed.";
    if (source.kind === "page" && error instanceof Error) {
      if (error instanceof IsolatedBrowserUnavailableError) notice = IsolatedBrowserUnavailableError.notice;
      else if (error instanceof SourceThrottledError) notice = "Waiting before retrying the rate-limited " + label + ".";
      else if (error.message === "Source path is disallowed by robots.txt.") notice = "Skipped the " + label + " under its robots.txt rules.";
      else if (error.message === "Source robots policy is unavailable or denies access.") notice = "Could not confirm permission to read the " + label + ".";
      else if (/^Source returned HTTP (404|410)\.$/.test(error.message)) notice = "The " + label + " is no longer available.";
      else if (/^Source returned HTTP (401|403|429)\.$/.test(error.message)) notice = "Access to the " + label + " was denied or rate limited.";
    }
    result = { candidates: [], notice };
  }
  return persistSource(run, index, source, result.candidates, result.notice);
}
