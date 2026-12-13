import { createHash } from "node:crypto";
import { createDb } from "@opportunity-os/db";
import {
  companies,
  contactPoints,
  evidence,
  opportunities,
  people,
  personDossiers,
  suppressionList,
  workspaceSettings,
  type DossierFact,
  type PersonDossier
} from "@opportunity-os/db/schema";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { loadConfig } from "../config";
import { computePersonDedupeKey, extractCanonicalSocialHandle, normalizeName } from "./entity-resolution";
import { lockOpportunityWorkspace, type ReconciliationTx } from "./opportunity-reconciliation";

const DAY_MS = 86_400_000;
const DOSSIER_TTL_DAYS = 30;
const EVIDENCE_TTL_DAYS = 30;

const httpUrl = z.url({ protocol: /^https?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const { username, password } = new URL(value);
  return !username && !password;
}, "Use a source URL without embedded credentials.");

/**
 * Owner-authored research intake. The owner must explicitly confirm that the
 * named person is the recipient and that the hook is public professional
 * evidence; both attestations are literal `true`.
 */
export const researchInputSchema = z.strictObject({
  personId: z.uuid().optional(),
  fullName: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().toLowerCase().pipe(z.email()).optional(),
  emailVerified: z.boolean().optional(),
  sourceUrl: z.string().trim().pipe(httpUrl),
  hook: z.string().trim().min(8).max(500),
  identityConfirmed: z.literal(true),
  publicEvidenceAttested: z.literal(true)
}).superRefine((value, ctx) => {
  if (value.emailVerified === true && !value.email) {
    ctx.addIssue({
      code: "custom",
      path: ["emailVerified"],
      message: "emailVerified requires an email."
    });
  }
});

export type ResearchInput = z.infer<typeof researchInputSchema>;

export interface SavedOpportunityResearch {
  dossierId: string;
  dossierVersion: number;
  personId: string;
  completeness: number;
  sendGate: { ready: boolean; blockers: string[] };
  generatedAt: string;
  expiresAt: string;
}

export interface OpportunityResearchView {
  opportunity: { id: string; title: string; canonicalUrl: string | null };
  company: { id: string; name: string; canonicalDomain: string };
  person: { id: string; fullName: string; title: string | null } | null;
  evidence: Array<{
    id: string;
    entityType: string;
    entityId: string;
    sourceUrl: string;
    title: string;
    snippet: string;
    claimSummary: string;
    retrievedAt: string;
    expiresAt: string;
  }>;
  dossier: {
    id: string;
    personId: string;
    version: number;
    completeness: number;
    sendGateReady: boolean;
    sendGateBlockers: string[];
    bestAngle: string;
    recommendedAsk: string;
    generatedAt: string;
    expiresAt: string;
    dossier: PersonDossier;
  } | null;
  expired: boolean;
  sendGate: { ready: boolean; blockers: string[] };
}

export type OpportunityResearchErrorStatus = 404 | 409;

export class OpportunityResearchError extends Error {
  constructor(
    message: string,
    readonly status: OpportunityResearchErrorStatus,
    readonly code: "not_found" | "conflict"
  ) {
    super(message);
    this.name = "OpportunityResearchError";
  }
}

class OpportunityResearchConflict extends OpportunityResearchError {
  constructor(message: string) { super(message, 409, "conflict"); }
}

type PersonRow = typeof people.$inferSelect;
type ContactRow = typeof contactPoints.$inferSelect;
type EvidenceRow = typeof evidence.$inferSelect;
type DossierRow = typeof personDossiers.$inferSelect;

interface OpportunityRow {
  id: string;
  title: string;
  canonicalUrl: string | null;
  companyId: string;
  companyName: string;
  companyDomain: string;
}

interface EvidenceInput {
  entityType: string;
  entityId: string;
  observationKey: string;
  sourceUrl: string;
  title: string;
  snippet: string;
  claimSummary: string;
  contentHash: string;
  retrievedAt: Date;
  expiresAt: Date;
}

