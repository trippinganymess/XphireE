import { createHash } from "node:crypto";
import { createDb } from "@opportunity-os/db";
import {
  auditLogs, companies, evidence, opportunities, people, peopleSearchResults, peopleSearchRuns
} from "@opportunity-os/db/schema";
import { and, asc, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import type { ReconciliationTx } from "../domain/opportunity-reconciliation";
import {
  peopleSearchCriteriaSchema, peopleSearchRequestSchema, peopleSearchSourcesSchema,
  type PeopleSearchRequest
} from "./people-search-plan";

export { peopleSearchRequestSchema } from "./people-search-plan";

const retryScheduled = "Worker delivery will retry";
const dispatching = "Sending the job to Inngest";
const deliveryNotice = "Inngest could not confirm delivery. Automatic retry is scheduled. For local runs, start Inngest with pnpm dev.";
const requestKeySchema = z.string().min(1).max(128).regex(/^[\x21-\x7e]+$/);

export class PeopleSearchError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "PeopleSearchError";
  }
}

type Run = typeof peopleSearchRuns.$inferSelect;
type Dispatch = (id: string, attempt: number) => Promise<unknown>;
type DeliveryClaim = { id: string; attempt: number };

export interface PeopleSearchResultView {
  personId: string;
  fullName: string;
  title: string | null;
  location: string | null;
  sourceUrl: string;
  confidence: number;
  relevance: number;
  socials: Array<{ type: "linkedin" | "github" | "x"; url: string }>;
}

export interface PeopleSearchRunView {
  id: string;
  status: Run["status"];
  step: string;
  sourcesScanned: number;
  notices: string[];
  results: PeopleSearchResultView[];
}

export interface PersonResearchPrefill {
  personId: string;
  fullName: string;
  title: string | null;
  sourceUrl: string;
}

function scope({ workspaceId, userId }: LocalActor) {
  return and(eq(peopleSearchRuns.workspaceId, workspaceId), eq(peopleSearchRuns.userId, userId));
}

function auditRun(db: ReconciliationTx, actor: LocalActor, runId: string, action: string, actorType: "user" | "worker") {
  return db.insert(auditLogs).values({
    workspaceId: actor.workspaceId, actorUserId: actor.userId, actorType,
    action, entityType: "people_search_run", entityId: runId
  });
}

function socialLinks(value: unknown): PeopleSearchResultView["socials"] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  const links: PeopleSearchResultView["socials"] = [];
  for (const type of ["linkedin", "github", "x"] as const) {
    const url = (value as Record<string, unknown>)[type];
    if (typeof url !== "string") continue;
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) continue;
      const allowed = type === "linkedin" ? /(?:^|\.)linkedin\.com$/i.test(parsed.hostname)
        : type === "github" ? /(?:^|\.)github\.com$/i.test(parsed.hostname)
          : /(?:^|\.)(?:x\.com|twitter\.com)$/i.test(parsed.hostname);
      if (allowed) links.push({ type, url: parsed.href });
    } catch {
      // Search records are validated before storage; this keeps old or hand-edited rows safe.
    }
  }
  return links;
}

async function findOpportunity(actor: LocalActor, opportunityId: string) {
  const [row] = await createDb().select({
    id: opportunities.id,
    title: opportunities.title,
    companyId: companies.id,
    companyName: companies.name,
    companyDomain: companies.canonicalDomain
  }).from(opportunities).innerJoin(companies, and(
    eq(companies.id, opportunities.companyId),
    eq(companies.workspaceId, actor.workspaceId)
  )).where(and(
    eq(opportunities.workspaceId, actor.workspaceId),
    eq(opportunities.id, opportunityId)
  )).limit(1);
  return row ?? null;
}

