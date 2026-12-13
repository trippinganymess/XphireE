import { createDb } from "@opportunity-os/db";
import {
  auditLogs, companies, dossierFactSchema, evidence, feedbackEvents, opportunities, personDossiers, scores, signals, targetProfiles,
  type DossierFact,
} from "@opportunity-os/db/schema";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { lockOpportunityWorkspace } from "./opportunity-reconciliation";
import { scoringWeightsSchema } from "./profiles";

export class ScoringError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const modelVersion = "deterministic-fit.1";
const dayMs = 86_400_000;
export const opportunityFeedbackSchema = z.strictObject({ action: z.enum(["interested", "bad_fit"]) });
type Weights = Record<"role_fit" | "company_fit" | "seniority" | "freshness" | "signal_strength" | "contactability" | "feedback_affinity", number>;
type Proof = Pick<typeof evidence.$inferSelect, "id" | "sourceUrl" | "claimSummary" | "retrievedAt" | "expiresAt">;

function normalize(value: string) {
  return (value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? []).join(" ");
}

function contains(source: string, term: string) {
  const needle = normalize(term);
  return needle.length > 0 && ` ${normalize(source)} `.includes(` ${needle} `);
}

function tokenOverlap(input: string, target: string) {
  const wanted = new Set(normalize(target).split(" ").filter(Boolean));
  if (!wanted.size) return 0;
  const available = new Set(normalize(input).split(" "));
  return [...wanted].filter((token) => available.has(token)).length / wanted.size;
}

function fact(proof: Proof, provenance: DossierFact["provenance"]): DossierFact[] {
  const parsed = dossierFactSchema.safeParse({
    claim: proof.claimSummary, evidence_id: proof.id, source_url: proof.sourceUrl,
    retrieved_at: proof.retrievedAt.toISOString(), expires_at: proof.expiresAt.toISOString(),
    confidence: 0.8, provenance,
  });
  return parsed.success ? [parsed.data] : [];
}

export function evaluateOpportunityFit(weights: Weights, features: Record<keyof Weights, number | null>, exclusions: string[]) {
  const featureRows = Object.entries(weights).map(([key, weight]) => {
    const field = key as keyof Weights;
    return { field, weight, value: features[field] };
  });
  const confidence = featureRows.reduce((total, { value, weight }) => total + (value === null ? 0 : weight), 0) / 100;
  const weighted = featureRows.reduce((total, { value, weight }) => total + (value ?? 0.5) * weight, 0);
  const total = exclusions.length ? 0 : Math.round(weighted);
  const tier = total >= 80 ? "A" : total >= 65 ? "B" : total >= 45 ? "C" : "D";
  return { total, confidence, tier, verdict: tier === "A" || tier === "B" ? "pursue" : tier === "C" ? "watch" : "skip",
    featureRows, exclusions } as const;
}

