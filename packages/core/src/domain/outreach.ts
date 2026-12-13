import { createHash } from "node:crypto";
import { createDb } from "@opportunity-os/db";
import {
  auditLogs,
  companies,
  contactPoints,
  evidence,
  messages,
  opportunities,
  people,
  personDossiers,
  sequences,
  suppressionList,
  threads,
  userProfiles,
  workspaceSettings,
  type DossierFact,
  type PersonDossier
} from "@opportunity-os/db/schema";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { loadConfig } from "../config";
import { lockOpportunityWorkspace, type ReconciliationTx } from "./opportunity-reconciliation";
import {
  EMAIL_PATTERN,
  OUTREACH_DRAFT_SCHEMA_VERSION,
  composeGroundedDraft,
  draftContentHash,
  emailDomain,
  evaluateDraftQa,
  isGenericEmailAddress,
  normalizeEmail,
  parseDraftMetadata,
  parseHooksUsed,
  type EvidenceRecord,
  type GroundedHook,
  type OutreachDraftMetadata,
  type SenderProfile
} from "./outreach-policy";

const OUTREACH_STEP = 1;
const OUTREACH_VARIANT = "grounded-v1";
const COUNTED_SEND_STATUSES = ["sending", "pending_delivery", "send_uncertain", "sent", "bounced"] as const;

export class OutreachError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string = "outreach_error"
  ) {
    super(message);
    this.name = "OutreachError";
  }
}

export { OutreachError as OutreachDraftError };

export interface OpportunityDraftView {
  id: string;
  opportunityId: string;
  personId: string;
  sequenceId: string;
  threadId: string | null;
  dossierId: string;
  dossierVersion: number;
  draftVersion: number;
  status: typeof messages.$inferSelect.status;
  subject: string;
  bodyText: string;
  recipientEmail: string | null;
  recipientDomain: string | null;
  claims: DossierFact[];
  hooksUsed: GroundedHook[];
  qa: OutreachDraftMetadata["qa"] | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  provider: string | null;
  providerMessageId: string | null;
  providerThreadId: string | null;
  rfcMessageId: string | null;
  sendAttempts: number;
  createdAt: string;
  updatedAt: string;
  idempotent?: boolean;
}

type MessageRow = typeof messages.$inferSelect;
type DossierRow = typeof personDossiers.$inferSelect;
type ContactRow = typeof contactPoints.$inferSelect;
type PersonRow = typeof people.$inferSelect;

interface OpportunityContext {
  id: string;
  title: string;
  companyId: string;
  companyName: string;
  companyDomain: string;
}

interface DraftGateContext {
  metadata: OutreachDraftMetadata;
  hooks: GroundedHook[];
  dossier: DossierRow;
  dossierData: PersonDossier;
  person: PersonRow;
  opportunity: OpportunityContext;
  profile: SenderProfile;
  contact: ContactRow;
  evidenceById: Map<string, EvidenceRecord>;
}

