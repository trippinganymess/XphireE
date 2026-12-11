import { boolean, integer, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users, workspaceColumns } from "./auth.ts";
import { companies } from "./entities.ts";

export const agentRuns = pgTable("agent_runs", {
  ...workspaceColumns(),
  runId: text("run_id").notNull(),
  workflowId: text("workflow_id"),
  stepName: text("step_name").notNull(),
  agentRole: text("agent_role").notNull(),
  promptVersion: text("prompt_version").notNull(),
  model: text("model").notNull(),
  status: text("status").notNull(),
  toolsCalledJson: jsonb("tools_called_json").notNull().default([]),
  tokensIn: integer("tokens_in"),
  tokensOut: integer("tokens_out"),
  latencyMs: integer("latency_ms"),
  costUsd: numeric("cost_usd", { precision: 12, scale: 8, mode: "number" }),
  errorStack: text("error_stack"),
  startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const auditLogs = pgTable("audit_logs", {
  ...workspaceColumns(),
  actorType: text("actor_type").notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id"),
  metadataJson: jsonb("metadata_json").notNull().default({}),
});

export const watchlistItems = pgTable("watchlist_items", {
  ...workspaceColumns(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  sourceType: text("source_type").notNull(),
  sourceTarget: text("source_target").notNull(),
  lastHash: text("last_hash"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  enabled: boolean("enabled").notNull().default(true),
});