interface EmailContact {
  email: string;
  verified: boolean;
  generic: boolean;
  usable: boolean;
}

interface GateInput {
  now: Date;
  expiresAt: Date;
  completeness: number;
  threshold: number;
  contact: EmailContact | null;
  hooks: Array<{ expiresAt: Date }>;
  signals: Array<{ expiresAt: Date }>;
  conflicts: Array<{ severity: "high" | "medium" | "low" }>;
  suppression: string[];
}

const genericMailbox = /^(?:info|hello|contact|admin|support|sales|team|jobs|careers|hr|people|recruiting|recruitment|talent|office|billing|accounts|finance|press|media|marketing|(?:do[._-]?not[._-]?|no[._-]?)reply|webmaster|postmaster|enquiries|enquiry|inquiries|inquiry|mail|email|help|service|services|legal|privacy|security|newsletter|events|partnerships|partners)(?:[._+-][a-z0-9]+)*$/;

/** A generic mailbox is never a usable recipient, even when its domain is verified. */
export function isGenericEmail(email: string): boolean {
  const localPart = (email.trim().toLowerCase().split("@")[0] ?? "").split("+")[0] ?? "";
  return genericMailbox.test(localPart);
}

function digest(values: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

function notFound(opportunityId: string): OpportunityResearchError {
  return new OpportunityResearchError(
    `Opportunity research was not found for ${opportunityId}.`,
    404,
    "not_found"
  );
}

function researchOpportunityId(value: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw notFound(value);
  return parsed.data;
}

function normalizeHttpUrl(value: string | null, fallback: string): string {
  if (!value) return fallback;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : fallback;
  } catch {
    return fallback;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as { code?: unknown }).code === "23505";
}

async function findOpportunity(
  db: ReconciliationTx,
  workspaceId: string,
  opportunityId: string
): Promise<OpportunityRow | null> {
  const [row] = await db.select({
    id: opportunities.id,
    title: opportunities.title,
    canonicalUrl: opportunities.canonicalUrl,
    companyId: companies.id,
    companyName: companies.name,
    companyDomain: companies.canonicalDomain
  }).from(opportunities).innerJoin(companies, and(
    eq(companies.id, opportunities.companyId),
    eq(companies.workspaceId, workspaceId)
  )).where(and(
    eq(opportunities.workspaceId, workspaceId),
    eq(opportunities.id, opportunityId)
  )).limit(1);
  return row ?? null;
}

async function findPersonByEmail(
  db: ReconciliationTx,
  workspaceId: string,
  email: string,
  fullName: string
): Promise<PersonRow | null> {
  const links = await db.select({ personId: contactPoints.personId }).from(contactPoints).where(and(
    eq(contactPoints.workspaceId, workspaceId),
    eq(contactPoints.type, "email"), eq(contactPoints.verificationStatus, "verified"),
    eq(contactPoints.valueNormalized, email)
  ));
  if (!links.length) return null;
  const rows = await db.select().from(people).where(and(
    eq(people.workspaceId, workspaceId),
    inArray(people.id, links.map((link) => link.personId))
  ));
  const normalizedName = normalizeName(fullName);
  const matching = rows.find((row) => row.normalizedName === normalizedName);
  if (rows.length > 1 && !matching) throw new OpportunityResearchConflict("This email matches more than one saved person.");
  return matching ?? rows[0] ?? null;
}

async function findPersonByKey(
  db: ReconciliationTx,
  workspaceId: string,
  dedupeKey: string
): Promise<PersonRow | null> {
  const [row] = await db.select().from(people).where(and(
    eq(people.workspaceId, workspaceId),
    eq(people.dedupeKey, dedupeKey)
  )).limit(1);
  return row ?? null;
}

async function findPersonById(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string
): Promise<PersonRow | null> {
  const [row] = await db.select().from(people).where(and(
    eq(people.workspaceId, workspaceId),
    eq(people.id, personId)
  )).limit(1);
  return row ?? null;
}

