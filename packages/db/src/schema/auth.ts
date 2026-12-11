import { boolean, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

function recordColumns() {
  return {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
      .$onUpdate(() => new Date()),
  };
}

export const workspaces = pgTable("workspaces", {
  ...recordColumns(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
});

export function workspaceColumns() {
  return {
    ...recordColumns(),
    workspaceId: uuid("workspace_id").notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  };
}

export const users = pgTable("users", {
  ...workspaceColumns(),
  email: text("email").notNull().unique(),
  name: text("name"),
});

export const sessions = pgTable("sessions", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const workspaceSettings = pgTable("workspace_settings", {
  ...workspaceColumns(),
  dailySendCap: integer("daily_send_cap").notNull().default(15),
  warmupScheduleJson: jsonb("warmup_schedule_json").notNull().default([]),
  businessHoursJson: jsonb("business_hours_json").notNull().default({}),
  jitterMinSec: integer("jitter_min_sec").notNull().default(180),
  jitterMaxSec: integer("jitter_max_sec").notNull().default(720),
  weekendPause: boolean("weekend_pause").notNull().default(true),
  openTrackingEnabled: boolean("open_tracking_enabled").notNull().default(false),
  dossierCompletenessThreshold: integer("dossier_completeness_threshold").notNull().default(50),
  autoSendTierA: boolean("auto_send_tier_a").notNull().default(false),
  modelRoutingJson: jsonb("model_routing_json").notNull().default({}),
}, (table) => [unique("workspace_settings_workspace_unique").on(table.workspaceId)]);

export const providerConfigs = pgTable("provider_configs", {
  ...workspaceColumns(),
  providerKey: text("provider_key").notNull(),
  encryptedSecretsGcm: text("encrypted_secrets_gcm"),
  status: text("status").notNull(),
}, (table) => [unique("provider_configs_workspace_provider_unique").on(table.workspaceId, table.providerKey)]);

export const oauthConnections = pgTable("oauth_connections", {
  ...workspaceColumns(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  accountEmail: text("account_email").notNull(),
  encryptedTokensGcm: text("encrypted_tokens_gcm").notNull(),
  scopes: text("scopes").array().notNull().default([]),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  status: text("status").notNull(),
}, (table) => [
  unique("oauth_connections_workspace_provider_account_unique")
    .on(table.workspaceId, table.provider, table.accountEmail),
]);