export async function createOpportunityDraft(
  actor: LocalActor,
  opportunityId: string,
  dossierId: string
): Promise<OpportunityDraftView> {
  assertUuid(opportunityId, "Opportunity");
  assertUuid(dossierId, "Dossier");
  const now = new Date();

  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, actor.workspaceId);

    const opportunity = await loadOpportunity(db, actor.workspaceId, opportunityId);
    const dossier = await loadDossier(db, actor.workspaceId, opportunityId, dossierId);
    const newest = await newestDossier(db, actor.workspaceId, dossier.personId, opportunityId);
    if (!newest || newest.id !== dossier.id || newest.version !== dossier.version) {
      throw new OutreachError(
        "A newer dossier version is available. Reload the opportunity and draft again.",
        409,
        "stale_dossier"
      );
    }

    const person = await loadPerson(db, actor.workspaceId, dossier.personId);
    if (person.companyId && person.companyId !== opportunity.companyId) {
      throw new OutreachError("The dossier person is not attached to this opportunity's company.", 422, "wrong_person");
    }
    const settings = await loadSettings(db, actor.workspaceId);
    const threshold = settings?.dossierCompletenessThreshold ?? loadConfig().DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD;
    const dossierData = assertDossierUsable(dossier, threshold, now);

    const contacts = await loadEmailContacts(db, actor.workspaceId, person.id);
    const contact = contacts.find((candidate) => isEligibleContact(candidate) && dossierConfirmsEmail(dossierData, candidate.valueNormalized, now));
    if (!contact) {
      throw new OutreachError(
        "No usable, verified, non-generic email contact is available for this person.",
        422,
        "no_usable_contact"
      );
    }
    await assertNotSuppressed(db, actor.workspaceId, person.id, contact.valueNormalized, opportunity.companyDomain);

    const profile = await loadSenderProfile(db, actor);
    const hookEvidenceIds = dossierData.personalization_hooks.map(({ fact }) => fact.evidence_id);
    const evidenceById = await loadEvidenceMap(db, actor.workspaceId, hookEvidenceIds, opportunity, person.id);
    const copy = composeGroundedDraft({
      dossier: dossierData,
      profile,
      companyName: opportunity.companyName,
      opportunityTitle: opportunity.title,
      recipientEmail: contact.valueNormalized,
      evidenceById,
      now
    });
    if (!copy.ok) {
      throw new OutreachError(copy.blockers.join(" "), 422, "grounding_failed");
    }

    const recipientDomain = emailDomain(contact.valueNormalized);
    if (!recipientDomain) {
      throw new OutreachError("The selected recipient email has no usable domain.", 422, "invalid_recipient");
    }
    const sequence = await ensureSequence(db, actor.workspaceId, opportunity.id, person.id, dossier.id);
    if (sequence.status === "stopped") throw new OutreachError("This sequence has stopped.", 409, "sequence_stopped");
    const idempotencyKey = logicalIdempotencyKey(actor.workspaceId, opportunity.id, person.id, sequence.id);
    const [existing] = await db.select().from(messages).where(and(
      eq(messages.workspaceId, actor.workspaceId), eq(messages.idempotencyKey, idempotencyKey),
    )).limit(1);
    if (existing) {
      const saved = parseDraftMetadata(existing.claimsJson);
      const usedHooks = parseHooksUsed(existing.hooksUsedJson);
      if (!saved || !usedHooks) throw new OutreachError("The existing draft metadata is invalid.", 409, "invalid_draft");
      const reusable = existing.dossierId === dossier.id && existing.subject === copy.subject &&
        existing.bodyText === copy.bodyText && saved.recipient_email === contact.valueNormalized;
      if (reusable || !["draft", "approved", "qa_failed", "scheduled"].includes(existing.status)) {
        return draftView(existing, saved, usedHooks, { idempotent: true });
      }
    }
    const draftVersion = existing ? existing.draftVersion + 1 : 1;
    const contentSha256 = draftContentHash({
      subject: copy.subject,
      bodyText: copy.bodyText,
      recipientEmail: contact.valueNormalized,
      contactPointId: contact.id,
      personId: person.id,
      opportunityId: opportunity.id,
      dossierId: dossier.id,
      dossierVersion: dossier.version,
      draftVersion,
      hooks: copy.hooks,
      claims: copy.claims
    });
    const baseMetadata: OutreachDraftMetadata = {
      schema_version: OUTREACH_DRAFT_SCHEMA_VERSION,
      recipient_email: contact.valueNormalized,
      recipient_domain: recipientDomain,
      contact_point_id: contact.id,
      person_id: person.id,
      opportunity_id: opportunity.id,
      dossier_id: dossier.id,
      dossier_version: dossier.version,
      draft_version: draftVersion,
      sender_profile_user_id: actor.userId,
      content_sha256: contentSha256,
      qa: {
        passed: true,
        subject_words: copy.subjectWords,
        body_words: copy.bodyWords,
        checks: {}
      },
      claims: copy.claims
    };
    const qa = evaluateDraftQa({
      subject: copy.subject,
      bodyText: copy.bodyText,
      metadata: baseMetadata,
      hooks: copy.hooks,
      dossier: dossierData,
      dossierVersion: dossier.version,
      dossierExpiresAt: dossier.expiresAt,
      completenessThreshold: threshold,
      expectedProfileUserId: actor.userId,
      messageDraftVersion: draftVersion,
      evidenceById,
      now
    });
    if (!qa.passed) {
      throw new OutreachError(`Draft QA failed. ${qa.blockers.join(" ")}`, 422, "qa_failed");
    }
    const metadata: OutreachDraftMetadata = {
      ...baseMetadata,
      qa: {
        passed: true,
        subject_words: qa.subjectWords,
        body_words: qa.bodyWords,
        checks: Object.fromEntries(Object.entries(qa.checks))
      }
    };

    const draftValues = {
      sequenceId: sequence.id,
      dossierId: dossier.id,
      dossierVersion: dossier.version,
      draftVersion,
      variantLabel: OUTREACH_VARIANT,
      status: "draft" as const,
      subject: copy.subject,
      bodyText: copy.bodyText,
      claimsJson: metadata,
      hooksUsedJson: copy.hooks,
    };
    const [created] = existing
      ? await db.update(messages).set({ ...draftValues, approvedByUserId: null, approvedAt: null, scheduledAt: null })
        .where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, existing.id))).returning()
      : await db.insert(messages).values({
        ...draftValues, workspaceId: actor.workspaceId, direction: "outbound", idempotencyKey,
      }).returning();
    if (!created) {
      throw new OutreachError("The draft could not be saved.", 409, "draft_conflict");
    }
    if (existing) await db.update(sequences).set({ dossierId: dossier.id, status: "drafting", nextRunAt: null })
      .where(and(eq(sequences.workspaceId, actor.workspaceId), eq(sequences.id, sequence.id)));

    await auditDraft(db, actor, created.id, existing ? "outreach.draft_regenerated" : "outreach.draft_created", {
      opportunity_id: opportunity.id,
      dossier_id: dossier.id,
      dossier_version: dossier.version,
      draft_version: draftVersion,
      recipient_email: contact.valueNormalized
    });
    return draftView(created, metadata, copy.hooks, { provider: null });
  });
}

