import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { users, workspaceColumns } from "./auth.ts";
import { opportunities } from "./entities.ts";
import { evidence } from "./evidence.ts";
import { targetProfiles } from "./profiles.ts";

export const discoveryStatusEnum = pgEnum("discovery_status", ["queued", "running", "completed", "failed"]);

export const discoveryRuns = pgTable("discovery_runs", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  targetProfileId: uuid("target_profile_id").references(() => targetProfiles.id, { onDelete: "set null" }),
  requestKey: text("request_key"),
  requestHash: text("request_hash").notNull(),
  criteriaJson: jsonb("criteria_json").notNull(),
  sourcesJson: jsonb("sources_json").notNull(),
  planReady: boolean("plan_ready").notNull().default(false),
  status: discoveryStatusEnum("status").notNull().default("queued"),
  step: text("step").notNull().default("Waiting for the discovery worker"),
  scannedSources: integer("scanned_sources").array().notNull().default([]),
  notices: text("notices").array().notNull().default([]),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  deliveryAttempts: integer("delivery_attempts").notNull().default(0),
  lastDeliveryAttemptAt: timestamp("last_delivery_attempt_at", { withTimezone: true }),
  nextDeliveryAt: timestamp("next_delivery_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  unique("discovery_runs_request_unique").on(table.workspaceId, table.userId, table.requestKey),
  index("discovery_runs_delivery_due_idx").on(table.status, table.nextDeliveryAt),
]);

export const discoveryResults = pgTable("discovery_results", {
  ...workspaceColumns(),
  runId: uuid("run_id").notNull().references(() => discoveryRuns.id, { onDelete: "cascade" }),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  evidenceId: uuid("evidence_id").notNull().references(() => evidence.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  companyName: text("company_name").notNull(),
  canonicalUrl: text("canonical_url").notNull(),
  source: text("source").notNull(),
}, (table) => [
  unique("discovery_results_run_opportunity_unique").on(table.runId, table.opportunityId),
]);
