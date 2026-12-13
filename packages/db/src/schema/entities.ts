import { sql } from "drizzle-orm";
import {
  boolean, check, index, jsonb, pgEnum, pgTable, real, text, timestamp, unique, uuid, vector,
} from "drizzle-orm/pg-core";
import { workspaceColumns } from "./auth.ts";
import { evidence } from "./evidence.ts";

export const atsProviderEnum = pgEnum("ats_provider", ["greenhouse", "lever", "ashby", "workable", "custom"]);
export const opportunityTypeEnum = pgEnum("opportunity_type", ["job", "gig", "consulting", "conference", "vc", "other"]);
export const opportunityChangeTypeEnum = pgEnum("opportunity_change_type", ["created", "updated", "unchanged"]);
export const freshnessStatusEnum = pgEnum("freshness_status", ["fresh", "aging", "stale", "closed"]);
export const pipelineStageEnum = pgEnum("pipeline_stage", ["new", "researching", "ready", "contacted", "replied", "meeting", "won", "dead"]);
export const tierEnum = pgEnum("tier", ["A", "B", "C", "D"]);
export const verdictEnum = pgEnum("verdict", ["pursue", "watch", "skip"]);
export const contactPointTypeEnum = pgEnum("contact_point_type", ["email", "linkedin", "github", "x", "phone", "other"]);
export const verificationStatusEnum = pgEnum("verification_status", ["verified", "risky", "catch_all", "unknown", "bounced"]);

export const companies = pgTable("companies", {
  ...workspaceColumns(),
  canonicalDomain: text("canonical_domain").notNull(),
  name: text("name").notNull(),
  aliases: text("aliases").array().notNull().default([]),
  description: text("description"),
  stage: text("stage"),
  headcountBand: text("headcount_band"),
  location: text("location"),
  atsProvider: atsProviderEnum("ats_provider"),
  atsBoardToken: text("ats_board_token"),
}, (table) => [unique("companies_workspace_domain_unique").on(table.workspaceId, table.canonicalDomain)]);

export const opportunities = pgTable("opportunities", {
  ...workspaceColumns(),
  dedupeKey: text("dedupe_key").notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  type: opportunityTypeEnum("type").notNull(),
  title: text("title").notNull(),
  location: text("location"),
  canonicalUrl: text("canonical_url"),
  source: text("source").notNull(),
  externalId: text("external_id"),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  discoveredAt: timestamp("discovered_at", { withTimezone: true }).defaultNow().notNull(),
  rawDescription: text("raw_description"),
  contentHash: text("content_hash"),
  lastObservedAt: timestamp("last_observed_at", { withTimezone: true }),
  sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
  lastChangeType: opportunityChangeTypeEnum("last_change_type").notNull().default("created"),
  descriptionEmbedding: vector("description_embedding", { dimensions: 1536 }),
  freshnessStatus: freshnessStatusEnum("freshness_status").notNull().default("fresh"),
  pipelineStage: pipelineStageEnum("pipeline_stage").notNull().default("new"),
  latestScore: real("latest_score"),
  tier: tierEnum("tier"),
  verdict: verdictEnum("verdict"),
}, (table) => [
  unique("opportunities_workspace_dedupe_unique").on(table.workspaceId, table.dedupeKey),
  index("opportunities_description_embedding_hnsw_idx")
    .using("hnsw", table.descriptionEmbedding.op("vector_cosine_ops")),
]);

export const people = pgTable("people", {
  ...workspaceColumns(),
  dedupeKey: text("dedupe_key").notNull(),
  companyId: uuid("company_id").references(() => companies.id),
  fullName: text("full_name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  aliases: text("aliases").array().notNull().default([]),
  title: text("title"),
  location: text("location"),
  bio: text("bio"),
  socialsJson: jsonb("socials_json").notNull().default({}),
  publicActivityJson: jsonb("public_activity_json").notNull().default([]),
  relationshipNotes: text("relationship_notes"),
}, (table) => [unique("people_workspace_dedupe_unique").on(table.workspaceId, table.dedupeKey)]);

export const contactPoints = pgTable("contact_points", {
  ...workspaceColumns(),
  personId: uuid("person_id").notNull().references(() => people.id),
  type: contactPointTypeEnum("type").notNull(),
  valueNormalized: text("value_normalized").notNull(),
  sourceEvidenceId: uuid("source_evidence_id").references(() => evidence.id, { onDelete: "set null" }),
  confidence: real("confidence").notNull().default(0),
  verificationStatus: verificationStatusEnum("verification_status").notNull().default("unknown"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  isGeneric: boolean("is_generic").notNull().default(false),
  isUsable: boolean("is_usable").notNull().default(false),
}, (table) => [
  unique("contact_points_workspace_person_value_unique").on(table.workspaceId, table.personId, table.valueNormalized),
  check("contact_points_confidence_range", sql`${table.confidence} between 0 and 1`),
]);

export const warmPaths = pgTable("warm_paths", {
  ...workspaceColumns(),
  targetCompanyId: uuid("target_company_id").notNull().references(() => companies.id),
  targetPersonId: uuid("target_person_id").notNull().references(() => people.id),
  connectorName: text("connector_name").notNull(),
  connectorEmail: text("connector_email"),
  relationshipType: text("relationship_type").notNull(),
  strength: real("strength").notNull(),
  userAuthorizedSource: text("user_authorized_source").notNull(),
  evidenceId: uuid("evidence_id").references(() => evidence.id, { onDelete: "set null" }),
}, (table) => [check("warm_paths_strength_range", sql`${table.strength} between 0 and 1`)]);