export async function listOpportunityDrafts(
  actor: LocalActor,
  opportunityId: string
): Promise<OpportunityDraftView[]> {
  assertUuid(opportunityId, "Opportunity");
  const db = createDb();
  const [opportunity] = await db.select({ id: opportunities.id }).from(opportunities)
    .where(and(eq(opportunities.workspaceId, actor.workspaceId), eq(opportunities.id, opportunityId)))
    .limit(1);
  if (!opportunity) throw new OutreachError("Opportunity not found.", 404, "not_found");

  const rows = await db.select({
    message: messages,
    threadProvider: threads.provider
  }).from(messages)
    .innerJoin(sequences, and(
      eq(sequences.id, messages.sequenceId),
      eq(sequences.workspaceId, actor.workspaceId)
    ))
    .leftJoin(threads, and(
      eq(threads.id, messages.threadId),
      eq(threads.workspaceId, actor.workspaceId)
    ))
    .where(and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.direction, "outbound"),
      eq(sequences.opportunityId, opportunityId)
    ))
    .orderBy(desc(messages.createdAt), desc(messages.id));

  return rows.flatMap(({ message, threadProvider }) => {
    if (!message.dossierId || message.dossierVersion === null) return [];
    const metadata = parseDraftMetadata(message.claimsJson);
    const hooks = parseHooksUsed(message.hooksUsedJson) ?? [];
    return [draftView(message, metadata, hooks, {
      provider: threadProvider ?? metadata?.delivery?.provider ?? null
    })];
  });
}

export async function approveOpportunityDraft(
  actor: LocalActor,
  messageId: string,
  expectedDraftVersion: number,
): Promise<OpportunityDraftView> {
  assertUuid(messageId, "Draft");
  const now = new Date();

  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, actor.workspaceId);
    const [message] = await db.select().from(messages).where(and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.id, messageId)
    )).for("update").limit(1);
    if (!message) throw new OutreachError("Draft not found.", 404, "not_found");
    if (message.direction !== "outbound") {
      throw new OutreachError("Only outbound drafts can be approved.", 409, "wrong_direction");
    }
    if (message.draftVersion !== expectedDraftVersion) {
      throw new OutreachError("The draft changed. Review the new version before approving it.", 409, "draft_conflict");
    }

    const context = await loadDraftGateContext(db, actor, message);
    if (message.status === "approved") {
      assertApprovalMatches(context.metadata, message);
      return draftView(message, context.metadata, context.hooks, {
        provider: context.metadata.delivery?.provider ?? null,
        idempotent: true
      });
    }
    if (message.status !== "draft") {
      throw new OutreachError(`Draft status ${message.status} cannot be approved.`, 409, "wrong_status");
    }

    const approvedMetadata: OutreachDraftMetadata = {
      ...context.metadata,
      approval: {
        approved_by_user_id: actor.userId,
        approved_at: now.toISOString(),
        dossier_id: context.dossier.id,
        dossier_version: context.dossier.version,
        draft_version: message.draftVersion,
        recipient_email: context.metadata.recipient_email
      }
    };
    const [approved] = await db.update(messages).set({
      status: "approved",
      approvedByUserId: actor.userId,
      approvedAt: now,
      claimsJson: approvedMetadata
    }).where(and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.id, message.id),
      eq(messages.status, "draft"),
      eq(messages.draftVersion, message.draftVersion)
    )).returning();
    if (!approved) {
      throw new OutreachError("The draft changed before it could be approved.", 409, "draft_conflict");
    }

    await auditDraft(db, actor, approved.id, "outreach.draft_approved", {
      dossier_id: context.dossier.id,
      dossier_version: context.dossier.version,
      draft_version: approved.draftVersion,
      recipient_email: context.metadata.recipient_email
    });
    return draftView(approved, approvedMetadata, context.hooks, {
      provider: null
    });
  });
}