function mergeAliases(aliases: string[], previousName: string, nextName: string): string[] {
  const merged = new Set(aliases.map((alias) => alias.trim()).filter(Boolean));
  merged.delete(nextName);
  if (previousName !== nextName) merged.add(previousName);
  return [...merged];
}

async function upsertPerson(
  db: ReconciliationTx,
  workspaceId: string,
  opportunity: OpportunityRow,
  input: ResearchInput,
  selected?: PersonRow
): Promise<PersonRow> {
  if (selected) {
    const [updated] = await db.update(people).set({
      fullName: input.fullName,
      normalizedName: normalizeName(input.fullName),
      title: input.title ?? selected.title,
      aliases: mergeAliases(selected.aliases, selected.fullName, input.fullName),
      companyId: opportunity.companyId
    }).where(and(
      eq(people.workspaceId, workspaceId),
      eq(people.id, selected.id)
    )).returning();
    if (!updated) throw new OpportunityResearchConflict("The selected contact could not be updated.");
    return updated;
  }
  const identityEmail = input.email && input.emailVerified === true && !isGenericEmail(input.email)
    ? input.email
    : null;
  const existingByEmail = identityEmail
    ? await findPersonByEmail(db, workspaceId, identityEmail, input.fullName)
    : null;
  const socialHandle = extractCanonicalSocialHandle(input.sourceUrl);
  const existingBySocial = !existingByEmail && socialHandle
    ? await findPersonByKey(db, workspaceId, computePersonDedupeKey({ socialHandle }))
    : null;
  const nameKey = computePersonDedupeKey({
    normalizedName: input.fullName,
    canonicalDomain: opportunity.companyDomain,
  });
  const dedupeKey = computePersonDedupeKey({
    verifiedEmail: identityEmail,
    socialHandle,
    normalizedName: input.fullName,
    canonicalDomain: opportunity.companyDomain
  });
  const existing = existingByEmail ?? existingBySocial
    ?? await findPersonByKey(db, workspaceId, dedupeKey)
    ?? (dedupeKey !== nameKey ? await findPersonByKey(db, workspaceId, nameKey) : null);

  if (existing) {
    const [updated] = await db.update(people).set({
      fullName: input.fullName,
      normalizedName: normalizeName(input.fullName),
      title: input.title ?? existing.title,
      aliases: mergeAliases(existing.aliases, existing.fullName, input.fullName),
      companyId: opportunity.companyId
    }).where(and(
      eq(people.workspaceId, workspaceId),
      eq(people.id, existing.id)
    )).returning();
    if (!updated) throw new OpportunityResearchConflict("The researched person could not be updated.");
    return updated;
  }

  const [created] = await db.insert(people).values({
    workspaceId,
    dedupeKey,
    companyId: opportunity.companyId,
    fullName: input.fullName,
    normalizedName: normalizeName(input.fullName),
    title: input.title ?? null,
    aliases: []
  }).onConflictDoNothing({ target: [people.workspaceId, people.dedupeKey] }).returning();
  if (created) return created;

  const raced = await findPersonByKey(db, workspaceId, dedupeKey);
  if (!raced) throw new OpportunityResearchConflict("The researched person could not be created.");
  return raced;
}

async function upsertEvidence(
  db: ReconciliationTx,
  workspaceId: string,
  input: EvidenceInput
): Promise<EvidenceRow> {
  const [saved] = await db.insert(evidence).values({ workspaceId, ...input })
    .onConflictDoUpdate({
      target: [evidence.workspaceId, evidence.observationKey],
      set: {
        sourceUrl: input.sourceUrl,
        title: input.title,
        snippet: input.snippet,
        claimSummary: input.claimSummary,
        contentHash: input.contentHash,
        retrievedAt: input.retrievedAt,
        expiresAt: input.expiresAt
      }
    }).returning();
  if (!saved) throw new Error("The research evidence could not be persisted.");
  return saved;
}

