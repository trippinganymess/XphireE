import { createDb } from "@opportunity-os/db";
import { agentRuns, auditLogs, companies, followUpTasks, messages, people, personDossiers, sequences, suppressionList, threads } from "@opportunity-os/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { LocalActor } from "../auth/local-owner";
import { lockOpportunityWorkspace } from "./opportunity-reconciliation";

export async function readWorkspaceActivity({ workspaceId }: LocalActor) {
  const db = createDb();
  const [activity, runs] = await Promise.all([
    db.select({ id: auditLogs.id, actorType: auditLogs.actorType, action: auditLogs.action,
      entityType: auditLogs.entityType, createdAt: auditLogs.createdAt,
    }).from(auditLogs).where(eq(auditLogs.workspaceId, workspaceId)).orderBy(desc(auditLogs.createdAt)).limit(50),
    db.select({ id: agentRuns.id, role: agentRuns.agentRole, model: agentRuns.model, step: agentRuns.stepName,
      promptVersion: agentRuns.promptVersion, status: agentRuns.status, startedAt: agentRuns.startedAt,
      tokensIn: agentRuns.tokensIn, tokensOut: agentRuns.tokensOut, latencyMs: agentRuns.latencyMs,
    }).from(agentRuns).where(eq(agentRuns.workspaceId, workspaceId)).orderBy(desc(agentRuns.startedAt)).limit(50),
  ]);
  return { activity, runs };
}

export async function readWorkspaceContacts({ workspaceId }: LocalActor) {
  const db = createDb();
  const result = await db.select({
    id: people.id, name: people.fullName, title: people.title, company: companies.name,
    suppressed: suppressionList.id, updatedAt: people.updatedAt,
  }).from(people)
    .leftJoin(companies, and(eq(companies.id, people.companyId), eq(companies.workspaceId, workspaceId)))
    .leftJoin(suppressionList, and(eq(suppressionList.personId, people.id),
      eq(suppressionList.scope, "person"), eq(suppressionList.workspaceId, workspaceId)))
    .where(eq(people.workspaceId, workspaceId)).orderBy(desc(people.updatedAt)).limit(100);
  if (!result.length) return [];
  const dossiers = await db.selectDistinctOn([personDossiers.personId], {
    personId: personDossiers.personId, opportunityId: personDossiers.opportunityId,
    expiresAt: personDossiers.expiresAt, sendGateReady: personDossiers.sendGateReady,
  }).from(personDossiers).where(and(eq(personDossiers.workspaceId, workspaceId),
    inArray(personDossiers.personId, result.map(({ id }) => id))))
    .orderBy(personDossiers.personId, desc(personDossiers.generatedAt), desc(personDossiers.version));
  const byPerson = new Map(dossiers.map((dossier) => [dossier.personId, dossier]));
  return result.map((contact) => ({ ...contact, dossier: byPerson.get(contact.id) ?? null }));
}

export async function suppressWorkspaceContact(actor: LocalActor, personId: string) {
  const { workspaceId } = actor;
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const [person] = await db.select({ id: people.id }).from(people)
      .where(and(eq(people.id, personId), eq(people.workspaceId, workspaceId)));
    if (!person) return false;
    const [insert] = await db.insert(suppressionList).values({
      workspaceId, scope: "person", personId, reason: "do_not_contact", source: "workspace_owner",
    }).onConflictDoNothing().returning({ id: suppressionList.id });
    const relevant = await db.update(sequences).set({ status: "stopped", nextRunAt: null })
      .where(and(eq(sequences.workspaceId, workspaceId), eq(sequences.personId, personId)))
      .returning({ id: sequences.id });
    if (relevant.length) {
      await db.update(messages).set({ status: "cancelled", scheduledAt: null }).where(and(
        eq(messages.workspaceId, workspaceId), eq(messages.direction, "outbound"),
        inArray(messages.sequenceId, relevant.map(({ id }) => id)),
        inArray(messages.status, ["draft", "qa_failed", "approved", "scheduled"])));
    }
    const conversationIds = db.select({ id: threads.id }).from(threads)
      .where(and(eq(threads.workspaceId, workspaceId), eq(threads.personId, personId)));
    await db.update(followUpTasks).set({ status: "cancelled" }).where(and(
      eq(followUpTasks.workspaceId, workspaceId), inArray(followUpTasks.threadId, conversationIds),
      inArray(followUpTasks.status, ["open", "pending"])));
    if (insert) await db.insert(auditLogs).values({
      workspaceId, actorType: "user", actorUserId: actor.userId, entityType: "person", entityId: personId,
      action: "person.suppressed",
    });
    return true;
  });
}