export async function deliverMockDraft(
  actor: LocalActor,
  messageId: string
): Promise<OpportunityDraftView> {
  assertUuid(messageId, "Draft");
  const now = new Date();

  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, actor.workspaceId);
    const [message] = await db.select().from(messages).where(and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.id, messageId)
    )).for("update").limit(1);
    if (!message) throw new OutreachError("Draft not found.", 404, "not_found");
    if (message.direction !== "outbound") {
      throw new OutreachError("Only outbound drafts can be delivered.", 409, "wrong_direction");
    }

    if (message.status === "sent") {
      const metadata = parseDraftMetadata(message.claimsJson);
      const hooks = parseHooksUsed(message.hooksUsedJson);
      if (!metadata || !hooks || metadata.delivery?.provider !== "mock") {
        throw new OutreachError("The delivered message is not a valid mock delivery.", 409, "invalid_delivery");
      }
      return draftView(message, metadata, hooks, { provider: "mock", idempotent: true });
    }
    if (message.status !== "approved" && message.status !== "scheduled") {
      throw new OutreachError(`Draft status ${message.status} cannot be delivered.`, 409, "wrong_status");
    }

    const [settings] = await db.select().from(workspaceSettings).where(
      eq(workspaceSettings.workspaceId, actor.workspaceId)
    ).for("update");
    const context = await loadDraftGateContext(db, actor, message);
    assertApprovalMatches(context.metadata, message);

    const dailyCap = settings?.dailySendCap ?? loadConfig().DEFAULT_DAILY_SEND_CAP;
    const sentToday = await countSendsToday(db, actor.workspaceId, context.profile.timezone);
    if (sentToday >= dailyCap) {
      throw new OutreachError(
        `The configured daily send cap (${dailyCap}) has been reached.`,
        429,
        "daily_cap_reached"
      );
    }

    const [claimed] = await db.update(messages).set({
      status: "sending",
      claimedAt: now,
      sendAttempts: sql`${messages.sendAttempts} + 1`
    }).where(and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.id, message.id),
      inArray(messages.status, ["approved", "scheduled"])
    )).returning();
    if (!claimed) {
      throw new OutreachError("The draft was claimed by another delivery attempt.", 409, "delivery_conflict");
    }

    const providerThreadId = `mock-${claimed.id}`;
    let thread = (await db.select().from(threads).where(and(
      eq(threads.workspaceId, actor.workspaceId),
      eq(threads.provider, "mock"),
      eq(threads.providerThreadId, providerThreadId)
    )).limit(1))[0];
    if (!thread) {
      const [inserted] = await db.insert(threads).values({
        workspaceId: actor.workspaceId,
        provider: "mock",
        providerThreadId,
        sequenceId: claimed.sequenceId,
        personId: context.person.id,
        subject: claimed.subject
      }).onConflictDoNothing({
        target: [threads.workspaceId, threads.provider, threads.providerThreadId]
      }).returning();
      thread = inserted ?? (await db.select().from(threads).where(and(
        eq(threads.workspaceId, actor.workspaceId),
        eq(threads.provider, "mock"),
        eq(threads.providerThreadId, providerThreadId)
      )).limit(1))[0];
    }
    if (!thread) {
      throw new OutreachError("The mock thread could not be created.", 500, "thread_failed");
    }

    const providerMessageId = `mock-${claimed.id}`;
    const rfcMessageId = `<${providerMessageId}@opportunity.local>`;
    const deliveredMetadata: OutreachDraftMetadata = {
      ...context.metadata,
      delivery: {
        provider: "mock",
        provider_message_id: providerMessageId,
        provider_thread_id: providerThreadId,
        thread_id: thread.id,
        delivered_at: now.toISOString()
      }
    };
    const [sent] = await db.update(messages).set({
      status: "sent",
      sentAt: now,
      threadId: thread.id,
      providerMessageId,
      providerThreadId,
      rfcMessageId,
      claimsJson: deliveredMetadata
    }).where(and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.id, claimed.id),
      eq(messages.status, "sending")
    )).returning();
    if (!sent) {
      throw new OutreachError("The mock delivery could not be committed.", 500, "delivery_failed");
    }

    if (sent.sequenceId) {
      await db.update(sequences).set({ status: "active", nextRunAt: null }).where(and(
        eq(sequences.workspaceId, actor.workspaceId),
        eq(sequences.id, sent.sequenceId),
        eq(sequences.status, "drafting")
      ));
    }
    await db.update(opportunities).set({ pipelineStage: "contacted" }).where(and(
      eq(opportunities.workspaceId, actor.workspaceId), eq(opportunities.id, context.opportunity.id),
      inArray(opportunities.pipelineStage, ["new", "researching", "ready"]),
    ));
    await auditDraft(db, actor, sent.id, "outreach.mock_delivered", {
      provider: "mock",
      provider_message_id: providerMessageId,
      provider_thread_id: providerThreadId,
      thread_id: thread.id,
      recipient_email: context.metadata.recipient_email
    });
    return draftView(sent, deliveredMetadata, context.hooks, { provider: "mock" });
  });
}

