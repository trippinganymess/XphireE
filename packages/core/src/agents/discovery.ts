import { createHash } from "node:crypto";
import { createDb } from "@opportunity-os/db";
import { auditLogs, companies, discoveryResults, discoveryRuns, targetProfiles } from "@opportunity-os/db/schema";
import { and, asc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import type { ReconciliationTx } from "../domain/opportunity-reconciliation";
import { boardSchema, createDiscoveryPlan, discoveryRequestSchema, profileCriteria, type DiscoveryRequest } from "./discovery-plan";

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
    sourcesScanned: sql<number>`cardinality(${discoveryRuns.scannedSources})`, createdAt: discoveryRuns.createdAt,
    result: { id: discoveryResults.opportunityId, title: discoveryResults.title, companyName: discoveryResults.companyName,
      canonicalUrl: discoveryResults.canonicalUrl, source: discoveryResults.source }
  }).from(discoveryRuns).leftJoin(discoveryResults,
    and(eq(discoveryResults.runId, discoveryRuns.id), eq(discoveryResults.workspaceId, discoveryRuns.workspaceId)))
    .where(and(scope(actor), eq(discoveryRuns.id, id))).orderBy(asc(discoveryResults.createdAt), asc(discoveryResults.opportunityId));
  const first = rows[0];
  if (!first) return null;
  const notices = [...first.notices];
  if (first.status === "queued" && !notices.length && Date.now() - first.createdAt.getTime() > 60_000) {
    notices.push("The job is still waiting for Inngest. Check that the discovery worker is registered and running.");
  }
  return { id: first.id, status: first.status, step: first.step, sourcesScanned: first.sourcesScanned,
    notices, results: rows.flatMap(({ result }) => result ? [result] : []) };
}

type Dispatch = (id: string, attempt: number) => Promise<unknown>;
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

export async function beginDiscovery(id: string) {
  await createDb().update(discoveryRuns).set({ status: "running", step: "Planning sources", notices: [],
    nextDeliveryAt: null, deliveredAt: new Date() }).where(and(eq(discoveryRuns.id, id), eq(discoveryRuns.status, "queued")));
}

export async function claimDiscoveryDeliveries(request?: { id: string; retryUnconfirmed?: boolean }): Promise<DeliveryClaim[]> {
  // A specific intake replay can retry an unconfirmed receipt immediately. Recovery workers only claim due rows.
  // The short lease also recovers crashes between claiming, sending the event, and recording its receipt.
  return createDb().transaction(async (db) => {
    const due = lte(discoveryRuns.nextDeliveryAt, sql`now()`);
    const pending = await db.select({ id: discoveryRuns.id }).from(discoveryRuns).where(and(
      eq(discoveryRuns.status, "queued"), request ? eq(discoveryRuns.id, request.id) : undefined,
      request?.retryUnconfirmed ? or(due, eq(discoveryRuns.step, retryScheduled)) : due))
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
    where: activeClaim, columns: { workspaceId: true, userId: true, deliveredAt: true }
  });
  if (!run) return;
  let confirmed = true;
  try {
    await dispatch(claim.id, claim.attempt);
  } catch {
    confirmed = false;
  }
  // An acknowledged job may be awaiting capacity or app registration. Allow more time before another event.
  const minutes = Math.min(60, (confirmed ? 5 : 1) * 2 ** Math.min(6, claim.attempt - 1));
  const notice = run.deliveredAt ? "Inngest acknowledged an earlier delivery. The worker has yet to start and automatic redelivery is scheduled." : deliveryNotice;
  await createDb().transaction(async (db) => {
    const updated = await db.update(discoveryRuns).set({
      step: confirmed ? "Waiting for the discovery worker" : retryScheduled, notices: confirmed ? [] : [notice],
      deliveredAt: confirmed ? sql`now()` : undefined, nextDeliveryAt: sql`now() + ${minutes} * interval '1 minute'`
    }).where(activeClaim).returning({ id: discoveryRuns.id });
    if (updated.length && !confirmed) await auditRun(db, run, claim.id, "discovery.delivery_unconfirmed", "worker");
  });
}

async function endDiscovery(id: string, failed: boolean) {
  await createDb().transaction(async (db) => {
    const [row] = await db.select().from(discoveryRuns).where(eq(discoveryRuns.id, id)).for("update");
    if (!row || row.status === "completed" || row.status === "failed") return;
    const status = failed ? "failed" : "completed";
    if (!failed && (!row.planReady || !Array.isArray(row.sourcesJson) || row.scannedSources.length !== row.sourcesJson.length)) {
      throw new Error("Discovery still has unprocessed sources");
    }
    const notices = failed ? [...row.notices, "The workflow exhausted its retries. Completed source results are available."] : row.notices;
    await db.update(discoveryRuns).set({ status, step: failed ? "Discovery failed" : "Discovery complete", notices, nextDeliveryAt: null })
      .where(eq(discoveryRuns.id, id));
    await auditRun(db, row, id, "discovery." + status, "worker");
  });
}
export const completeDiscovery = (id: string) => endDiscovery(id, false);
export const failDiscovery = (id: string) => endDiscovery(id, true);

export async function activeDiscovery(id: string): Promise<Run | undefined> {
  return createDb().query.discoveryRuns.findFirst({
    where: and(eq(discoveryRuns.id, id), eq(discoveryRuns.status, "running"))
  });
}