export async function scoreOpportunity(actor: LocalActor, opportunityId: string, targetProfileId: string) {
  const now = new Date();
  const { workspaceId, userId } = actor;
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const [opportunity] = await db.select({
      id: opportunities.id, title: opportunities.title, location: opportunities.location, source: opportunities.source,
      postedAt: opportunities.postedAt, freshness: opportunities.freshnessStatus, companyId: companies.id, stage: companies.stage,
    }).from(opportunities).innerJoin(companies, and(
      eq(companies.id, opportunities.companyId), eq(companies.workspaceId, workspaceId),
    )).where(and(eq(opportunities.id, opportunityId), eq(opportunities.workspaceId, workspaceId)));
    if (!opportunity) throw new ScoringError("Opportunity not found.", 404);
    const [target] = await db.select().from(targetProfiles).where(and(
      eq(targetProfiles.id, targetProfileId), eq(targetProfiles.workspaceId, workspaceId), eq(targetProfiles.userId, userId),
    ));
    if (!target) throw new ScoringError("Target profile not found.", 404);
    const weights = scoringWeightsSchema.safeParse(target.scoringWeightsJson);
    if (!weights.success) throw new ScoringError("Update the target profile with scoring weights that add up to 100.", 409);

    const postingProof = await db.select({
      id: evidence.id, sourceUrl: evidence.sourceUrl, claimSummary: evidence.claimSummary,
      retrievedAt: evidence.retrievedAt, expiresAt: evidence.expiresAt,
    }).from(evidence).where(and(eq(evidence.workspaceId, workspaceId), eq(evidence.entityType, "opportunity"),
      eq(evidence.entityId, opportunity.id), gt(evidence.expiresAt, now),
    )).orderBy(desc(evidence.retrievedAt), desc(evidence.id)).limit(10);
    const [latestSignal] = await db.select({
      id: evidence.id, sourceUrl: evidence.sourceUrl, claimSummary: evidence.claimSummary,
      retrievedAt: evidence.retrievedAt, expiresAt: evidence.expiresAt,
    }).from(signals).innerJoin(evidence, and(eq(evidence.id, signals.evidenceId),
      eq(evidence.workspaceId, workspaceId), gt(evidence.expiresAt, now),
    )).where(and(eq(signals.workspaceId, workspaceId), eq(signals.companyId, opportunity.companyId),
      gt(signals.expiresAt, now))).orderBy(desc(signals.occurredAt)).limit(1);
    const [contact] = await db.select({ ready: personDossiers.sendGateReady })
      .from(personDossiers).where(and(eq(personDossiers.workspaceId, workspaceId),
        eq(personDossiers.opportunityId, opportunity.id), gt(personDossiers.expiresAt, now)))
      .orderBy(desc(personDossiers.generatedAt), desc(personDossiers.version)).limit(1);
    const [feedback] = await db.select({ action: feedbackEvents.action }).from(feedbackEvents).where(and(
      eq(feedbackEvents.workspaceId, workspaceId), eq(feedbackEvents.userId, userId),
      eq(feedbackEvents.opportunityId, opportunity.id), inArray(feedbackEvents.action, ["interested", "bad_fit"]),
    )).orderBy(desc(feedbackEvents.createdAt)).limit(1);

    const targetTitles = [...target.roleTitles, ...target.alternateTitles];
    const text = [opportunity.title, opportunity.location, ...postingProof.map(({ claimSummary }) => claimSummary)].filter(Boolean).join(" ");
    const exclusion = target.exclusionKeywords.find((word) => contains(text, word));
    const age = opportunity.postedAt && Math.max(0, (now.getTime() - opportunity.postedAt.getTime()) / dayMs);
    const exclusions = [
      ...(exclusion ? [`Matches exclusion keyword “${exclusion}”.`] : []),
      ...(age !== null && target.postedWithinDays !== null && age > target.postedWithinDays
        ? ["The posting is older than the target profile allows."] : []),
      ...(opportunity.freshness === "closed" ? ["The opportunity is closed."] : []),
    ];
    const keywordMatch = target.mustHaveKeywords.filter((word) => contains(text, word)).length;
    const titleMatch = targetTitles.length ? Math.max(...targetTitles.map((title) => tokenOverlap(opportunity.title, title))) : null;
    const stage = opportunity.stage;
    const features = {
      role_fit: titleMatch !== null && target.mustHaveKeywords.length && postingProof.length
        ? (titleMatch * 0.7) + (keywordMatch / target.mustHaveKeywords.length * 0.3) : titleMatch,
      company_fit: stage && target.companyStages.length ? Number(target.companyStages.some((item) => normalize(item) === normalize(stage))) : null,
      seniority: target.seniority.length ? Number(target.seniority.some((word) => contains(opportunity.title, word))) : null,
      freshness: age === null ? null : Math.max(0, 1 - age / (target.postedWithinDays || 45)),
      signal_strength: latestSignal ? 1 : null,
      contactability: contact ? Number(contact.ready) : null,
      feedback_affinity: feedback ? Number(feedback.action === "interested") : null,
    };
    const result = evaluateOpportunityFit(weights.data, features, exclusions);
    const ats = ["greenhouse", "lever", "ashby", "workable"].includes(opportunity.source);
    const reasons = [
      ...postingProof.slice(0, 3).flatMap((proof) => fact(proof, ats ? "ats_api" : "public_web")),
      ...(latestSignal ? fact(latestSignal, "public_web") : []),
    ];
    const [saved] = await db.insert(scores).values({
      workspaceId, opportunityId, featureBreakdownJson: { targetProfileId, features: result.featureRows, exclusions },
      deterministicScore: result.total, llmAdjustment: 0, totalScore: result.total, confidence: result.confidence,
      reasonsJson: reasons, riskFlags: exclusions, modelVersion,
    }).returning();
    if (!saved) throw new Error("Opportunity score could not be persisted.");
    await db.update(opportunities).set({ latestScore: result.total, verdict: result.verdict, tier: result.tier })
      .where(and(eq(opportunities.id, opportunityId), eq(opportunities.workspaceId, workspaceId)));
    await db.insert(auditLogs).values({ workspaceId, actorType: "user", actorUserId: userId, action: "opportunity.scored",
      entityType: "opportunity", entityId: opportunityId, metadataJson: { scoreId: saved.id, targetProfileId } });
    return saved;
  });
}

export async function readOpportunityScore({ workspaceId }: LocalActor, opportunityId: string) {
  const [score] = await createDb().select().from(scores).where(and(
    eq(scores.workspaceId, workspaceId), eq(scores.opportunityId, opportunityId),
  )).orderBy(desc(scores.createdAt), desc(scores.id)).limit(1);
  if (!score) return null;
  const reasons = score.reasonsJson.flatMap((value) => {
    const parsed = dossierFactSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
  return { ...score, reasons };
}

export async function recordOpportunityFeedback(
  actor: LocalActor, opportunityId: string, action: z.infer<typeof opportunityFeedbackSchema>["action"],
) {
  const { workspaceId, userId } = actor;
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const [opportunity] = await db.select({ id: opportunities.id }).from(opportunities)
      .where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, opportunityId)));
    if (!opportunity) throw new ScoringError("Opportunity not found.", 404);
    const [previous] = await db.select({ id: feedbackEvents.id, action: feedbackEvents.action }).from(feedbackEvents)
      .where(and(eq(feedbackEvents.workspaceId, workspaceId), eq(feedbackEvents.userId, userId),
        eq(feedbackEvents.opportunityId, opportunityId), inArray(feedbackEvents.action, ["interested", "bad_fit"])))
      .orderBy(desc(feedbackEvents.createdAt)).limit(1);
    if (previous?.action === action) return { id: previous.id, action };
    const [score] = await db.select({ id: scores.id, vector: scores.featureBreakdownJson }).from(scores)
      .where(and(eq(scores.workspaceId, workspaceId), eq(scores.opportunityId, opportunityId)))
      .orderBy(desc(scores.createdAt)).limit(1);
    const [saved] = await db.insert(feedbackEvents).values({
      workspaceId, userId, opportunityId, action, reason: "Owner fit feedback",
      featureVectorJson: score?.vector ?? {}, metadataJson: { scoreId: score?.id ?? null },
    }).returning({ id: feedbackEvents.id });
    if (!saved) throw new Error("Opportunity feedback could not be saved.");
    return { id: saved.id, action };
  });
}