async function loadDraftGateContext(
  db: ReconciliationTx,
  actor: LocalActor,
  message: MessageRow
): Promise<DraftGateContext> {
  if (!message.sequenceId || !message.dossierId || message.dossierVersion === null) {
    throw new OutreachError("The draft is missing its sequence or dossier link.", 409, "invalid_draft");
  }
  const [sequence] = await db.select().from(sequences).where(and(
    eq(sequences.workspaceId, actor.workspaceId),
    eq(sequences.id, message.sequenceId)
  )).limit(1);
  if (!sequence) throw new OutreachError("The draft sequence no longer exists.", 404, "not_found");
  if (sequence.status === "stopped") throw new OutreachError("This sequence has stopped.", 409, "sequence_stopped");

  const opportunity = await loadOpportunity(db, actor.workspaceId, sequence.opportunityId);
  const person = await loadPerson(db, actor.workspaceId, sequence.personId);
  if (person.companyId && person.companyId !== opportunity.companyId) {
    throw new OutreachError("The draft person is not attached to the opportunity's company.", 422, "wrong_person");
  }

  const [dossier] = await db.select().from(personDossiers).where(and(
    eq(personDossiers.workspaceId, actor.workspaceId),
    eq(personDossiers.id, message.dossierId)
  )).limit(1);
  if (!dossier) throw new OutreachError("The draft dossier no longer exists.", 404, "not_found");
  if (dossier.opportunityId !== opportunity.id || dossier.personId !== person.id) {
    throw new OutreachError("The draft dossier is not scoped to this opportunity and person.", 409, "stale_dossier");
  }
  if (message.dossierVersion !== dossier.version) {
    throw new OutreachError("The draft dossier version changed.", 409, "stale_dossier");
  }
  const newest = await newestDossier(db, actor.workspaceId, person.id, opportunity.id);
  if (!newest || newest.id !== dossier.id || newest.version !== dossier.version) {
    throw new OutreachError(
      "A newer dossier version is available. Regenerate the draft before approval or delivery.",
      409,
      "stale_dossier"
    );
  }

  const [settings] = await db.select().from(workspaceSettings).where(
    eq(workspaceSettings.workspaceId, actor.workspaceId)
  ).limit(1);
  const threshold = settings?.dossierCompletenessThreshold ?? loadConfig().DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD;
  const dossierData = assertDossierUsable(dossier, threshold, new Date());
  if (dossierData.person_id !== person.id) {
    throw new OutreachError("The dossier payload belongs to a different person.", 409, "stale_dossier");
  }

  const metadata = parseDraftMetadata(message.claimsJson);
  if (!metadata) {
    throw new OutreachError("The draft metadata is missing or invalid.", 409, "invalid_draft");
  }
  if (
    metadata.person_id !== person.id ||
    metadata.opportunity_id !== opportunity.id ||
    metadata.dossier_id !== dossier.id ||
    metadata.dossier_version !== dossier.version ||
    metadata.draft_version !== message.draftVersion ||
    metadata.sender_profile_user_id !== actor.userId
  ) {
    throw new OutreachError("The draft metadata no longer matches the dossier or actor.", 409, "stale_draft");
  }

  const [contact] = await db.select().from(contactPoints).where(and(
    eq(contactPoints.workspaceId, actor.workspaceId),
    eq(contactPoints.id, metadata.contact_point_id),
    eq(contactPoints.personId, person.id),
    eq(contactPoints.type, "email")
  )).limit(1);
  if (!contact) {
    throw new OutreachError("The preserved recipient contact no longer exists.", 409, "contact_changed");
  }
  if (contact.valueNormalized !== metadata.recipient_email) {
    throw new OutreachError("The preserved recipient email changed after drafting.", 409, "contact_changed");
  }
  if (!isEligibleContact(contact) || !dossierConfirmsEmail(dossierData, contact.valueNormalized, new Date())) {
    throw new OutreachError(
      "The preserved recipient is no longer a usable, verified, non-generic email contact.",
      422,
      "contact_unusable"
    );
  }

  await assertNotSuppressed(
    db,
    actor.workspaceId,
    person.id,
    metadata.recipient_email,
    opportunity.companyDomain
  );

  const profile = await loadSenderProfile(db, actor);
  const hooks = parseHooksUsed(message.hooksUsedJson);
  if (!hooks) {
    throw new OutreachError("The draft hook metadata is missing or invalid.", 409, "invalid_draft");
  }
  const evidenceIds = [...new Set([
    ...hooks.map(({ fact }) => fact.evidence_id),
    ...metadata.claims.map(({ evidence_id }) => evidence_id)
  ])];
  const evidenceById = await loadEvidenceMap(db, actor.workspaceId, evidenceIds, opportunity, person.id);
  const qa = evaluateDraftQa({
    subject: message.subject,
    bodyText: message.bodyText,
    metadata,
    hooks,
    dossier: dossierData,
    dossierVersion: dossier.version,
    dossierExpiresAt: dossier.expiresAt,
    completenessThreshold: threshold,
    expectedProfileUserId: actor.userId,
    messageDraftVersion: message.draftVersion,
    evidenceById
  });
  if (!qa.passed) {
    throw new OutreachError(`Draft QA failed. ${qa.blockers.join(" ")}`, 422, "qa_failed");
  }

  return {
    metadata,
    hooks,
    dossier,
    dossierData,
    person,
    opportunity,
    profile,
    contact,
    evidenceById
  };
}

