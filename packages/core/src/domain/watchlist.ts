import { createDb } from "@opportunity-os/db";
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { opportunities, users, watchlistItems } from "@opportunity-os/db/schema";
import { discoveryRequestSchema, startDiscoveryRun } from "../agents/discovery";
import type { LocalActor } from "../auth/local-owner";
import { lockOpportunityWorkspace } from "./opportunity-reconciliation";

export class WatchlistError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const sourceType = "opportunity_page";

export async function readOpportunityWatch({ workspaceId }: LocalActor, opportunityId: string) {
  const [watch] = await createDb().select({ enabled: watchlistItems.enabled, lastCheckedAt: watchlistItems.lastCheckedAt })
    .from(watchlistItems).innerJoin(opportunities, and(
      eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, opportunityId),
      eq(opportunities.companyId, watchlistItems.companyId), eq(opportunities.canonicalUrl, watchlistItems.sourceTarget),
    )).where(and(eq(watchlistItems.workspaceId, workspaceId), eq(watchlistItems.sourceType, sourceType))).limit(1);
  return watch ?? null;
}

export async function setOpportunityWatch({ workspaceId }: LocalActor, opportunityId: string, enabled: boolean) {
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const [opportunity] = await db.select({ url: opportunities.canonicalUrl, companyId: opportunities.companyId })
      .from(opportunities).where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, opportunityId)));
    if (!opportunity) throw new WatchlistError("Opportunity not found.", 404);
    if (!opportunity.url || !discoveryRequestSchema.safeParse({ query: opportunity.url }).success) {
      throw new WatchlistError("Add a public listing URL before watching this opportunity.", 409);
    }
    const [existing] = await db.update(watchlistItems).set({ enabled })
      .where(and(eq(watchlistItems.workspaceId, workspaceId), eq(watchlistItems.companyId, opportunity.companyId),
        eq(watchlistItems.sourceType, sourceType), eq(watchlistItems.sourceTarget, opportunity.url)))
      .returning({ id: watchlistItems.id });
    if (existing || !enabled) return { enabled };
    await db.insert(watchlistItems).values({ workspaceId, companyId: opportunity.companyId,
      sourceType, sourceTarget: opportunity.url, enabled });
    return { enabled };
  });
}

export async function listDueOpportunityWatches(now: Date) {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  return createDb().select({
    id: watchlistItems.id, workspaceId: watchlistItems.workspaceId, sourceTarget: watchlistItems.sourceTarget,
  }).from(watchlistItems).where(and(
    eq(watchlistItems.enabled, true), eq(watchlistItems.sourceType, sourceType),
    or(isNull(watchlistItems.lastCheckedAt), lt(watchlistItems.lastCheckedAt, today)),
  )).orderBy(sql`${watchlistItems.lastCheckedAt} asc nulls first`, asc(watchlistItems.createdAt)).limit(20);
}

export async function queueWatchedOpportunity(
  watch: Awaited<ReturnType<typeof listDueOpportunityWatches>>[number],
  today: string,
  enqueue: Parameters<typeof startDiscoveryRun>[2],
) {
  const db = createDb();
  const [owner] = await db.select({ id: users.id }).from(users)
    .where(eq(users.workspaceId, watch.workspaceId)).orderBy(asc(users.createdAt), asc(users.id)).limit(1);
  const [active] = await db.select({ id: watchlistItems.id }).from(watchlistItems)
    .where(and(eq(watchlistItems.workspaceId, watch.workspaceId), eq(watchlistItems.id, watch.id), eq(watchlistItems.enabled, true)));
  if (!owner || !active) return null;
  const query = discoveryRequestSchema.parse({ query: watch.sourceTarget });
  const run = await startDiscoveryRun({ workspaceId: watch.workspaceId, userId: owner.id }, query, enqueue, `watch:${watch.id}:${today}`);
  await db.update(watchlistItems).set({ lastCheckedAt: new Date() })
    .where(and(eq(watchlistItems.workspaceId, watch.workspaceId), eq(watchlistItems.id, watch.id)));
  return run.id;
}
