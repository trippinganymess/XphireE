import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createDb } from "@opportunity-os/db";
import {
  auditLogs, companies, contactPoints, evidence, opportunities, people, peopleSearchResults, peopleSearchRuns
} from "@opportunity-os/db/schema";
import { and, eq } from "drizzle-orm";
import { loadConfig } from "../config";
import {
  computePersonDedupeKey, extractCanonicalSocialHandle, normalizeName
} from "../domain/entity-resolution";
import { lockOpportunityWorkspace, type ReconciliationTx } from "../domain/opportunity-reconciliation";
import { loadWorkspaceConfig } from "../providers/provider-config";
import { searchEngines } from "../providers/search-engines";
import { quarantinePeople, type ExtractedPerson } from "../security/quarantine";
import { runTool } from "../tools/contract";
import type { SourceContext } from "../tools/discovery-sources";
import { fetchPage } from "../tools/fetch-page";
import { webSearchTool } from "../tools/web-search";
import { activePeopleSearch } from "./people-search";
import {
  peopleSearchCriteriaSchema, peopleSearchQueries, peopleSearchSourcesSchema, plannedPeopleSources,
  type PeopleSearchCriteria
} from "./people-search-plan";

export { beginPeopleSearch, claimPeopleSearchDeliveries, completePeopleSearch, deliverPeopleSearch, failPeopleSearch } from "./people-search";

