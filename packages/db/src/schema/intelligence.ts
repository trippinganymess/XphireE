import { sql } from "drizzle-orm";
import {
  boolean, check, customType, integer, jsonb, pgEnum, pgTable, real, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { users, workspaceColumns } from "./auth.ts";
import { personDossierSchema, type PersonDossier } from "./dossier.ts";
import { companies, opportunities, people, verdictEnum } from "./entities.ts";
import { evidence } from "./evidence.ts";

export { evidence } from "./evidence.ts";

export const signalTypeEnum = pgEnum("signal_type", [
  "funding", "hiring", "launch", "role_change", "press", "event", "post", "github",
]);
export const feedbackActionEnum = pgEnum("feedback_action", [
  "interested", "replied", "meeting_booked", "bad_fit", "wrong_person", "bad_email", "opted_out",
]);

const dossierJsonb = customType<{ data: PersonDossier; driverData: unknown }>({
  dataType: () => "jsonb",
  toDriver: (value) => JSON.stringify(personDossierSchema.parse(value)),
  fromDriver: (value) => personDossierSchema.parse(typeof value === "string" ? JSON.parse(value) : value),
});

export const signals = pgTable("signals", {
  ...workspaceColumns(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  personId: uuid("person_id").references(() => people.id),
  type: signalTypeEnum("type").notNull(),
  summary: text("summary").notNull(),
  evidenceId: uuid("evidence_id").notNull().references(() => evidence.id),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const personDossiers = pgTable("person_dossiers", {
  ...workspaceColumns(),
  personId: uuid("person_id").notNull().references(() => people.id),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id),
  version: integer("version").notNull(),
  dossierJson: dossierJsonb("dossier_json").notNull(),
  completeness: integer("completeness").notNull(),
  sendGateReady: boolean("send_gate_ready").notNull().default(false),
  sendGateBlockersJson: jsonb("send_gate_blockers_json").$type<string[]>().notNull().default([]),
  bestAngle: text("best_angle").notNull(),
  recommendedAsk: text("recommended_ask").notNull(),
  generatedAt: timestamp("generated_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex("person_dossiers_person_version_unique").on(table.workspaceId, table.personId, table.version)
    .where(sql`${table.opportunityId} is null`),
  uniqueIndex("person_dossiers_opportunity_version_unique")
    .on(table.workspaceId, table.personId, table.opportunityId, table.version)
    .where(sql`${table.opportunityId} is not null`),
  check("person_dossiers_completeness_range", sql`${table.completeness} between 0 and 100`),
]);

export const scores = pgTable("scores", {
  ...workspaceColumns(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id),
  featureBreakdownJson: jsonb("feature_breakdown_json").notNull().default({}),
  deterministicScore: real("deterministic_score").notNull(),
  llmAdjustment: real("llm_adjustment").notNull().default(0),
  totalScore: real("total_score").notNull(),
  confidence: real("confidence").notNull(),
  rationale: text("rationale"),
  whyNow: text("why_now"),
  riskFlags: text("risk_flags").array().notNull().default([]),
  reasonsJson: jsonb("reasons_json").$type<{ claim: string; evidence_id: string }[]>().notNull().default([]),
  modelVersion: text("model_version").notNull(),
  userOverrideScore: real("user_override_score"),
  userOverrideVerdict: verdictEnum("user_override_verdict"),
});

export const feedbackEvents = pgTable("feedback_events", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id),
  personId: uuid("person_id").references(() => people.id),
  action: feedbackActionEnum("action").notNull(),
  reason: text("reason"),
  featureVectorJson: jsonb("feature_vector_json").notNull(),
  metadataJson: jsonb("metadata_json").notNull().default({}),
});
