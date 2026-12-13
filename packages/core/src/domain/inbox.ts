import { createDb } from "@opportunity-os/db";
import { auditLogs, followUpTasks, messages, opportunities, people, replies, sequences, suppressionList, threads } from "@opportunity-os/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { extractedReplySchema, quarantineReply } from "../security/quarantine";
import { lockOpportunityWorkspace } from "./opportunity-reconciliation";
import { parseDraftMetadata } from "./outreach-policy";

export const replyInputSchema = z.strictObject({
  body: z.string().trim().min(1).max(12_000),
  classification: extractedReplySchema.shape.classification.optional(),
});

export class InboxError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const acceptedOutreach = ["sent", "pending_delivery", "send_uncertain", "bounced"] as const;
const unsentStates = ["draft", "qa_failed", "approved", "scheduled"] as const;
const activeTasks = ["pending", "open"] as const;
const dueDays = [3, 7, 14] as const;
const dayMs = 24 * 60 * 60 * 1000;

async function readOutbound(workspaceId: string) {
  return createDb().select({
    id: messages.id, subject: messages.subject, status: messages.status, sentAt: messages.sentAt,
    threadId: threads.id, provider: threads.provider, sequenceId: sequences.id, sequenceStatus: sequences.status,
    opportunityId: sequences.opportunityId, opportunityTitle: opportunities.title, personName: people.fullName,
  }).from(messages)
    .innerJoin(threads, and(eq(threads.id, messages.threadId), eq(threads.workspaceId, workspaceId)))
    .innerJoin(sequences, and(eq(sequences.id, messages.sequenceId), eq(sequences.workspaceId, workspaceId)))
    .innerJoin(opportunities, and(eq(opportunities.id, sequences.opportunityId), eq(opportunities.workspaceId, workspaceId)))
    .innerJoin(people, and(eq(people.id, sequences.personId), eq(people.workspaceId, workspaceId)))
    .where(and(eq(messages.workspaceId, workspaceId), eq(messages.direction, "outbound"), inArray(messages.status, acceptedOutreach)))
    .orderBy(desc(messages.sentAt), desc(messages.createdAt)).limit(100);
}

export async function readInbox({ workspaceId }: LocalActor) {
  const outbound = await readOutbound(workspaceId);
  if (!outbound.length) return { outbound, replies: [] };
  const recorded = await createDb().select({
    id: replies.id, threadId: replies.threadId, classification: replies.classification,
    confidence: replies.confidence, receivedAt: replies.receivedAt,
  }).from(replies).where(and(eq(replies.workspaceId, workspaceId),
    inArray(replies.threadId, outbound.map(({ threadId }) => threadId)))).orderBy(desc(replies.receivedAt)).limit(200);
  return { outbound, replies: recorded };
}

export async function recordOutreachReply(actor: LocalActor, messageId: string, raw: z.infer<typeof replyInputSchema>) {
  const input = replyInputSchema.parse(raw);
  const extracted = quarantineReply(input.body);
  const safetyEvent = extracted.classification === "bounce" || extracted.classification === "unsubscribe";
  const classification = safetyEvent ? extracted.classification : input.classification ?? extracted.classification;
  const confidence = !safetyEvent && input.classification ? 1 : extracted.confidence;
  const requestKey = `reply:${messageId}:${extracted.contentHash}`;
  const { workspaceId } = actor;

  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const [outbound] = await db.select({
      threadId: threads.id, sequenceId: sequences.id, personId: sequences.personId,
      opportunityId: sequences.opportunityId, subject: messages.subject, metadata: messages.claimsJson,
    }).from(messages)
      .innerJoin(threads, and(eq(threads.id, messages.threadId), eq(threads.workspaceId, workspaceId)))
      .innerJoin(sequences, and(eq(sequences.id, messages.sequenceId), eq(sequences.workspaceId, workspaceId),
        eq(threads.sequenceId, sequences.id), eq(threads.personId, sequences.personId)))
      .where(and(eq(messages.id, messageId), eq(messages.workspaceId, workspaceId),
        eq(messages.direction, "outbound"), inArray(messages.status, acceptedOutreach)));
    if (!outbound) throw new InboxError("Outreach thread not found.", 404);
    const recorded = await db.insert(messages).values({
      workspaceId, threadId: outbound.threadId, sequenceId: outbound.sequenceId,
      idempotencyKey: requestKey, direction: "inbound", status: "sent",
      subject: outbound.subject, bodyText: "",
    }).onConflictDoNothing().returning({ id: messages.id });
    const incoming = recorded[0];
    if (!incoming) {
      const [prior] = await db.select({ id: replies.id, classification: replies.classification })
        .from(replies).innerJoin(messages, eq(messages.id, replies.messageId))
        .where(and(eq(replies.workspaceId, workspaceId), eq(messages.workspaceId, workspaceId),
          eq(messages.idempotencyKey, requestKey)));
      if (prior) return prior;
      throw new Error("The recorded reply could not be located");
    }

    const [reply] = await db.insert(replies).values({
      workspaceId, threadId: outbound.threadId, messageId: incoming.id, classification, confidence, receivedAt: new Date(),
    }).returning({ id: replies.id, classification: replies.classification });
    await db.update(sequences).set({ status: "stopped", nextRunAt: null })
      .where(and(eq(sequences.workspaceId, workspaceId), eq(sequences.id, outbound.sequenceId)));
    await db.update(messages).set({ status: "cancelled", scheduledAt: null })
      .where(and(eq(messages.workspaceId, workspaceId), eq(messages.sequenceId, outbound.sequenceId),
        eq(messages.direction, "outbound"), inArray(messages.status, unsentStates)));
    await db.update(followUpTasks).set({ status: "cancelled" })
      .where(and(eq(followUpTasks.workspaceId, workspaceId), eq(followUpTasks.threadId, outbound.threadId),
        inArray(followUpTasks.status, activeTasks)));
    if (classification === "bounce" || classification === "unsubscribe") {
      const reason = classification === "bounce" ? "bounced" : "opted_out";
      await db.insert(suppressionList).values({
        workspaceId, scope: "person", personId: outbound.personId, reason, source: "recorded_reply",
      }).onConflictDoNothing();
      const email = parseDraftMetadata(outbound.metadata)?.recipient_email;
      if (email) await db.insert(suppressionList).values({
        workspaceId, scope: "email", emailOrDomain: email, reason, source: "recorded_reply",
      }).onConflictDoNothing();
      if (classification === "bounce") {
        await db.update(messages).set({ status: "bounced" })
          .where(and(eq(messages.workspaceId, workspaceId), eq(messages.id, messageId)));
      }
    } else {
      await db.update(opportunities).set({ pipelineStage: "replied" })
        .where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, outbound.opportunityId),
          inArray(opportunities.pipelineStage, ["new", "researching", "ready", "contacted"])));
    }
    if (!reply) throw new Error("The reply could not be saved");
    await db.insert(auditLogs).values({
      workspaceId, actorType: "user", actorUserId: actor.userId, entityType: "reply", entityId: reply.id,
      action: "reply.recorded", metadataJson: { classification, sequenceId: outbound.sequenceId },
    });
    return reply;
  });
}

