import { z } from "zod";

const nonempty = z.string().trim().min(1);
const textList = z.array(nonempty);
const textField = z.string().trim().nullish();
const nonnegativeInteger = z.number().int().nonnegative();
const jsonObject = z.record(z.string(), z.json());

const timeZone = nonempty.refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Expected a valid time zone");

export const userProfileInputSchema = z.strictObject({
  name: nonempty,
  headline: textField,
  cv_text: textField,
  skills_json: textList.optional(),
  achievements_json: textList.optional(),
  voice_guide: textField,
  signature: textField,
  timezone: timeZone.optional(),
  compliance_footer: textField
});
export type UserProfileInput = z.infer<typeof userProfileInputSchema>;

const percentage = z.number().min(0).max(100);
export const scoringWeightsSchema = z.strictObject({
  role_fit: percentage,
  company_fit: percentage,
  seniority: percentage,
  freshness: percentage,
  signal_strength: percentage,
  contactability: percentage,
  feedback_affinity: percentage
}).refine((weights) => {
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  return Math.abs(total - 100) <= 100 * Number.EPSILON;
}, "Scoring weights must sum to 100");

export const targetProfileInputSchema = z.strictObject({
  label: nonempty,
  role_titles: textList.optional(),
  alternate_titles: textList.optional(),
  seniority: textList.optional(),
  industries: textList.optional(),
  company_stages: textList.optional(),
  locations: textList.optional(),
  remote_policy: nonempty.nullish(),
  must_have_keywords: textList.optional(),
  exclusion_keywords: textList.optional(),
  posted_within_days: nonnegativeInteger.nullish(),
  scoring_weights_json: scoringWeightsSchema
});
export type TargetProfileInput = z.infer<typeof targetProfileInputSchema>;

export const workspaceSettingsInputSchema = z.strictObject({
  daily_send_cap: nonnegativeInteger.optional(),
  warmup_schedule_json: z.array(jsonObject).optional(),
  business_hours_json: jsonObject.optional(),
  jitter_min_sec: nonnegativeInteger.optional(),
  jitter_max_sec: nonnegativeInteger.optional(),
  weekend_pause: z.boolean().optional(),
  open_tracking_enabled: z.boolean().optional(),
  dossier_completeness_threshold: nonnegativeInteger.max(100).optional(),
  auto_send_tier_a: z.boolean().optional(),
  model_routing_json: jsonObject.optional()
}).refine(({ jitter_min_sec, jitter_max_sec }) => {
  return jitter_min_sec === undefined || jitter_max_sec === undefined || jitter_min_sec <= jitter_max_sec;
}, { path: ["jitter_max_sec"], message: "Maximum jitter must be at least the minimum jitter" });
export type WorkspaceSettingsInput = z.infer<typeof workspaceSettingsInputSchema>;
