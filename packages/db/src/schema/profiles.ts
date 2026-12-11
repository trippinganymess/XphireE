import { integer, jsonb, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { users, workspaceColumns } from "./auth.ts";

export const userProfiles = pgTable("user_profiles", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  headline: text("headline"),
  cvText: text("cv_text"),
  skillsJson: jsonb("skills_json").$type<string[]>().notNull().default([]),
  achievementsJson: jsonb("achievements_json").$type<string[]>().notNull().default([]),
  voiceGuide: text("voice_guide"),
  signature: text("signature"),
  timezone: text("timezone").notNull().default("UTC"),
  complianceFooter: text("compliance_footer"),
}, (table) => [unique("user_profiles_workspace_user_unique").on(table.workspaceId, table.userId)]);

export const targetProfiles = pgTable("target_profiles", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  roleTitles: text("role_titles").array().notNull().default([]),
  alternateTitles: text("alternate_titles").array().notNull().default([]),
  seniority: text("seniority").array().notNull().default([]),
  industries: text("industries").array().notNull().default([]),
  companyStages: text("company_stages").array().notNull().default([]),
  locations: text("locations").array().notNull().default([]),
  remotePolicy: text("remote_policy"),
  mustHaveKeywords: text("must_have_keywords").array().notNull().default([]),
  exclusionKeywords: text("exclusion_keywords").array().notNull().default([]),
  postedWithinDays: integer("posted_within_days"),
  scoringWeightsJson: jsonb("scoring_weights_json").notNull().default({}),
});
