import { createDb } from "@opportunity-os/db";
import { targetProfiles, userProfiles } from "@opportunity-os/db/schema";
import { and, asc, eq } from "drizzle-orm";
import type { LocalActor } from "../auth/local-owner";
import { type TargetProfileInput, type UserProfileInput } from "./profiles";

function userProfile(row: typeof userProfiles.$inferSelect) {
  return {
    name: row.name,
    headline: row.headline,
    cv_text: row.cvText,
    skills_json: row.skillsJson,
    achievements_json: row.achievementsJson,
    voice_guide: row.voiceGuide,
    signature: row.signature,
    timezone: row.timezone,
    compliance_footer: row.complianceFooter
  };
}

function userScope(actor: LocalActor) {
  return and(eq(userProfiles.workspaceId, actor.workspaceId), eq(userProfiles.userId, actor.userId));
}

export async function readUserProfile(actor: LocalActor) {
  const row = await createDb().query.userProfiles.findFirst({ where: userScope(actor) });
  return row ? userProfile(row) : null;
}

export async function saveUserProfile(actor: LocalActor, input: UserProfileInput) {
  const values = {
    name: input.name,
    headline: input.headline ?? null,
    cvText: input.cv_text ?? null,
    skillsJson: input.skills_json ?? [],
    achievementsJson: input.achievements_json ?? [],
    voiceGuide: input.voice_guide ?? null,
    signature: input.signature ?? null,
    timezone: input.timezone ?? "UTC",
    complianceFooter: input.compliance_footer ?? null
  };
  const [row] = await createDb().insert(userProfiles).values({ ...actor, ...values })
    .onConflictDoUpdate({ target: [userProfiles.workspaceId, userProfiles.userId], set: values })
    .returning();
  if (!row) throw new Error("Profile could not be saved");
  return userProfile(row);
}

export async function deleteUserProfile(actor: LocalActor) {
  await createDb().delete(userProfiles).where(userScope(actor));
}

function targetProfile(row: typeof targetProfiles.$inferSelect) {
  return {
    id: row.id,
    label: row.label,
    role_titles: row.roleTitles,
    alternate_titles: row.alternateTitles,
    seniority: row.seniority,
    industries: row.industries,
    company_stages: row.companyStages,
    locations: row.locations,
    remote_policy: row.remotePolicy,
    must_have_keywords: row.mustHaveKeywords,
    exclusion_keywords: row.exclusionKeywords,
    posted_within_days: row.postedWithinDays,
    scoring_weights_json: row.scoringWeightsJson
  };
}

function targetValues(input: TargetProfileInput) {
  return {
    label: input.label,
    roleTitles: input.role_titles ?? [],
    alternateTitles: input.alternate_titles ?? [],
    seniority: input.seniority ?? [],
    industries: input.industries ?? [],
    companyStages: input.company_stages ?? [],
    locations: input.locations ?? [],
    remotePolicy: input.remote_policy ?? null,
    mustHaveKeywords: input.must_have_keywords ?? [],
    exclusionKeywords: input.exclusion_keywords ?? [],
    postedWithinDays: input.posted_within_days ?? null,
    scoringWeightsJson: input.scoring_weights_json
  };
}

function targetScope(actor: LocalActor, id?: string) {
  return and(
    eq(targetProfiles.workspaceId, actor.workspaceId),
    eq(targetProfiles.userId, actor.userId),
    id === undefined ? undefined : eq(targetProfiles.id, id)
  );
}

export async function listTargetProfiles(actor: LocalActor) {
  const rows = await createDb().select().from(targetProfiles).where(targetScope(actor))
    .orderBy(asc(targetProfiles.label), asc(targetProfiles.id));
  return rows.map(targetProfile);
}

export async function createTargetProfile(actor: LocalActor, input: TargetProfileInput) {
  const [row] = await createDb().insert(targetProfiles).values({ ...actor, ...targetValues(input) }).returning();
  if (!row) throw new Error("Target profile could not be created");
  return targetProfile(row);
}

export async function updateTargetProfile(actor: LocalActor, id: string, input: TargetProfileInput) {
  const [row] = await createDb().update(targetProfiles).set(targetValues(input)).where(targetScope(actor, id)).returning();
  return row ? targetProfile(row) : null;
}

export async function deleteTargetProfile(actor: LocalActor, id: string) {
  const rows = await createDb().delete(targetProfiles).where(targetScope(actor, id)).returning({ id: targetProfiles.id });
  return rows.length > 0;
}