function assertDossierUsable(
  dossier: DossierRow,
  completenessThreshold: number,
  now: Date
): PersonDossier {
  const data = dossier.dossierJson;
  const blockers = [...new Set([
    ...dossier.sendGateBlockersJson,
    ...data.send_gate.blockers
  ])];
  if (!dossier.sendGateReady || !data.send_gate.ready) {
    blockers.push("The dossier send gate is not ready.");
  }
  if (dossier.expiresAt.getTime() <= now.getTime()) {
    blockers.push("The dossier has expired.");
  }
  if (dossier.completeness < completenessThreshold || data.completeness < completenessThreshold) {
    blockers.push("The dossier is below the configured completeness threshold.");
  }
  if (data.conflicts.some(({ severity }) => severity === "high")) {
    blockers.push("The dossier has an unresolved high-severity conflict.");
  }
  if (data.signals.length && data.signals.every(({ fact }) => Date.parse(fact.expires_at) <= now.getTime())) {
    blockers.push("All primary signals have expired.");
  }
  if (data.person_id !== dossier.personId) {
    blockers.push("The dossier payload does not match its person.");
  }
  if (blockers.length) {
    throw new OutreachError(blockers[0] ?? "The dossier is not ready for outreach.", 422, "dossier_blocked");
  }
  return data;
}

function assertApprovalMatches(metadata: OutreachDraftMetadata, message: MessageRow): void {
  const approval = metadata.approval;
  if (!approval) {
    throw new OutreachError("The draft has not been manually approved.", 409, "not_approved");
  }
  if (
    message.approvedByUserId === null ||
    message.approvedAt === null ||
    approval.approved_by_user_id !== message.approvedByUserId ||
    approval.approved_at !== message.approvedAt.toISOString() ||
    approval.dossier_id !== message.dossierId ||
    approval.dossier_version !== message.dossierVersion ||
    approval.draft_version !== message.draftVersion ||
    approval.recipient_email !== metadata.recipient_email
  ) {
    throw new OutreachError(
      "The recorded approval does not match the exact draft, dossier version, and recipient.",
      409,
      "approval_mismatch"
    );
  }
}

async function loadOpportunity(
  db: ReconciliationTx,
  workspaceId: string,
  opportunityId: string
): Promise<OpportunityContext> {
  const [row] = await db.select({
    id: opportunities.id,
    title: opportunities.title,
    companyId: opportunities.companyId
  }).from(opportunities).where(and(
    eq(opportunities.workspaceId, workspaceId),
    eq(opportunities.id, opportunityId)
  )).limit(1);
  if (!row) throw new OutreachError("Opportunity not found.", 404, "not_found");
  const [company] = await db.select({
    id: companies.id,
    name: companies.name,
    canonicalDomain: companies.canonicalDomain
  }).from(companies).where(and(
    eq(companies.workspaceId, workspaceId),
    eq(companies.id, row.companyId)
  )).limit(1);
  if (!company) throw new OutreachError("Opportunity company not found.", 404, "not_found");
  return {
    id: row.id,
    title: row.title,
    companyId: company.id,
    companyName: company.name,
    companyDomain: company.canonicalDomain
  };
}

