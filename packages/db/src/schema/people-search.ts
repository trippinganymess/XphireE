import { boolean, check, index, integer, jsonb, pgTable, real, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users, workspaceColumns } from "./auth.ts";
import { discoveryStatusEnum } from "./discovery.ts";
import { opportunities, people } from "./entities.ts";
import { evidence } from "./evidence.ts";

export const peopleSearchRuns = pgTable("people_search_runs", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  requestKey: text("request_key"),
  requestHash: text("request_hash").notNull(),
  criteriaJson: jsonb("criteria_json").notNull(),
  sourcesJson: jsonb("sources_json").notNull().default([]),
  planReady: boolean("plan_ready").notNull().default(false),
  status: discoveryStatusEnum("status").notNull().default("queued"),
  step: text("step").notNull().default("Waiting for the people finder worker"),
  scannedSources: integer("scanned_sources").array().notNull().default([]),
  notices: text("notices").array().notNull().default([]),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  deliveryAttempts: integer("delivery_attempts").notNull().default(0),
  lastDeliveryAttemptAt: timestamp("last_delivery_attempt_at", { withTimezone: true }),
  nextDeliveryAt: timestamp("next_delivery_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  unique("people_search_runs_request_unique").on(table.workspaceId, table.userId, table.requestKey),
  index("people_search_runs_delivery_due_idx").on(table.status, table.nextDeliveryAt),
]);

export const peopleSearchResults = pgTable("people_search_results", {
  ...workspaceColumns(),
  runId: uuid("run_id").notNull().references(() => peopleSearchRuns.id, { onDelete: "cascade" }),
  personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
  evidenceId: uuid("evidence_id").notNull().references(() => evidence.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  title: text("title"),
  location: text("location"),
  sourceUrl: text("source_url").notNull(),
  confidence: real("confidence").notNull(),
  relevance: real("relevance").notNull(),
}, (table) => [
  unique("people_search_results_run_person_unique").on(table.runId, table.personId),
  check("people_search_results_confidence_range", sql`${table.confidence} between 0 and 1`),
  check("people_search_results_relevance_range", sql`${table.relevance} between 0 and 1`),
]);