type Run = typeof peopleSearchRuns.$inferSelect;
type Provenance = { sourceUrl: string; retrievedAt: string; contentHash: string; snapshotPath: string };
type ScannedPerson = { person: ExtractedPerson; provenance: Provenance };
const digest = (values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const DAY_MS = 86_400_000;

function mergedNotices(notices: string[], additions: (string | undefined)[]) {
  return [...new Set([...notices, ...additions.filter((notice): notice is string => Boolean(notice))])];
}

async function searchPeopleUrls(query: string, run: Run, criteria: PeopleSearchCriteria) {
  const context: SourceContext = {
    workspaceId: run.workspaceId,
    runId: run.id,
    config: await loadWorkspaceConfig(run.workspaceId),
    search: { engine: criteria.searchEngine, domains: [criteria.companyDomain], limit: 5 }
  };
  return runTool(webSearchTool, { ...context.search, query }, context);
}

export async function planPeopleSources(runId: string): Promise<number> {
  const run = await activePeopleSearch(runId);
  if (!run) return 0;
  const existing = peopleSearchSourcesSchema.parse(run.sourcesJson);
  if (run.planReady) return existing.length;
  const criteria = peopleSearchCriteriaSchema.parse(run.criteriaJson);
  const notices: string[] = [];
  const discovered: string[] = [];
  for (const query of peopleSearchQueries(criteria)) {
    try {
      const search = await searchPeopleUrls(query, run, criteria);
      if (search.notice) notices.push(search.notice);
      discovered.push(...search.urls);
    } catch {
      notices.push(`${searchEngines[criteria.searchEngine].name} web search could not complete for people discovery.`);
    }
  }
  const sources = plannedPeopleSources(criteria, discovered);
  if (!sources.length) {
    notices.push("No public team or leadership sources were available. Try another search engine or add the company website.");
  }
  const [planned] = await createDb().update(peopleSearchRuns).set({
    planReady: true,
    sourcesJson: sources,
    notices: mergedNotices(run.notices, notices),
    step: "People sources planned"
  }).where(and(
    eq(peopleSearchRuns.id, run.id),
    eq(peopleSearchRuns.status, "running"),
    eq(peopleSearchRuns.planReady, false)
  )).returning({ id: peopleSearchRuns.id });
  if (planned) return sources.length;
  const current = await activePeopleSearch(runId);
  return current ? peopleSearchSourcesSchema.parse(current.sourcesJson).length : 0;
}

function socialsObject(person: ExtractedPerson) {
  return Object.fromEntries(person.socials.map((social) => [social.type, `https://${social.value}`]));
}

function identityHandle(person: ExtractedPerson) {
  for (const type of ["linkedin", "github", "x"] as const) {
    const social = person.socials.find((item) => item.type === type);
    if (!social) continue;
    try {
      return extractCanonicalSocialHandle(`https://${social.value}`);
    } catch {
      // The extraction schema already constrains handles; ignore unlikely malformed rows.
    }
  }
}

function mergeSocials(previous: unknown, next: Record<string, string>) {
  const saved = previous !== null && typeof previous === "object" && !Array.isArray(previous)
    ? previous as Record<string, unknown> : {};
  return { ...saved, ...next };
}

async function upsertPerson(
  db: ReconciliationTx,
  workspaceId: string,
  companyId: string,
  person: ExtractedPerson
): Promise<{ id: string; title: string | null; location: string | null }> {
  const [company] = await db.select({ domain: companies.canonicalDomain }).from(companies)
    .where(and(eq(companies.workspaceId, workspaceId), eq(companies.id, companyId))).limit(1);
  if (!company) throw new Error("The people search company could not be resolved.");
  const handle = identityHandle(person);
  const identityKey = handle
    ? computePersonDedupeKey({ socialHandle: handle })
    : computePersonDedupeKey({ normalizedName: person.fullName, canonicalDomain: company.domain });
  const [existing] = await db.select().from(people).where(and(
    eq(people.workspaceId, workspaceId),
    eq(people.dedupeKey, identityKey)
  )).limit(1);
  const socials = socialsObject(person);
  const title = person.title ?? null;
  const location = person.location ?? null;
  if (existing) {
    const moved = Boolean(existing.companyId && existing.companyId !== companyId);
    const [updated] = await db.update(people).set({
      fullName: existing.fullName || person.fullName,
      normalizedName: existing.normalizedName || normalizeName(person.fullName),
      title: moved ? title ?? existing.title : existing.title ?? title,
      location: moved ? location ?? existing.location : existing.location ?? location,
      companyId,
      socialsJson: mergeSocials(existing.socialsJson, socials),
      aliases: existing.fullName === person.fullName ? existing.aliases :
        [...new Set([...existing.aliases, person.fullName])].filter((alias) => alias !== existing.fullName)
    }).where(and(eq(people.workspaceId, workspaceId), eq(people.id, existing.id))).returning({
      id: people.id, title: people.title, location: people.location
    });
    if (!updated) throw new Error("The discovered person could not be updated.");
    return updated;
  }
  const [created] = await db.insert(people).values({
    workspaceId,
    dedupeKey: identityKey,
    companyId,
    fullName: person.fullName,
    normalizedName: normalizeName(person.fullName),
    title,
    location,
    socialsJson: socials
  }).onConflictDoNothing({ target: [people.workspaceId, people.dedupeKey] }).returning({
    id: people.id, title: people.title, location: people.location
  });
  if (created) return created;
  const [raced] = await db.select({ id: people.id, title: people.title, location: people.location }).from(people)
    .where(and(eq(people.workspaceId, workspaceId), eq(people.dedupeKey, identityKey))).limit(1);
  if (!raced) throw new Error("The discovered person could not be saved.");
  return raced;
}

async function savePersonEvidence(
  db: ReconciliationTx,
  run: Run,
  personId: string,
  person: ExtractedPerson,
  provenance: Provenance,
  companyName: string
) {
  const retrievedAt = new Date(provenance.retrievedAt);
  const observationKey = digest(["people.search", personId, provenance.sourceUrl, provenance.contentHash]);
  const title = person.title ?? "a public professional profile";
  const claim = `${person.fullName} is listed as ${title} at ${companyName} on a public company source.`;
  const [saved] = await db.insert(evidence).values({
    workspaceId: run.workspaceId,
    entityType: "person",
    entityId: personId,
    observationKey,
    sourceUrl: provenance.sourceUrl,
    title: "Public professional profile",
    snippet: claim,
    claimSummary: claim,
    contentHash: provenance.contentHash,
    snapshotPath: provenance.snapshotPath,
    retrievedAt,
    expiresAt: new Date(retrievedAt.getTime() + 30 * DAY_MS)
  }).onConflictDoUpdate({
    target: [evidence.workspaceId, evidence.observationKey],
    set: {
      sourceUrl: provenance.sourceUrl,
      title: "Public professional profile",
      snippet: claim,
      claimSummary: claim,
      contentHash: provenance.contentHash,
      snapshotPath: provenance.snapshotPath,
      retrievedAt,
      expiresAt: new Date(retrievedAt.getTime() + 30 * DAY_MS)
    }
  }).returning({ id: evidence.id });
  if (!saved) throw new Error("The people search evidence could not be saved.");
  return saved.id;
}

async function saveContactPoints(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string,
  evidenceId: string,
  person: ExtractedPerson
) {
  for (const social of person.socials) {
    await db.insert(contactPoints).values({
      workspaceId,
      personId,
      type: social.type,
      valueNormalized: social.value,
      sourceEvidenceId: evidenceId,
      confidence: 0.7,
      verificationStatus: "unknown",
      isUsable: false
    }).onConflictDoNothing({
      target: [contactPoints.workspaceId, contactPoints.personId, contactPoints.valueNormalized]
    });
  }
}

async function saveResult(
  db: ReconciliationTx,
  run: Run,
  personId: string,
  person: ExtractedPerson,
  evidenceId: string,
  sourceUrl: string
) {
  const [existing] = await db.select({ relevance: peopleSearchResults.relevance })
    .from(peopleSearchResults).where(and(
      eq(peopleSearchResults.workspaceId, run.workspaceId),
      eq(peopleSearchResults.runId, run.id),
      eq(peopleSearchResults.personId, personId)
    )).limit(1);
  // Sources are scanned by priority. Keep the first, best public page when a person
  // appears on several team pages with the same role relevance.
  if (existing && existing.relevance >= person.relevance) return;
  await db.insert(peopleSearchResults).values({
    workspaceId: run.workspaceId,
    runId: run.id,
    personId,
    evidenceId,
    fullName: person.fullName,
    title: person.title,
    location: person.location,
    sourceUrl,
    confidence: person.confidence,
    relevance: person.relevance
  }).onConflictDoUpdate({
    target: [peopleSearchResults.runId, peopleSearchResults.personId],
    set: {
      evidenceId,
      fullName: person.fullName,
      title: person.title,
      location: person.location,
      sourceUrl,
      confidence: person.confidence,
      relevance: person.relevance
    }
  });
}

async function persistPeopleSource(
  run: Run,
  index: number,
  found: ScannedPerson[],
  notice?: string
) {
  const criteria = peopleSearchCriteriaSchema.parse(run.criteriaJson);
  await createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, run.workspaceId);
    const [current] = await db.select().from(peopleSearchRuns).where(eq(peopleSearchRuns.id, run.id)).for("update");
    if (!current || current.status !== "running" || current.scannedSources.includes(index)) return;
    const [opportunity] = await db.select({ companyId: opportunities.companyId }).from(opportunities).where(and(
      eq(opportunities.workspaceId, run.workspaceId),
      eq(opportunities.id, run.opportunityId)
    )).limit(1);
    if (!opportunity) throw new Error("The people search opportunity could not be resolved.");
    let savedCount = 0;
    for (const { person, provenance } of found) {
      const saved = await upsertPerson(db, run.workspaceId, opportunity.companyId, person);
      const evidenceId = await savePersonEvidence(db, run, saved.id, person, provenance, criteria.companyName);
      await saveContactPoints(db, run.workspaceId, saved.id, evidenceId, person);
      await saveResult(db, run, saved.id, person, evidenceId, provenance.sourceUrl);
      savedCount++;
    }
    await db.update(peopleSearchRuns).set({
      scannedSources: [...current.scannedSources, index],
      step: "People source processed",
      notices: mergedNotices(current.notices, [notice])
    }).where(eq(peopleSearchRuns.id, run.id));
    await db.insert(auditLogs).values({
      workspaceId: run.workspaceId,
      actorType: "worker",
      actorUserId: run.userId,
      action: "people_search.source_processed",
      entityType: "people_search_run",
      entityId: run.id,
      metadataJson: { index, people: savedCount, source: "public_page" }
    });
  });
}

