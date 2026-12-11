import { sql } from "drizzle-orm";
import { integer, jsonb, pgEnum, pgTable, real, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users, workspaceColumns } from "./auth.ts";
import { opportunities, people } from "./entities.ts";
import { personDossiers } from "./intelligence.ts";

export const messageDirectionEnum = pgEnum("message_direction", ["outbound", "inbound"]);
export const messageStatusEnum = pgEnum("message_status", [
  "draft", "qa_failed", "approved", "scheduled", "sending", "pending_delivery", "send_uncertain", "sent",
  "bounced", "failed", "cancelled",
]);
export const replyClassificationEnum = pgEnum("reply_classification", [
  "positive", "referral", "not_now", "not_interested", "ooo", "bounce", "unsubscribe", "unknown",
]);
export const suppressionScopeEnum = pgEnum("suppression_scope", ["email", "domain", "person"]);
export const suppressionReasonEnum = pgEnum("suppression_reason", ["bounced", "opted_out", "do_not_contact", "bad_email"]);

export const sequences = pgTable("sequences", {
  ...workspaceColumns(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id),
  personId: uuid("person_id").notNull().references(() => people.id),
  dossierId: uuid("dossier_id").notNull().references(() => personDossiers.id),
  status: text("status").notNull(),
  stepsJson: jsonb("steps_json").notNull().default([]),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }),
});

export const threads = pgTable("threads", {
  ...workspaceColumns(),
  provider: text("provider").notNull(),
  providerThreadId: text("provider_thread_id").notNull(),
  sequenceId: uuid("sequence_id").references(() => sequences.id),
  personId: uuid("person_id").notNull().references(() => people.id),
  subject: text("subject").notNull(),
}, (table) => [
  unique("threads_workspace_provider_thread_unique").on(table.workspaceId, table.provider, table.providerThreadId),
]);

export const messages = pgTable("messages", {
  ...workspaceColumns(),
  threadId: uuid("thread_id").references(() => threads.id),
  sequenceId: uuid("sequence_id").references(() => sequences.id),
  dossierId: uuid("dossier_id").references(() => personDossiers.id),
  dossierVersion: integer("dossier_version"),
  draftVersion: integer("draft_version").notNull().default(1),
  variantLabel: text("variant_label"),
  direction: messageDirectionEnum("direction").notNull(),
  status: messageStatusEnum("status").notNull().default("draft"),
  idempotencyKey: text("idempotency_key"),
  approvedByUserId: uuid("approved_by_user_id").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  sendAttempts: integer("send_attempts").notNull().default(0),
  subject: text("subject").notNull(),
  bodyText: text("body_text").notNull(),
  claimsJson: jsonb("claims_json").notNull().default([]),
  hooksUsedJson: jsonb("hooks_used_json").notNull().default([]),
  providerMessageId: text("provider_message_id"),
  providerThreadId: text("provider_thread_id"),
  rfcMessageId: text("rfc_message_id"),
  inReplyTo: text("in_reply_to"),
  referencesHeader: text("references_header"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (table) => [unique("messages_workspace_idempotency_unique").on(table.workspaceId, table.idempotencyKey)]);

export const replies = pgTable("replies", {
  ...workspaceColumns(),
  threadId: uuid("thread_id").notNull().references(() => threads.id),
  messageId: uuid("message_id").notNull().references(() => messages.id),
  classification: replyClassificationEnum("classification").notNull().default("unknown"),
  confidence: real("confidence").notNull().default(0),
  summary: text("summary"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
});

export const followUpTasks = pgTable("follow_up_tasks", {
  ...workspaceColumns(),
  threadId: uuid("thread_id").notNull().references(() => threads.id),
  personId: uuid("person_id").notNull().references(() => people.id),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  status: text("status").notNull(),
  actionType: text("action_type").notNull(),
  note: text("note"),
});

export const suppressionList = pgTable("suppression_list", {
  ...workspaceColumns(),
  scope: suppressionScopeEnum("scope").notNull(),
  emailOrDomain: text("email_or_domain"),
  personId: uuid("person_id").references(() => people.id),
  reason: suppressionReasonEnum("reason").notNull(),
  source: text("source").notNull(),
}, (table) => [
  uniqueIndex("suppression_list_email_or_domain_unique").on(table.workspaceId, table.emailOrDomain)
    .where(sql`${table.emailOrDomain} is not null`),
  uniqueIndex("suppression_list_person_unique").on(table.workspaceId, table.personId)
    .where(sql`${table.personId} is not null`),
]);