async function suppressionBlockers(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string,
  email: string | null,
  domain: string
): Promise<string[]> {
  const normalizedDomain = domain.trim().toLowerCase();
  const recipientDomain = email?.split("@")[1] ?? normalizedDomain;
  const domains = [...new Set([normalizedDomain, recipientDomain].flatMap((value) => [value, `@${value}`]))];
  const emailConditions = email
    ? [and(
      eq(suppressionList.scope, "email"),
      eq(sql`lower(${suppressionList.emailOrDomain})`, email)
    )]
    : [];
  const rows = await db.select({
    scope: suppressionList.scope,
    emailOrDomain: suppressionList.emailOrDomain
  }).from(suppressionList).where(and(
    eq(suppressionList.workspaceId, workspaceId),
    or(
      and(eq(suppressionList.scope, "person"), eq(suppressionList.personId, personId)),
      and(
        eq(suppressionList.scope, "domain"),
        inArray(sql`lower(${suppressionList.emailOrDomain})`, domains)
      ),
      ...emailConditions
    )
  ));

  const blockers: string[] = [];
  if (rows.some((row) => row.scope === "person")) {
    blockers.push("The recipient person is on the suppression list.");
  }
  if (email && rows.some((row) => row.scope === "email")) {
    blockers.push(`The recipient email ${email} is on the suppression list.`);
  }
  if (rows.some((row) => row.scope === "domain")) {
    blockers.push("The company or recipient email domain is on the suppression list.");
  }
  return blockers;
}

async function completenessThreshold(db: ReconciliationTx, workspaceId: string): Promise<number> {
  const [settings] = await db.select({ threshold: workspaceSettings.dossierCompletenessThreshold })
    .from(workspaceSettings).where(eq(workspaceSettings.workspaceId, workspaceId)).limit(1);
  return settings?.threshold ?? loadConfig().DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD;
}

function completenessFor(title: string | null, contact: EmailContact | null): number {
  let score = 20; // The owner confirmed the recipient identity.
  if (title) score += 20;
  score += 15; // The opportunity supplies the company context.
  if (contact) score += contact.verified && !contact.generic ? 25 : 10;
  score += 20; // The owner attested a public professional hook.
  return Math.min(100, score);
}

function gateBlockers(input: GateInput): string[] {
  const blockers = [...input.suppression];
  const now = input.now.getTime();

  if (input.expiresAt.getTime() <= now) {
    blockers.push(`Dossier expired on ${input.expiresAt.toISOString()}.`);
  }
  if (!input.contact) {
    blockers.push("No recipient email was provided.");
  } else if (input.contact.generic) {
    blockers.push(`The recipient mailbox ${input.contact.email} is generic; use a named work email.`);
  } else if (!input.contact.verified) {
    blockers.push("The recipient email is unverified.");
  } else if (!input.contact.usable) {
    blockers.push("The recipient email is not usable.");
  }

  if (!input.hooks.length) {
    blockers.push("No owner-attested personalization hook is available.");
  } else if (input.hooks.every((hook) => hook.expiresAt.getTime() <= now)) {
    blockers.push("The personalization hook evidence has expired.");
  }
  if (input.signals.length > 0 && input.signals.every((signal) => signal.expiresAt.getTime() <= now)) {
    blockers.push("All primary signals have expired.");
  }
  if (input.conflicts.some((conflict) => conflict.severity === "high")) {
    blockers.push("A high-severity role or company conflict is unresolved.");
  }
  if (input.completeness < input.threshold) {
    blockers.push(
      `Dossier completeness ${input.completeness} is below the workspace threshold ${input.threshold}.`
    );
  }
  return [...new Set(blockers)];
}

function dossierFact(
  claim: string,
  proof: EvidenceRow,
  provenance: DossierFact["provenance"],
  confidence: number
): DossierFact {
  return {
    claim,
    source_url: proof.sourceUrl,
    evidence_id: proof.id,
    retrieved_at: proof.retrievedAt.toISOString(),
    confidence,
    provenance,
    expires_at: proof.expiresAt.toISOString()
  };
}

