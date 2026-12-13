import { createDb } from "@opportunity-os/db";
import {
  companies, followUpTasks, opportunities, people, sequences, threads
} from "@opportunity-os/db/schema";
import { and, asc, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";

export const PIPELINE_STAGES = [
  "new", "researching", "ready", "contacted", "replied", "meeting", "won", "dead"
] as const;
export type PipelineStage = typeof PIPELINE_STAGES[number];

export const PIPELINE_STAGE_LABELS: Record<PipelineStage, string> = {
  new: "New",
  researching: "Researching",
  ready: "Ready",
  contacted: "Contacted",
  replied: "Replied",
  meeting: "Meeting",
  won: "Won",
  dead: "Dead"
};

const CLOSED_FOLLOW_UP_STATUSES = ["done", "completed", "cancelled", "dismissed", "skipped"];
const ACTIVE_STAGES: PipelineStage[] = ["new", "researching", "ready", "contacted", "replied", "meeting"];

export class DashboardError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "DashboardError";
  }
}

export const pipelineStageUpdateSchema = z.strictObject({
  opportunityId: z.uuid(),
  stage: z.enum(PIPELINE_STAGES)
});
export type PipelineStageUpdate = z.infer<typeof pipelineStageUpdateSchema>;

export interface PipelineOpportunity {
  id: string;
  title: string;
  companyName: string;
  companyDomain: string;
  type: string;
  stage: PipelineStage;
  tier: string | null;
  verdict: string | null;
  score: number | null;
  freshness: string;
  canonicalUrl: string | null;
  postedAt: string | null;
  discoveredAt: string;
  updatedAt: string;
}

export interface PipelineStageColumn {
  stage: PipelineStage;
  label: string;
  count: number;
}

export interface PipelineView {
  stages: PipelineStageColumn[];
  opportunities: PipelineOpportunity[];
}

export interface FollowUpItem {
  id: string;
  dueAt: string;
  status: string;
  actionType: string;
  note: string | null;
  personName: string;
  threadSubject: string;
  opportunityId: string | null;
  opportunityTitle: string | null;
  companyName: string | null;
  overdue: boolean;
  dueToday: boolean;
}

export interface TodayView {
  stageCounts: PipelineStageColumn[];
  totalOpportunities: number;
  activeOpportunities: number;
  tierAOpportunities: number;
  newThisWeek: number;
  topOpportunities: PipelineOpportunity[];
  followUps: {
    items: FollowUpItem[];
    openCount: number;
    overdueCount: number;
    dueTodayCount: number;
  };
}

type WorkspaceScope = Pick<LocalActor, "workspaceId">;

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function stageColumns(opportunities: PipelineOpportunity[]): PipelineStageColumn[] {
  return PIPELINE_STAGES.map((stage) => ({
    stage,
    label: PIPELINE_STAGE_LABELS[stage],
    count: opportunities.filter((opportunity) => opportunity.stage === stage).length
  }));
}

function compareRanked(a: PipelineOpportunity, b: PipelineOpportunity): number {
  const score = (b.score ?? Number.NEGATIVE_INFINITY) - (a.score ?? Number.NEGATIVE_INFINITY);
  return score || b.discoveredAt.localeCompare(a.discoveredAt) || a.id.localeCompare(b.id);
}

export async function listPipeline({ workspaceId }: WorkspaceScope): Promise<PipelineView> {
  const rows = await createDb().select({
    id: opportunities.id,
    title: opportunities.title,
    companyName: companies.name,
    companyDomain: companies.canonicalDomain,
    type: opportunities.type,
    stage: opportunities.pipelineStage,
    tier: opportunities.tier,
    verdict: opportunities.verdict,
    score: opportunities.latestScore,
    freshness: opportunities.freshnessStatus,
    canonicalUrl: opportunities.canonicalUrl,
    postedAt: opportunities.postedAt,
    discoveredAt: opportunities.discoveredAt,
    updatedAt: opportunities.updatedAt
  }).from(opportunities).innerJoin(companies, and(
    eq(companies.id, opportunities.companyId),
    eq(companies.workspaceId, workspaceId)
  )).where(eq(opportunities.workspaceId, workspaceId))
    .orderBy(asc(opportunities.pipelineStage), opportunities.id);

  const mapped: PipelineOpportunity[] = rows.map((row) => ({
    ...row,
    stage: row.stage as PipelineStage,
    postedAt: iso(row.postedAt),
    discoveredAt: row.discoveredAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  })).sort(compareRanked);

  return { stages: stageColumns(mapped), opportunities: mapped };
}