export async function scanPeopleSource(
  runId: string,
  index: number,
  renderPage?: SourceContext["renderPage"]
) {
  const run = await activePeopleSearch(runId);
  if (!run || run.scannedSources.includes(index)) return;
  const source = peopleSearchSourcesSchema.parse(run.sourcesJson)[index];
  if (!run.planReady || !source) throw new Error("Unknown people search source.");
  const criteria = peopleSearchCriteriaSchema.parse(run.criteriaJson);
  const host = new URL(source.url).hostname;
  await createDb().update(peopleSearchRuns).set({ step: `Checking ${host}` })
    .where(and(eq(peopleSearchRuns.id, runId), eq(peopleSearchRuns.status, "running")));
  let found: ScannedPerson[] = [];
  let notice: string | undefined;
  try {
    const page = await fetchPage(source.url, {
      snapshotDir: loadConfig().DATA_SNAPSHOT_DIR,
      renderPage
    });
    let html: string | undefined;
    try {
      const raw = await readFile(page.snapshotPath);
      const head = raw.subarray(0, 512).toString("utf8").trimStart();
      if (!head.startsWith("%PDF-") && !head.includes("\0") && head.includes("<")) html = raw.toString("utf8");
    } catch {
      // Text and PDF snapshots can still be parsed from the extracted text.
    }
    found = quarantinePeople({ text: page.text, html }, {
      companyName: criteria.companyName,
      opportunityTitle: criteria.opportunityTitle,
      focus: criteria.focus,
      sourceUrl: page.sourceUrl
    }).map((person) => ({
      person,
      provenance: {
        sourceUrl: page.sourceUrl,
        retrievedAt: page.retrievedAt,
        contentHash: page.contentHash,
        snapshotPath: page.snapshotPath
      }
    }));
    if (!found.length) notice = `No relevant people were found on the public page at ${host}.`;
  } catch {
    notice = `The public page at ${host} could not be processed.`;
  }
  await persistPeopleSource(run, index, found, notice);
}
