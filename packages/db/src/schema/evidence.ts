import { pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceColumns } from "./auth.ts";

export const evidence = pgTable("evidence", {
  ...workspaceColumns(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  sourceUrl: text("source_url").notNull(),
  title: text("title").notNull(),
  snippet: text("snippet").notNull(),
  contentHash: text("content_hash").notNull(),
  observationKey: text("observation_key"),
  snapshotPath: text("snapshot_path"),
  retrievedAt: timestamp("retrieved_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  claimSummary: text("claim_summary").notNull(),
}, (table) => [unique("evidence_workspace_observation_unique").on(table.workspaceId, table.observationKey)]);