export async function updateOpportunityStage(
  { workspaceId }: WorkspaceScope,
  { opportunityId, stage }: PipelineStageUpdate
): Promise<{ id: string; stage: PipelineStage }> {
  const [row] = await createDb().update(opportunities)
    .set({ pipelineStage: stage })
    .where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, opportunityId)))
    .returning({ id: opportunities.id, stage: opportunities.pipelineStage });
  if (!row) throw new DashboardError("Opportunity not found in this workspace.", 404);
  return { id: row.id, stage: row.stage as PipelineStage };
}

export async function getTodayView({ workspaceId }: WorkspaceScope): Promise<TodayView> {
  const pipeline = await listPipeline({ workspaceId });
  const now = new Date();
  const startOfDay = new Date(now);
  startOfDay.setUTCHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay.getTime() + 86_400_000);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);

  const active = pipeline.opportunities.filter((opportunity) => ACTIVE_STAGES.includes(opportunity.stage));
  const followUpRows = await createDb().select({
    id: followUpTasks.id,
    dueAt: followUpTasks.dueAt,
    status: followUpTasks.status,
    actionType: followUpTasks.actionType,
    note: followUpTasks.note,
    personName: people.fullName,
    threadSubject: threads.subject,
    opportunityId: opportunities.id,
    opportunityTitle: opportunities.title,
    companyName: companies.name
  }).from(followUpTasks)
    .innerJoin(threads, and(
      eq(threads.id, followUpTasks.threadId),
      eq(threads.workspaceId, workspaceId)
    ))
    .innerJoin(people, and(
      eq(people.id, followUpTasks.personId),
      eq(people.workspaceId, workspaceId)
    ))
    .leftJoin(sequences, and(
      eq(sequences.id, threads.sequenceId),
      eq(sequences.workspaceId, workspaceId)
    ))
    .leftJoin(opportunities, and(
      eq(opportunities.id, sequences.opportunityId),
      eq(opportunities.workspaceId, workspaceId)
    ))
    .leftJoin(companies, and(
      eq(companies.id, opportunities.companyId),
      eq(companies.workspaceId, workspaceId)
    ))
    .where(and(
      eq(followUpTasks.workspaceId, workspaceId),
      notInArray(followUpTasks.status, CLOSED_FOLLOW_UP_STATUSES)
    ))
    .orderBy(asc(followUpTasks.dueAt), followUpTasks.id);

  const followUps: FollowUpItem[] = followUpRows.map((row) => {
    const dueAt = row.dueAt.toISOString();
    return {
      ...row,
      dueAt,
      overdue: row.dueAt < now,
      dueToday: row.dueAt >= startOfDay && row.dueAt < endOfDay
    };
  });

  const topOpportunities = active
    .filter((opportunity) => opportunity.freshness !== "closed")
    .sort(compareRanked)
    .slice(0, 6);

  return {
    stageCounts: pipeline.stages,
    totalOpportunities: pipeline.opportunities.length,
    activeOpportunities: active.length,
    tierAOpportunities: active.filter((opportunity) => opportunity.tier === "A").length,
    newThisWeek: pipeline.opportunities.filter((opportunity) => new Date(opportunity.discoveredAt) >= weekAgo).length,
    topOpportunities,
    followUps: {
      items: followUps.slice(0, 12),
      openCount: followUps.length,
      overdueCount: followUps.filter((item) => item.overdue).length,
      dueTodayCount: followUps.filter((item) => item.dueToday).length
    }
  };
}