export async function createFollowUpReminders(actor: LocalActor, messageId: string) {
  const { workspaceId } = actor;
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const [outbound] = await db.select({
      threadId: threads.id, sequenceStatus: sequences.status, personId: people.id, sentAt: messages.sentAt,
    }).from(messages)
      .innerJoin(threads, and(eq(threads.id, messages.threadId), eq(threads.workspaceId, workspaceId)))
      .innerJoin(sequences, and(eq(sequences.id, messages.sequenceId), eq(sequences.workspaceId, workspaceId)))
      .innerJoin(people, and(eq(people.id, sequences.personId), eq(people.workspaceId, workspaceId)))
      .where(and(eq(messages.id, messageId), eq(messages.workspaceId, workspaceId),
        eq(messages.direction, "outbound"), eq(messages.status, "sent")));
    if (!outbound?.sentAt) throw new InboxError("A delivered message is required for reminders.", 409);
    if (outbound.sequenceStatus === "stopped") throw new InboxError("This conversation has stopped.", 409);
    const [reply] = await db.select({ id: replies.id }).from(replies)
      .where(and(eq(replies.workspaceId, workspaceId), eq(replies.threadId, outbound.threadId))).limit(1);
    const [suppression] = await db.select({ id: suppressionList.id }).from(suppressionList)
      .where(and(eq(suppressionList.workspaceId, workspaceId), eq(suppressionList.personId, outbound.personId))).limit(1);
    if (reply || suppression) throw new InboxError("This conversation has stopped.", 409);
    const [existing] = await db.select({ count: sql<number>`count(*)::int` }).from(followUpTasks)
      .where(and(eq(followUpTasks.workspaceId, workspaceId), eq(followUpTasks.threadId, outbound.threadId),
        inArray(followUpTasks.actionType, dueDays.map((day) => `day_${day}`))));
    if (existing?.count) return { created: 0 };
    const sentAt = outbound.sentAt.getTime();
    await db.insert(followUpTasks).values(dueDays.map((day) => ({
      workspaceId, threadId: outbound.threadId, personId: outbound.personId,
      actionType: `day_${day}`, status: "pending", dueAt: new Date(sentAt + day * dayMs),
      note: `Review outreach on day ${day}.`,
    })));
    return { created: dueDays.length };
  });
}

export async function completeFollowUpReminder({ workspaceId }: LocalActor, id: string) {
  const [updated] = await createDb().update(followUpTasks).set({ status: "completed" })
    .where(and(eq(followUpTasks.id, id), eq(followUpTasks.workspaceId, workspaceId), inArray(followUpTasks.status, activeTasks)))
    .returning({ id: followUpTasks.id });
  if (!updated) throw new InboxError("Active reminder not found.", 404);
  return updated;
}

export async function readSequenceReminders(actor: LocalActor) {
  const outbound = await readOutbound(actor.workspaceId);
  if (!outbound.length) return { outbound, reminders: [] };
  const reminders = await createDb().select({
    id: followUpTasks.id, threadId: followUpTasks.threadId, status: followUpTasks.status,
    dueAt: followUpTasks.dueAt, note: followUpTasks.note,
  }).from(followUpTasks).where(and(eq(followUpTasks.workspaceId, actor.workspaceId),
    inArray(followUpTasks.threadId, outbound.map(({ threadId }) => threadId)))).orderBy(followUpTasks.dueAt);
  return { outbound, reminders };
}