async function loadDossier(
  db: ReconciliationTx,
  workspaceId: string,
  opportunityId: string,
  dossierId: string
): Promise<DossierRow> {
  const [row] = await db.select().from(personDossiers).where(and(
    eq(personDossiers.workspaceId, workspaceId),
    eq(personDossiers.id, dossierId),
    eq(personDossiers.opportunityId, opportunityId)
  )).limit(1);
  if (!row) throw new OutreachError("Dossier not found for this opportunity.", 404, "not_found");
  return row;
}

async function newestDossier(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string,
  opportunityId: string
): Promise<DossierRow | null> {
  const [row] = await db.select().from(personDossiers).where(and(
    eq(personDossiers.workspaceId, workspaceId),
    eq(personDossiers.personId, personId),
    eq(personDossiers.opportunityId, opportunityId)
  )).orderBy(desc(personDossiers.version)).limit(1);
  return row ?? null;
}

async function loadPerson(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string
): Promise<PersonRow> {
  const [row] = await db.select().from(people).where(and(
    eq(people.workspaceId, workspaceId),
    eq(people.id, personId)
  )).limit(1);
  if (!row) throw new OutreachError("Dossier person not found.", 404, "not_found");
  return row;
}

async function loadEmailContacts(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string
): Promise<ContactRow[]> {
  return db.select().from(contactPoints).where(and(
    eq(contactPoints.workspaceId, workspaceId),
    eq(contactPoints.personId, personId),
    eq(contactPoints.type, "email")
  ));
}

function dossierConfirmsEmail(dossier: PersonDossier, email: string, now: Date) {
  return dossier.contact_points.some((point) => point.type === "email" && point.usable &&
    point.verification_status === "verified" && point.value === email && Date.parse(point.fact.expires_at) > now.getTime());
}

function isEligibleContact(contact: ContactRow): boolean {
  return contact.type === "email" &&
    contact.isUsable &&
    !contact.isGeneric &&
    contact.verificationStatus === "verified" &&
    EMAIL_PATTERN.test(contact.valueNormalized) &&
    !isGenericEmailAddress(contact.valueNormalized);
}

async function loadSenderProfile(db: ReconciliationTx, actor: LocalActor): Promise<SenderProfile> {
  const [row] = await db.select().from(userProfiles).where(and(
    eq(userProfiles.workspaceId, actor.workspaceId),
    eq(userProfiles.userId, actor.userId)
  )).limit(1);
  if (!row) {
    throw new OutreachError(
      "Complete your sender profile before drafting outreach.",
      409,
      "profile_missing"
    );
  }
  return {
    name: row.name,
    headline: row.headline,
    achievements: row.achievementsJson,
    signature: row.signature,
    complianceFooter: row.complianceFooter,
    timezone: row.timezone
  };
}

async function loadEvidenceMap(
  db: ReconciliationTx,
  workspaceId: string,
  evidenceIds: string[],
  opportunity: OpportunityContext,
  personId: string,
): Promise<Map<string, EvidenceRecord>> {
  if (!evidenceIds.length) return new Map();
  const rows = await db.select({
    id: evidence.id,
    sourceUrl: evidence.sourceUrl,
    claimSummary: evidence.claimSummary,
    retrievedAt: evidence.retrievedAt,
    expiresAt: evidence.expiresAt
  }).from(evidence).where(and(
    eq(evidence.workspaceId, workspaceId),
    inArray(evidence.id, [...new Set(evidenceIds)]),
    or(
      and(eq(evidence.entityType, "person"), eq(evidence.entityId, personId)),
      and(eq(evidence.entityType, "company"), eq(evidence.entityId, opportunity.companyId)),
      and(eq(evidence.entityType, "opportunity"), eq(evidence.entityId, opportunity.id)),
    ),
  ));
  return new Map(rows.map((row) => [row.id, row]));
}

async function loadSettings(
  db: ReconciliationTx,
  workspaceId: string
): Promise<typeof workspaceSettings.$inferSelect | null> {
  const [row] = await db.select().from(workspaceSettings).where(
    eq(workspaceSettings.workspaceId, workspaceId)
  ).limit(1);
  return row ?? null;
}

