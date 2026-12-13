import { createHash } from "node:crypto";
import { createDb } from "@opportunity-os/db";
import { auditLogs, companies, discoveryResults, discoveryRuns, targetProfiles } from "@opportunity-os/db/schema";
import { and, asc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import type { ReconciliationTx } from "../domain/opportunity-reconciliation";
import { boardSchema, criteriaSchema, sourcesSchema, createDiscoveryPlan, discoveryRequestSchema, profileCriteria, type DiscoveryRequest } from "./discovery-plan";

export { discoveryRequestSchema } from "./discovery-plan";

export class DiscoveryRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const retryScheduled = "Worker delivery will retry";
const dispatching = "Sending the job to Inngest";
const deliveryNotice = "Inngest could not confirm delivery. Automatic retry is scheduled. For local runs, start Inngest with pnpm dev.";
const requestKeySchema = z.string().min(1).max(128).regex(/^[\x21-\x7e]+$/);
const scope = ({ workspaceId, userId }: LocalActor) =>
  and(eq(discoveryRuns.workspaceId, workspaceId), eq(discoveryRuns.userId, userId));

function auditRun(db: ReconciliationTx, actor: LocalActor, runId: string, action: string, actorType: "user" | "worker") {
  return db.insert(auditLogs).values({
    workspaceId: actor.workspaceId, actorUserId: actor.userId, actorType, action, entityType: "discovery_run", entityId: runId
  });
}

type Run = typeof discoveryRuns.$inferSelect;

async function reserveRun(actor: LocalActor, input: DiscoveryRequest, requestKey: string | null) {
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  return createDb().transaction(async (db) => {
    const findExisting = async () => {
      if (!requestKey) return;
      const row = await db.query.discoveryRuns.findFirst({ where: and(scope(actor), eq(discoveryRuns.requestKey, requestKey)) });
      if (row && row.requestHash !== hash) throw new DiscoveryRequestError("That request key belongs to a different discovery request.", 409);
      return row;
    };
    const existing = await findExisting();
    if (existing) return existing;
    const target = input.targetProfileId && await db.query.targetProfiles.findFirst({
      where: and(eq(targetProfiles.id, input.targetProfileId), eq(targetProfiles.workspaceId, actor.workspaceId),
        eq(targetProfiles.userId, actor.userId))
    });
    if (input.targetProfileId && !target) throw new DiscoveryRequestError("Target profile not found.", 404);
    const known = await db.select({ provider: companies.atsProvider, token: companies.atsBoardToken,
      domain: companies.canonicalDomain, company: companies.name }).from(companies)
      .where(and(eq(companies.workspaceId, actor.workspaceId), isNotNull(companies.atsBoardToken)))
      .orderBy(asc(companies.canonicalDomain));
    const { criteria, sources } = createDiscoveryPlan(input, target ? profileCriteria.parse(target) : null,
      known.flatMap((board) => { const parsed = boardSchema.safeParse(board); return parsed.success ? [parsed.data] : []; }));
    const [row] = await db.insert(discoveryRuns).values({ ...actor, requestHash: hash, requestKey,
      targetProfileId: input.targetProfileId, criteriaJson: criteria, sourcesJson: sources }).onConflictDoNothing().returning();
    if (row) {
      await auditRun(db, actor, row.id, "discovery.requested", "user");
      return row;
    }
    const concurrent = await findExisting();
    if (!concurrent) throw new Error("The discovery request could not be reserved");
    return concurrent;
  });
}

export async function readDiscoveryRun(actor: LocalActor, id: string) {
  // A single snapshot keeps the visible result list and progress counter consistent during a source commit.
  const rows = await createDb().select({
    id: discoveryRuns.id, status: discoveryRuns.status, step: discoveryRuns.step, notices: discoveryRuns.notices,
    effort: sql<string>`coalesce(${discoveryRuns.criteriaJson}->>'effort', 'mid')`,
    goal: sql<number | null>`(${discoveryRuns.criteriaJson}->>'jobGoal')::int`,
    round: sql<number>`coalesce((${discoveryRuns.criteriaJson}->>'round')::int, 1)`,
    stopped: sql<boolean>`coalesce((${discoveryRuns.criteriaJson}->>'stopped')::boolean, false)`,
    sourcesScanned: sql<number>`cardinality(${discoveryRuns.scannedSources}) + coalesce((${discoveryRuns.criteriaJson}->>'scanned')::int, 0)`, createdAt: discoveryRuns.createdAt,
    result: { id: discoveryResults.opportunityId, title: discoveryResults.title, companyName: discoveryResults.companyName,
      canonicalUrl: discoveryResults.canonicalUrl, source: discoveryResults.source }
  }).from(discoveryRuns).leftJoin(discoveryResults,
    and(eq(discoveryResults.runId, discoveryRuns.id), eq(discoveryResults.workspaceId, discoveryRuns.workspaceId)))
    .where(and(scope(actor), eq(discoveryRuns.id, id))).orderBy(asc(discoveryResults.createdAt), asc(discoveryResults.opportunityId));
  const first = rows[0];
  if (!first) return null;
  const notices = [...first.notices];
  if (first.status === "queued" && first.round === 1 && !notices.length && Date.now() - first.createdAt.getTime() > 60_000) {
    notices.push("The job is still waiting for Inngest. Check that the discovery worker is registered and running.");
  }
  return { id: first.id, status: first.status, step: first.step,
    effort: first.effort, goal: first.goal, round: first.round, stopped: first.stopped, sourcesScanned: first.sourcesScanned,
    notices, results: rows.flatMap(({ result }) => result ? [result] : []) };
}

export async function stopDiscoveryRun(actor: LocalActor, id: string) {
  await createDb().transaction(async (db) => {
    const [row] = await db.select().from(discoveryRuns).where(and(scope(actor), eq(discoveryRuns.id, id))).for("update");
    if (!row || row.status === "completed" || row.status === "failed") return;
    const criteria = criteriaSchema.parse(row.criteriaJson);
    if (!criteria.jobGoal) throw new DiscoveryRequestError("Only Persistent searches can be stopped.", 409);
    await db.update(discoveryRuns).set({ status: "completed", step: "Stopped", nextDeliveryAt: null,
      criteriaJson: { ...criteria, stopped: true } }).where(eq(discoveryRuns.id, id));
    await auditRun(db, actor, id, "discovery.stopped", "user");
  });
  return readDiscoveryRun(actor, id);
}

type Dispatch = (id: string, attempt: number, round?: number) => Promise<unknown>;
type DeliveryClaim = { id: string; attempt: number };

export async function startDiscoveryRun(actor: LocalActor, input: DiscoveryRequest, dispatch: Dispatch, requestKey: string | null = null) {
  if (requestKey !== null && !requestKeySchema.safeParse(requestKey).success) {
    throw new DiscoveryRequestError("Use a request key with 1–128 printable characters and no spaces.", 400);
  }
  const run = await reserveRun(actor, discoveryRequestSchema.parse(input), requestKey);
  if (run.status === "queued") {
    const [claim] = await claimDiscoveryDeliveries({ id: run.id, retryUnconfirmed: true });
    if (claim) await deliverDiscovery(claim, dispatch);
  }
  const saved = await readDiscoveryRun(actor, run.id);
  if (!saved) throw new Error("The discovery run could not be read");
  return saved;
}

export async function beginDiscovery(id: string, round = 1) {
  const [started] = await createDb().update(discoveryRuns).set({ status: "running", step: "Planning sources", notices: [],
    nextDeliveryAt: null, deliveredAt: new Date() }).where(and(eq(discoveryRuns.id, id), eq(discoveryRuns.status, "queued"),
      sql`coalesce((${discoveryRuns.criteriaJson}->>'round')::int, 1) = ${round}`)).returning({ id: discoveryRuns.id });
  if (started) return true;
  const current = await activeDiscovery(id);
  return !!current && (criteriaSchema.parse(current.criteriaJson).round ?? 1) === round;
}

export async function claimDiscoveryDeliveries(request?: { id: string; retryUnconfirmed?: boolean; ignoreSchedule?: boolean }): Promise<DeliveryClaim[]> {
  // A specific intake replay can retry an unconfirmed receipt immediately. Recovery workers only claim due rows.
  // The short lease also recovers crashes between claiming, sending the event, and recording its receipt.
  return createDb().transaction(async (db) => {
    const due = lte(discoveryRuns.nextDeliveryAt, sql`now()`);
    const scheduleClause = request?.ignoreSchedule
      ? undefined
      : request?.retryUnconfirmed
        ? or(due, eq(discoveryRuns.step, retryScheduled))
        : due;
    const pending = await db.select({ id: discoveryRuns.id }).from(discoveryRuns).where(and(
      eq(discoveryRuns.status, "queued"), request ? eq(discoveryRuns.id, request.id) : undefined, scheduleClause))
      .orderBy(asc(discoveryRuns.nextDeliveryAt), asc(discoveryRuns.id)).limit(25).for("update", { skipLocked: true });
    if (!pending.length) return [];
    return db.update(discoveryRuns).set({ step: dispatching, lastDeliveryAttemptAt: sql`now()`,
      deliveryAttempts: sql`${discoveryRuns.deliveryAttempts} + 1`, nextDeliveryAt: sql`now() + interval '2 minutes'` })
      .where(inArray(discoveryRuns.id, pending.map(({ id }) => id))).returning({ id: discoveryRuns.id, attempt: discoveryRuns.deliveryAttempts });
  });
}

export async function deliverDiscovery(claim: DeliveryClaim, dispatch: Dispatch) {
  const activeClaim = and(eq(discoveryRuns.id, claim.id), eq(discoveryRuns.status, "queued"), eq(discoveryRuns.step, dispatching),
    eq(discoveryRuns.deliveryAttempts, claim.attempt));
  const run = await createDb().query.discoveryRuns.findFirst({
    where: activeClaim, columns: { workspaceId: true, userId: true, deliveredAt: true, criteriaJson: true }
  });
  if (!run) return;
  const round = criteriaSchema.parse(run.criteriaJson).round ?? 1;
  let confirmed = true;
  try {
    await dispatch(claim.id, claim.attempt, round);
  } catch {
    confirmed = false;
  }
  // An acknowledged job may be awaiting capacity or app registration. Allow more time before another event.
  const minutes = Math.min(60, (confirmed ? 5 : 1) * 2 ** Math.min(6, Math.max(0, claim.attempt - round)));
  const notice = run.deliveredAt ? "Inngest acknowledged an earlier delivery. The worker has yet to start and automatic redelivery is scheduled." : deliveryNotice;
  await createDb().transaction(async (db) => {
    const updated = await db.update(discoveryRuns).set({
      step: confirmed ? "Waiting for the discovery worker" : retryScheduled, notices: confirmed ? [] : [notice],
      deliveredAt: confirmed ? sql`now()` : undefined, nextDeliveryAt: sql`now() + ${minutes} * interval '1 minute'`
    }).where(activeClaim).returning({ id: discoveryRuns.id });
    if (updated.length && !confirmed) await auditRun(db, run, claim.id, "discovery.delivery_unconfirmed", "worker");
  });
}

export interface DiscoveryCompletionResult {
  nextRound?: number;
  delayMs?: number;
}

const PERSISTENT_VARIANT_CYCLE = 8;
const PERSISTENT_QUICK_ROUND_DELAY_MS = 5_000;

export function nextPersistentDelayMs(round: number, emptyRounds: number): { delayMs: number; step: string } {
  // Try all distinct search query variants quickly (and continue quickly while finding new matches)
  // before backing off exponentially across repeated empty full cycles.
  if (emptyRounds < PERSISTENT_VARIANT_CYCLE) {
    return {
      delayMs: PERSISTENT_QUICK_ROUND_DELAY_MS,
      step: `Waiting 5s before search round ${round + 1}`
    };
  }
  const emptyCycles = Math.max(0, emptyRounds - PERSISTENT_VARIANT_CYCLE);
  const minutes = Math.min(60, 2 ** Math.min(emptyCycles, 6));
  return {
    delayMs: minutes * 60_000 + Math.floor(Math.random() * 15_000),
    step: `Waiting for search round ${round + 1} (about ${minutes} min)`
  };
}

async function endDiscovery(id: string, failed: boolean, expectedRound?: number): Promise<DiscoveryCompletionResult> {
  return createDb().transaction(async (db) => {
    const [row] = await db.select().from(discoveryRuns).where(eq(discoveryRuns.id, id)).for("update");
    if (!row || row.status !== "running") return {};
    const criteria = criteriaSchema.parse(row.criteriaJson);
    const round = criteria.round ?? 1;
    if (expectedRound !== undefined && round !== expectedRound) return {};
    const status = failed ? "failed" : "completed";
    if (!failed && (!row.planReady || !Array.isArray(row.sourcesJson) || row.scannedSources.length !== row.sourcesJson.length)) {
      throw new Error("Discovery still has unprocessed sources");
    }
    if (!failed && criteria.jobGoal) {
      const total = await db.$count(discoveryResults, eq(discoveryResults.runId, id));
      if (total < criteria.jobGoal) {
        const emptyRounds = total > (criteria.previousCount ?? 0) ? 0 : (criteria.emptyRounds ?? 0) + 1;
        const { delayMs, step } = nextPersistentDelayMs(round, emptyRounds);
        const nextDeliveryAt = new Date(Date.now() + delayMs);
        const pages = sourcesSchema.parse(row.sourcesJson).flatMap((source) => source.kind === "page" ? [source.url] : []);
        // Bound the history and periodically revisit sites for newly published openings.
        const recentUrls = round % PERSISTENT_VARIANT_CYCLE === 0 ? [] : [...new Set([...(criteria.recentUrls ?? []), ...pages])].slice(-200);
        const nextRound = round + 1;
        await db.update(discoveryRuns).set({
          status: "queued", step,
          criteriaJson: { ...criteria, round: nextRound, previousCount: total, emptyRounds, recentUrls,
            scanned: (criteria.scanned ?? 0) + row.scannedSources.length },
          sourcesJson: round % PERSISTENT_VARIANT_CYCLE === 0 ? criteria.boards.map((board) => ({ kind: "board", board })) : [],
          planReady: false, scannedSources: [], nextDeliveryAt, deliveredAt: null, lastDeliveryAttemptAt: null
        }).where(eq(discoveryRuns.id, id));
        await auditRun(db, row, id, "discovery.round_scheduled", "worker");
        return { nextRound, delayMs };
      }
    }
    const notices = failed ? [...row.notices, "The workflow exhausted its retries. Completed source results are available."] : row.notices;
    await db.update(discoveryRuns).set({ status, step: failed ? "Discovery failed" : "Discovery complete", notices, nextDeliveryAt: null })
      .where(eq(discoveryRuns.id, id));
    await auditRun(db, row, id, "discovery." + status, "worker");
    return {};
  });
}
export const completeDiscovery = (id: string, round?: number) => endDiscovery(id, false, round);
export const failDiscovery = (id: string, round?: number) => endDiscovery(id, true, round);

export async function activeDiscovery(id: string): Promise<Run | undefined> {
  return createDb().query.discoveryRuns.findFirst({
    where: and(eq(discoveryRuns.id, id), eq(discoveryRuns.status, "running"))
  });
}