async function nextDossierVersion(
  db: ReconciliationTx,
  workspaceId: string,
  personId: string,
  opportunityId: string
): Promise<number> {
  const [latest] = await db.select({ version: personDossiers.version }).from(personDossiers)
    .where(and(
      eq(personDossiers.workspaceId, workspaceId),
      eq(personDossiers.personId, personId),
      eq(personDossiers.opportunityId, opportunityId)
    )).orderBy(desc(personDossiers.version)).limit(1);
  return (latest?.version ?? 0) + 1;
}

/**
 * Save owner-authored research for one recipient and opportunity.
 *
 * - All reads/writes are scoped by `workspace_id`.
 * - `lockOpportunityWorkspace` serializes overlapping research writes.
 * - Every dossier version is inserted under the transaction.
 * - Each fact points at an evidence row created/refreshed in the same transaction.
 */
export async function saveOpportunityResearch(
  actor: LocalActor,
  opportunityId: string,
  parsedInput: ResearchInput
): Promise<SavedOpportunityResearch> {
  const input = researchInputSchema.parse(parsedInput);
  const id = researchOpportunityId(opportunityId);
  const sourceUrl = new URL(input.sourceUrl).href;

  try {
    return await createDb().transaction(async (db) => {
      await lockOpportunityWorkspace(db, actor.workspaceId);
      const opportunity = await findOpportunity(db, actor.workspaceId, id);
      if (!opportunity) throw notFound(opportunityId);

      const selected = input.personId ? await findPersonById(db, actor.workspaceId, input.personId) : null;
      if (input.personId && !selected) {
        throw new OpportunityResearchError("The selected contact was not found.", 404, "not_found");
      }
      if (selected?.companyId && selected.companyId !== opportunity.companyId) {
        throw new OpportunityResearchConflict("The selected contact is linked to a different company.");
      }
      const person = await upsertPerson(db, actor.workspaceId, opportunity, input, selected ?? undefined);
      const email = input.email ?? null;
      const generic = email !== null && isGenericEmail(email);
      const verified = email !== null && input.emailVerified === true;
      const usable = verified && !generic;
      const contact: EmailContact | null = email
        ? { email, verified, generic, usable }
        : null;
      const verificationStatus: "verified" | "risky" | "unknown" = generic
        ? "risky"
        : verified ? "verified" : "unknown";
      const title = input.title ?? person.title ?? null;

      const now = new Date();
      const evidenceExpiresAt = new Date(now.getTime() + EVIDENCE_TTL_DAYS * DAY_MS);
      const dossierExpiresAt = new Date(now.getTime() + DOSSIER_TTL_DAYS * DAY_MS);

      const profileContentHash = digest([
        input.fullName,
        title ?? "",
        sourceUrl,
        input.hook
      ]);
      const profileEvidence = await upsertEvidence(db, actor.workspaceId, {
        entityType: "person",
        entityId: person.id,
        observationKey: digest(["research.person.profile", person.id, sourceUrl, profileContentHash, now.toISOString()]),
        sourceUrl,
        title: "Owner-attested professional profile",
        snippet: input.hook,
        claimSummary: `Owner-attested public professional evidence: ${input.hook}`,
        contentHash: profileContentHash,
        retrievedAt: now,
        expiresAt: evidenceExpiresAt
      });

      const opportunitySourceUrl = normalizeHttpUrl(opportunity.canonicalUrl, sourceUrl);
      const opportunityEvidence = await upsertEvidence(db, actor.workspaceId, {
        entityType: "opportunity",
        entityId: opportunity.id,
        observationKey: digest([
          "research.opportunity",
          opportunity.id,
          opportunity.title,
          opportunity.companyId,
          now.toISOString()
        ]),
        sourceUrl: opportunitySourceUrl,
        title: "Public opportunity posting",
        snippet: "Opportunity record linked from its public posting.",
        claimSummary: "The recipient is associated with this company through the opportunity record.",
        contentHash: digest([opportunity.id, opportunitySourceUrl]),
        retrievedAt: now,
        expiresAt: evidenceExpiresAt
      });

      const contactEvidence = email
        ? await upsertEvidence(db, actor.workspaceId, {
          entityType: "person",
          entityId: person.id,
          observationKey: digest(["research.person.contact", person.id, email, verificationStatus, now.toISOString()]),
          sourceUrl,
          title: "Owner-confirmed recipient contact",
          snippet: "Owner-confirmed recipient email for this professional profile.",
          claimSummary: `The workspace owner confirmed ${email} as the recipient email.`,
          contentHash: digest([email, verificationStatus]),
          retrievedAt: now,
          expiresAt: evidenceExpiresAt
        })
        : null;

      if (email) {
        await db.insert(contactPoints).values({
          workspaceId: actor.workspaceId,
          personId: person.id,
          type: "email",
          valueNormalized: email,
          sourceEvidenceId: contactEvidence?.id ?? null,
          confidence: generic ? 0.2 : verified ? 1 : 0.5,
          verificationStatus,
          verifiedAt: verified ? now : null,
          isGeneric: generic,
          isUsable: usable
        }).onConflictDoUpdate({
          target: [
            contactPoints.workspaceId,
            contactPoints.personId,
            contactPoints.valueNormalized
          ],
          set: {
            sourceEvidenceId: contactEvidence?.id ?? null,
            confidence: generic ? 0.2 : verified ? 1 : 0.5,
            verificationStatus,
            verifiedAt: verified ? now : null,
            isGeneric: generic,
            isUsable: usable
          }
        });
      }

      const suppression = await suppressionBlockers(
        db,
        actor.workspaceId,
        person.id,
        email,
        opportunity.companyDomain
      );
      const completeness = completenessFor(title, contact);
      const threshold = await completenessThreshold(db, actor.workspaceId);
      const blockers = gateBlockers({
        now,
        expiresAt: dossierExpiresAt,
        completeness,
        threshold,
        contact,
        hooks: [{ expiresAt: evidenceExpiresAt }],
        signals: [],
        conflicts: [],
        suppression
      });
      const sendGate = { ready: blockers.length === 0, blockers };

      const identityFact = dossierFact(
        `The workspace owner confirmed ${input.fullName} as the recipient for this opportunity.`,
        profileEvidence,
        "user_authorized_contacts",
        1
      );
      const roleFact = title
        ? dossierFact(
          `${input.fullName} is ${title} at the company for this opportunity.`,
          profileEvidence,
          "public_web",
          0.9
        )
        : null;
      const companyFact = dossierFact(
        `${input.fullName} is being researched in the context of this company.`,
        opportunityEvidence,
        "public_web",
        0.9
      );
      const contactFact = contact && contactEvidence
        ? dossierFact(
          `The workspace owner confirmed ${contact.email} as the recipient email.`,
          contactEvidence,
          "user_authorized_contacts",
          contact.verified ? 1 : 0.5
        )
        : null;
      const hookFact = dossierFact(
        `Owner-attested public professional evidence: ${input.hook}`,
        profileEvidence,
        "public_web",
        0.9
      );
      const bestAngle = input.hook;
      const recommendedAsk = `Invite ${input.fullName} to a brief conversation about this opportunity.`;

      const doNotMention: PersonDossier["do_not_mention"] = [
        { topic: "Personal life, family, or relationships", reason: "private_personal" },
        { topic: "Health, medical, or disability information", reason: "sensitive" }
      ];
      const unknown: PersonDossier["unknown"] = [
        ...(title ? [] : [{ field: "current_role.title", note: "No professional title was provided." }]),
        ...(email ? [] : [{ field: "contact_points.email", note: "No recipient email was provided." }]),
        { field: "identity.location", note: "Location was not verified." },
        { field: "current_role.is_hiring_decision_maker", note: "Hiring authority was not verified." },
        { field: "timeline", note: "No public timeline entries were collected." },
        { field: "signals", note: "No recent public signals were collected." },
        { field: "warm_paths", note: "No authorized warm paths were imported." }
      ];

      const dossier: PersonDossier = {
        person_id: person.id,
        identity: {
          full_name: input.fullName,
          aliases: person.aliases,
          location: null,
          facts: [identityFact]
        },
        current_role: {
          title,
          company: opportunity.companyName,
          is_hiring_decision_maker: null,
          facts: roleFact ? [roleFact] : []
        },
        company_context: {
          company_id: opportunity.companyId,
          team_summary: null,
          facts: [companyFact]
        },
        timeline: [],
        signals: [],
        warm_paths: [],
        contact_points: contact && contactFact
          ? [{
            type: "email",
            value: contact.email,
            verification_status: verificationStatus,
            usable: contact.usable,
            fact: contactFact
          }]
          : [],
        personalization_hooks: [{
          hook: input.hook,
          safety_note: "Owner-attested public professional evidence; no sensitive personal details.",
          fact: hookFact
        }],
        do_not_mention: doNotMention,
        known: [
          identityFact,
          ...(roleFact ? [roleFact] : []),
          companyFact,
          ...(contactFact ? [contactFact] : []),
          hookFact
        ],
        inferred: [],
        unknown,
        conflicts: [],
        completeness,
        send_gate: sendGate,
        best_angle: bestAngle,
        recommended_ask: recommendedAsk
      };

      let saved: DossierRow | undefined;
      for (let attempt = 0; attempt < 3 && !saved; attempt++) {
        const version = await nextDossierVersion(db, actor.workspaceId, person.id, opportunity.id);
        const [row] = await db.insert(personDossiers).values({
          workspaceId: actor.workspaceId,
          personId: person.id,
          opportunityId: opportunity.id,
          version,
          dossierJson: dossier,
          completeness,
          sendGateReady: sendGate.ready,
          sendGateBlockersJson: sendGate.blockers,
          bestAngle,
          recommendedAsk,
          generatedAt: now,
          expiresAt: dossierExpiresAt
        }).onConflictDoNothing().returning();
        saved = row;
      }
      if (!saved) {
        throw new OpportunityResearchConflict(
          "The dossier version could not be allocated after concurrent writes. Reload and try again."
        );
      }

      return {
        dossierId: saved.id,
        dossierVersion: saved.version,
        personId: person.id,
        completeness,
        sendGate,
        generatedAt: saved.generatedAt.toISOString(),
        expiresAt: saved.expiresAt.toISOString()
      };
    });
  } catch (error) {
    if (error instanceof OpportunityResearchError) throw error;
    if (isUniqueViolation(error)) {
      throw new OpportunityResearchConflict(
        "Research changed concurrently. Reload the opportunity and try again."
      );
    }
    throw error;
  }
}