async function assertNotSuppressed(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string,
  recipientEmail: string,
  companyDomain: string
): Promise<void> {
  const rows = await db.select().from(suppressionList).where(
    eq(suppressionList.workspaceId, workspaceId)
  );
  const email = normalizeEmail(recipientEmail);
  const domain = emailDomain(recipientEmail);
  const company = companyDomain.trim().toLowerCase().replace(/\.$/u, "");
  const match = rows.find((row) => {
    if (row.scope === "person") return row.personId === personId;
    const value = normalizeEmail(row.emailOrDomain ?? "");
    if (!value) return false;
    if (row.scope === "email") return value === email;
    const excludedDomain = value.replace(/^@/, "").replace(/\.$/, "");
    return excludedDomain === domain || excludedDomain === company;
  });
  if (match) {
    throw new OutreachError(
      `The recipient is on the workspace suppression list (${match.scope}).`,
      422,
      "recipient_suppressed"
    );
  }
}

async function ensureSequence(
  db: ReconciliationTx,
  workspaceId: string,
  opportunityId: string,
  personId: string,
  dossierId: string
): Promise<typeof sequences.$inferSelect> {
  const [existing] = await db.select().from(sequences).where(and(
    eq(sequences.workspaceId, workspaceId),
    eq(sequences.opportunityId, opportunityId),
    eq(sequences.personId, personId)
  )).orderBy(asc(sequences.createdAt), asc(sequences.id)).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(sequences).values({
    workspaceId,
    opportunityId,
    personId,
    dossierId,
    status: "drafting",
    stepsJson: [{ day: 0, channel: "email", step: OUTREACH_STEP }],
    nextRunAt: null
  }).returning();
  if (!created) throw new OutreachError("The outreach sequence could not be created.", 500, "sequence_failed");
  return created;
}

function logicalIdempotencyKey(
  workspaceId: string,
  opportunityId: string,
  personId: string,
  sequenceId: string
): string {
  return createHash("sha256").update([
    workspaceId,
    opportunityId,
    personId,
    sequenceId,
    OUTREACH_STEP
  ].join("|")).digest("hex");
}

async function countSendsToday(
  db: ReconciliationTx,
  workspaceId: string,
  timezone: string
): Promise<number> {
  const timeZone = safeTimezone(timezone);
  const [row] = await db.select({
    count: sql<number>`count(*)::int`
  }).from(messages).where(and(
    eq(messages.workspaceId, workspaceId),
    eq(messages.direction, "outbound"),
    inArray(messages.status, [...COUNTED_SEND_STATUSES]),
    sql`${messages.claimedAt} >= date_trunc('day', now() AT TIME ZONE ${timeZone}) AT TIME ZONE ${timeZone}`
  ));
  return row?.count ?? 0;
}

function safeTimezone(value: string): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

function draftView(
  row: MessageRow,
  metadata: OutreachDraftMetadata | null,
  hooks: GroundedHook[],
  options: { provider?: string | null; idempotent?: boolean } = {}
): OpportunityDraftView {
  if (!row.sequenceId || !row.dossierId || row.dossierVersion === null) {
    throw new Error("A draft view requires a sequence, dossier, and dossier version");
  }
  return {
    id: row.id,
    opportunityId: metadata?.opportunity_id ?? "",
    personId: metadata?.person_id ?? "",
    sequenceId: row.sequenceId,
    threadId: row.threadId,
    dossierId: row.dossierId,
    dossierVersion: row.dossierVersion,
    draftVersion: row.draftVersion,
    status: row.status,
    subject: row.subject,
    bodyText: row.bodyText,
    recipientEmail: metadata?.recipient_email ?? null,
    recipientDomain: metadata?.recipient_domain ?? null,
    claims: metadata?.claims ?? [],
    hooksUsed: hooks,
    qa: metadata?.qa ?? null,
    approvedByUserId: row.approvedByUserId,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    provider: options.provider ?? metadata?.delivery?.provider ?? null,
    providerMessageId: row.providerMessageId,
    providerThreadId: row.providerThreadId,
    rfcMessageId: row.rfcMessageId,
    sendAttempts: row.sendAttempts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(options.idempotent === undefined ? {} : { idempotent: options.idempotent })
  };
}

function auditDraft(
  db: ReconciliationTx,
  actor: LocalActor,
  messageId: string,
  action: string,
  metadata: Record<string, unknown>
) {
  return db.insert(auditLogs).values({
    workspaceId: actor.workspaceId,
    actorType: "user",
    actorUserId: actor.userId,
    action,
    entityType: "message",
    entityId: messageId,
    metadataJson: metadata
  });
}

function assertUuid(value: string, label: string): void {
  if (!z.uuid().safeParse(value).success) {
    throw new OutreachError(`${label} not found.`, 404, "not_found");
  }
}