function parsedOpportunityId(value: string) {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function reserveRun(actor: LocalActor, opportunityId: string, input: PeopleSearchRequest, requestKey: string | null) {
  const id = parsedOpportunityId(opportunityId);
  if (!id) throw new PeopleSearchError("Opportunity not found.", 404);
  const opportunity = await findOpportunity(actor, id);
  if (!opportunity) throw new PeopleSearchError("Opportunity not found.", 404);
  const hash = createHash("sha256").update(JSON.stringify({ opportunityId: id, input })).digest("hex");

  return createDb().transaction(async (db) => {
    const findExisting = async () => {
      if (!requestKey) return;
      const row = await db.query.peopleSearchRuns.findFirst({ where: and(scope(actor), eq(peopleSearchRuns.requestKey, requestKey)) });
      if (row && row.requestHash !== hash) {
        throw new PeopleSearchError("That request key belongs to a different people search.", 409);
      }
      return row;
    };
    const existing = await findExisting();
    if (existing) return existing;
    const criteria = peopleSearchCriteriaSchema.parse({
      searchEngine: input.searchEngine ?? "exa",
      focus: input.focus,
      opportunityTitle: opportunity.title,
      companyName: opportunity.companyName,
      companyDomain: opportunity.companyDomain
    });
    const [row] = await db.insert(peopleSearchRuns).values({
      ...actor, opportunityId: id, requestHash: hash, requestKey,
      criteriaJson: criteria, sourcesJson: []
    }).onConflictDoNothing().returning();
    if (row) {
      await auditRun(db, actor, row.id, "people_search.requested", "user");
      return row;
    }
    const concurrent = await findExisting();
    if (!concurrent) throw new Error("The people search request could not be reserved.");
    return concurrent;
  });
}

export async function readPeopleSearchRun(actor: LocalActor, runId: string): Promise<PeopleSearchRunView | null> {
  if (!z.uuid().safeParse(runId).success) return null;
  const rows = await createDb().select({
    id: peopleSearchRuns.id,
    status: peopleSearchRuns.status,
    step: peopleSearchRuns.step,
    notices: peopleSearchRuns.notices,
    createdAt: peopleSearchRuns.createdAt,
    sourcesScanned: sql<number>`cardinality(${peopleSearchRuns.scannedSources})`,
    personId: peopleSearchResults.personId,
    fullName: peopleSearchResults.fullName,
    title: peopleSearchResults.title,
    location: peopleSearchResults.location,
    sourceUrl: peopleSearchResults.sourceUrl,
    confidence: peopleSearchResults.confidence,
    relevance: peopleSearchResults.relevance,
    socialsJson: people.socialsJson
  }).from(peopleSearchRuns)
    .leftJoin(peopleSearchResults, and(
      eq(peopleSearchResults.runId, peopleSearchRuns.id),
      eq(peopleSearchResults.workspaceId, peopleSearchRuns.workspaceId)
    ))
    .leftJoin(people, and(
      eq(people.id, peopleSearchResults.personId),
      eq(people.workspaceId, peopleSearchRuns.workspaceId)
    ))
    .where(and(scope(actor), eq(peopleSearchRuns.id, runId)))
    .orderBy(desc(peopleSearchResults.relevance), desc(peopleSearchResults.confidence), asc(peopleSearchResults.personId));
  const first = rows[0];
  if (!first) return null;
  const notices = [...first.notices];
  if (first.status === "queued" && !notices.length && Date.now() - first.createdAt.getTime() > 60_000) {
    notices.push("The job is still waiting for Inngest. Check that the people finder worker is registered and running.");
  }
  const results = rows.flatMap((row) => row.personId ? [{
    personId: row.personId,
    fullName: row.fullName!,
    title: row.title,
    location: row.location,
    sourceUrl: row.sourceUrl!,
    confidence: row.confidence!,
    relevance: row.relevance!,
    socials: socialLinks(row.socialsJson)
  }] : []);
  return {
    id: first.id,
    status: first.status,
    step: first.step,
    sourcesScanned: Number(first.sourcesScanned),
    notices,
    results
  };
}

export async function startPeopleSearch(
  actor: LocalActor,
  opportunityId: string,
  input: PeopleSearchRequest,
  dispatch: Dispatch,
  requestKey: string | null = null
) {
  if (requestKey !== null && !requestKeySchema.safeParse(requestKey).success) {
    throw new PeopleSearchError("Use a request key with 1–128 printable characters and no spaces.", 400);
  }
  const run = await reserveRun(actor, opportunityId, peopleSearchRequestSchema.parse(input), requestKey);
  if (run.status === "queued") {
    const [claim] = await claimPeopleSearchDeliveries({ id: run.id, retryUnconfirmed: true });
    if (claim) await deliverPeopleSearch(claim, dispatch);
  }
  const saved = await readPeopleSearchRun(actor, run.id);
  if (!saved) throw new Error("The people search run could not be read.");
  return saved;
}

export async function beginPeopleSearch(id: string) {
  await createDb().update(peopleSearchRuns).set({
    status: "running", step: "Planning people sources", notices: [],
    nextDeliveryAt: null, deliveredAt: new Date()
  }).where(and(eq(peopleSearchRuns.id, id), eq(peopleSearchRuns.status, "queued")));
}

export async function claimPeopleSearchDeliveries(request?: { id: string; retryUnconfirmed?: boolean }): Promise<DeliveryClaim[]> {
  return createDb().transaction(async (db) => {
    const due = lte(peopleSearchRuns.nextDeliveryAt, sql`now()`);
    const pending = await db.select({ id: peopleSearchRuns.id }).from(peopleSearchRuns).where(and(
      eq(peopleSearchRuns.status, "queued"), request ? eq(peopleSearchRuns.id, request.id) : undefined,
      request?.retryUnconfirmed ? or(due, eq(peopleSearchRuns.step, retryScheduled)) : due
    )).orderBy(asc(peopleSearchRuns.nextDeliveryAt), asc(peopleSearchRuns.id)).limit(25)
      .for("update", { skipLocked: true });
    if (!pending.length) return [];
    return db.update(peopleSearchRuns).set({
      step: dispatching,
      lastDeliveryAttemptAt: sql`now()`,
      deliveryAttempts: sql`${peopleSearchRuns.deliveryAttempts} + 1`,
      nextDeliveryAt: sql`now() + interval '2 minutes'`
    }).where(inArray(peopleSearchRuns.id, pending.map(({ id }) => id)))
      .returning({ id: peopleSearchRuns.id, attempt: peopleSearchRuns.deliveryAttempts });
  });
}

export async function deliverPeopleSearch(claim: DeliveryClaim, dispatch: Dispatch) {
  const activeClaim = and(
    eq(peopleSearchRuns.id, claim.id),
    eq(peopleSearchRuns.status, "queued"),
    eq(peopleSearchRuns.step, dispatching),
    eq(peopleSearchRuns.deliveryAttempts, claim.attempt)
  );
  const run = await createDb().query.peopleSearchRuns.findFirst({
    where: activeClaim, columns: { workspaceId: true, userId: true, deliveredAt: true }
  });
  if (!run) return;
  let confirmed = true;
  try {
    await dispatch(claim.id, claim.attempt);
  } catch {
    confirmed = false;
  }
  const minutes = Math.min(60, (confirmed ? 5 : 1) * 2 ** Math.min(6, claim.attempt - 1));
  const notice = run.deliveredAt
    ? "Inngest acknowledged an earlier delivery. The worker has yet to start and automatic redelivery is scheduled."
    : deliveryNotice;
  await createDb().transaction(async (db) => {
    const updated = await db.update(peopleSearchRuns).set({
      step: confirmed ? "Waiting for the people finder worker" : retryScheduled,
      notices: confirmed ? [] : [notice],
      deliveredAt: confirmed ? sql`now()` : undefined,
      nextDeliveryAt: sql`now() + ${minutes} * interval '1 minute'`
    }).where(activeClaim).returning({ id: peopleSearchRuns.id });
    if (updated.length && !confirmed) {
      await db.insert(auditLogs).values({
        workspaceId: run.workspaceId, actorUserId: run.userId, actorType: "worker",
        action: "people_search.delivery_unconfirmed", entityType: "people_search_run", entityId: claim.id
      });
    }
  });
}

async function endPeopleSearch(id: string, failed: boolean) {
  await createDb().transaction(async (db) => {
    const [row] = await db.select().from(peopleSearchRuns).where(eq(peopleSearchRuns.id, id)).for("update");
    if (!row || row.status === "completed" || row.status === "failed") return;
    if (!failed) {
      const sources = peopleSearchSourcesSchema.parse(row.sourcesJson);
      if (!row.planReady || row.scannedSources.length !== sources.length) {
        throw new Error("People search still has unprocessed sources.");
      }
    }
    const notices = failed
      ? [...row.notices, "The workflow exhausted its retries. Completed people results are available."]
      : row.notices;
    await db.update(peopleSearchRuns).set({
      status: failed ? "failed" : "completed",
      step: failed ? "People search failed" : "People search complete",
      notices,
      nextDeliveryAt: null
    }).where(eq(peopleSearchRuns.id, id));
    await db.insert(auditLogs).values({
      workspaceId: row.workspaceId, actorUserId: row.userId, actorType: "worker",
      action: `people_search.${failed ? "failed" : "completed"}`,
      entityType: "people_search_run", entityId: id
    });
  });
}

export const completePeopleSearch = (id: string) => endPeopleSearch(id, false);
export const failPeopleSearch = (id: string) => endPeopleSearch(id, true);

export async function activePeopleSearch(id: string): Promise<Run | undefined> {
  return createDb().query.peopleSearchRuns.findFirst({
    where: and(eq(peopleSearchRuns.id, id), eq(peopleSearchRuns.status, "running"))
  });
}

export async function readPersonResearchPrefill(
  actor: LocalActor,
  opportunityId: string,
  personId: string,
  runId?: string
): Promise<PersonResearchPrefill | null> {
  if (!z.uuid().safeParse(opportunityId).success || !z.uuid().safeParse(personId).success) return null;
  if (runId !== undefined && !z.uuid().safeParse(runId).success) return null;
  const opportunity = await findOpportunity(actor, opportunityId);
  if (!opportunity) return null;
  const [person] = await createDb().select({
    id: people.id, fullName: people.fullName, title: people.title, companyId: people.companyId
  }).from(people).where(and(eq(people.workspaceId, actor.workspaceId), eq(people.id, personId))).limit(1);
  if (!person || (person.companyId && person.companyId !== opportunity.companyId)) return null;

  const [searchSource] = await createDb().select({ sourceUrl: peopleSearchResults.sourceUrl })
    .from(peopleSearchResults).innerJoin(peopleSearchRuns, and(
      eq(peopleSearchRuns.id, peopleSearchResults.runId),
      eq(peopleSearchRuns.workspaceId, actor.workspaceId),
      eq(peopleSearchRuns.opportunityId, opportunityId),
      runId ? eq(peopleSearchRuns.id, runId) : undefined
    )).where(and(
      eq(peopleSearchResults.workspaceId, actor.workspaceId),
      eq(peopleSearchResults.personId, personId)
    )).orderBy(desc(peopleSearchResults.createdAt)).limit(1);
  if (searchSource?.sourceUrl) {
    return { personId: person.id, fullName: person.fullName, title: person.title, sourceUrl: searchSource.sourceUrl };
  }
  const [storedEvidence] = await createDb().select({ sourceUrl: evidence.sourceUrl })
    .from(evidence).where(and(
      eq(evidence.workspaceId, actor.workspaceId),
      eq(evidence.entityType, "person"),
      eq(evidence.entityId, personId)
    )).orderBy(desc(evidence.retrievedAt)).limit(1);
  if (!storedEvidence) return null;
  return { personId: person.id, fullName: person.fullName, title: person.title, sourceUrl: storedEvidence.sourceUrl };
}