function storedContact(
  dossier: PersonDossier,
  row: ContactRow | null
): EmailContact | null {
  const point = dossier.contact_points.find((contact) => contact.type === "email");
  if (!point || !row) return null;
  return {
    email: point.value,
    verified: row.verificationStatus === "verified",
    generic: row.isGeneric,
    usable: row.isUsable,
  };
}

/**
 * Read the opportunity, company, real evidence rows, and the latest dossier.
 * Never reads `opportunities.raw_description`.
 */
export async function readOpportunityResearch(
  actor: LocalActor,
  opportunityId: string
): Promise<OpportunityResearchView> {
  const id = researchOpportunityId(opportunityId);

  return createDb().transaction(async (db) => {
    const opportunity = await findOpportunity(db, actor.workspaceId, id);
    if (!opportunity) throw notFound(opportunityId);

    const [dossierRow] = await db.select().from(personDossiers).where(and(
      eq(personDossiers.workspaceId, actor.workspaceId),
      eq(personDossiers.opportunityId, opportunity.id)
    )).orderBy(
      desc(personDossiers.generatedAt),
      desc(personDossiers.version),
      desc(personDossiers.id)
    ).limit(1);

    const [person] = dossierRow
      ? await db.select({
        id: people.id,
        fullName: people.fullName,
        title: people.title
      }).from(people).where(and(
        eq(people.workspaceId, actor.workspaceId),
        eq(people.id, dossierRow.personId)
      )).limit(1)
      : [];

    const evidenceConditions = [
      and(
        eq(evidence.entityType, "opportunity"),
        eq(evidence.entityId, opportunity.id)
      ),
      ...(dossierRow
        ? [and(
          eq(evidence.entityType, "person"),
          eq(evidence.entityId, dossierRow.personId)
        )]
        : [])
    ];
    const evidenceRows = await db.select({
      id: evidence.id,
      entityType: evidence.entityType,
      entityId: evidence.entityId,
      sourceUrl: evidence.sourceUrl,
      title: evidence.title,
      snippet: evidence.snippet,
      claimSummary: evidence.claimSummary,
      retrievedAt: evidence.retrievedAt,
      expiresAt: evidence.expiresAt
    }).from(evidence).where(and(
      eq(evidence.workspaceId, actor.workspaceId),
      or(...evidenceConditions)
    )).orderBy(desc(evidence.retrievedAt), desc(evidence.id));

    const view: OpportunityResearchView = {
      opportunity: {
        id: opportunity.id,
        title: opportunity.title,
        canonicalUrl: opportunity.canonicalUrl
      },
      company: {
        id: opportunity.companyId,
        name: opportunity.companyName,
        canonicalDomain: opportunity.companyDomain
      },
      person: person ?? null,
      evidence: evidenceRows.map((row) => ({
        ...row,
        retrievedAt: row.retrievedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString()
      })),
      dossier: null,
      expired: false,
      sendGate: {
        ready: false,
        blockers: ["No research dossier has been saved for this opportunity."]
      }
    };
    if (!dossierRow) return view;

    const dossier = dossierRow.dossierJson;
    const email = dossier.contact_points.find((contact) => contact.type === "email")?.value ?? null;
    const [contactRow] = email
      ? await db.select().from(contactPoints).where(and(
        eq(contactPoints.workspaceId, actor.workspaceId),
        eq(contactPoints.personId, dossierRow.personId),
        eq(contactPoints.valueNormalized, email)
      )).limit(1)
      : [];
    const contact = storedContact(dossier, contactRow ?? null);
    const suppression = await suppressionBlockers(
      db,
      actor.workspaceId,
      dossierRow.personId,
      email,
      opportunity.companyDomain
    );
    const threshold = await completenessThreshold(db, actor.workspaceId);
    const now = new Date();
    const blockers = [...new Set([
      ...dossierRow.sendGateBlockersJson,
      ...gateBlockers({
        now,
        expiresAt: dossierRow.expiresAt,
        completeness: dossierRow.completeness,
        threshold,
        contact,
        hooks: dossier.personalization_hooks.map((hook) => ({
          expiresAt: new Date(hook.fact.expires_at)
        })),
        signals: dossier.signals.map((signal) => ({
          expiresAt: new Date(signal.fact.expires_at)
        })),
        conflicts: dossier.conflicts.map(({ severity }) => ({ severity })),
        suppression
      })
    ])];
    const expired = dossierRow.expiresAt.getTime() <= now.getTime();

    view.dossier = {
      id: dossierRow.id,
      personId: dossierRow.personId,
      version: dossierRow.version,
      completeness: dossierRow.completeness,
      sendGateReady: dossierRow.sendGateReady,
      sendGateBlockers: dossierRow.sendGateBlockersJson,
      bestAngle: dossierRow.bestAngle,
      recommendedAsk: dossierRow.recommendedAsk,
      generatedAt: dossierRow.generatedAt.toISOString(),
      expiresAt: dossierRow.expiresAt.toISOString(),
      dossier
    };
    view.expired = expired;
    view.sendGate = { ready: blockers.length === 0, blockers };
    return view;
  });
}
