import { createHash } from "node:crypto";
import {
  dossierFactSchema,
  type DossierFact,
  type PersonDossier
} from "@opportunity-os/db/schema";
import { z } from "zod";
import { isGenericEmail } from "./research";

export const SUBJECT_MIN_WORDS = 2;
export const SUBJECT_MAX_WORDS = 6;
export const BODY_MIN_WORDS = 60;
export const BODY_MAX_WORDS = 130;
export const MAX_HOOKS = 2;
export const MIN_HOOK_CONFIDENCE = 0.5;
export const OUTREACH_DRAFT_SCHEMA_VERSION = "outreach-draft-v1";

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const sensitiveClaimPattern =
  /\b(?:medical|health|diagnos\w*|disab\w*|cancer|therapy|religio\w*|church|mosque|synagogue|race|racial|ethnic\w*|immigra\w*|visa|pregnan\w*|sexual|lgbt\w*|political|politician|union|divorc\w*|spouse|children|kids|birthday|\bage\b|arrest\w*|criminal|lawsuit|salary|compensation|mental health)\b/i;
const clichePattern =
  /\b(?:hope this email finds you well|i wanted to reach out|quick question|circle back|touch base|synergy|game[- ]changer|just following up|pick your brain|no-brainer|move the needle)\b/i;
const placeholderPattern =
  /\{\{|\}\}|\[(?:insert|name|company|role)[^\]]*\]|\b(?:tbd|todo|lorem ipsum)\b/i;

export interface SenderProfile {
  name: string;
  headline: string | null;
  achievements: string[];
  signature: string | null;
  complianceFooter: string | null;
  timezone: string;
}

export interface EvidenceRecord {
  id: string;
  sourceUrl: string;
  claimSummary: string;
  retrievedAt: Date;
  expiresAt: Date;
}

export interface GroundedHook {
  hook: string;
  safety_note: string;
  fact: DossierFact;
}

const approvalMetadataSchema = z.object({
  approved_by_user_id: z.uuid(),
  approved_at: z.iso.datetime({ offset: true }),
  dossier_id: z.uuid(),
  dossier_version: z.number().int().positive(),
  draft_version: z.number().int().positive(),
  recipient_email: z.email()
});

const deliveryMetadataSchema = z.object({
  provider: z.literal("mock"),
  provider_message_id: z.string().min(1),
  provider_thread_id: z.string().min(1),
  thread_id: z.uuid(),
  delivered_at: z.iso.datetime({ offset: true })
});

export const outreachDraftMetadataSchema = z.object({
  schema_version: z.literal(OUTREACH_DRAFT_SCHEMA_VERSION),
  recipient_email: z.email(),
  recipient_domain: z.string().min(1),
  contact_point_id: z.uuid(),
  person_id: z.uuid(),
  opportunity_id: z.uuid(),
  dossier_id: z.uuid(),
  dossier_version: z.number().int().positive(),
  draft_version: z.number().int().positive(),
  sender_profile_user_id: z.uuid(),
  content_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  qa: z.object({
    passed: z.literal(true),
    subject_words: z.number().int().nonnegative(),
    body_words: z.number().int().nonnegative(),
    checks: z.record(z.string(), z.boolean())
  }),
  claims: z.array(dossierFactSchema).min(1).max(MAX_HOOKS),
  approval: approvalMetadataSchema.optional(),
  delivery: deliveryMetadataSchema.optional()
});
export type OutreachDraftMetadata = z.infer<typeof outreachDraftMetadataSchema>;

export const groundedHookSchema = z.object({
  hook: z.string().min(1),
  safety_note: z.string(),
  fact: dossierFactSchema
});

export interface QaChecks {
  subject_word_count: boolean;
  body_word_count: boolean;
  hooks_present: boolean;
  claims_present: boolean;
  claims_verified: boolean;
  hooks_match_dossier: boolean;
  hooks_active: boolean;
  body_grounded: boolean;
  recipient_email_present: boolean;
  draft_version_matches: boolean;
  dossier_version_matches: boolean;
  sender_profile_authorized: boolean;
  dossier_send_gate: boolean;
  dossier_not_expired: boolean;
  dossier_completeness: boolean;
  conflicts_resolved: boolean;
  do_not_mention_clean: boolean;
  no_sensitive_claims: boolean;
  no_cliches: boolean;
  no_placeholders: boolean;
  qa_recorded: boolean;
  content_hash_matches: boolean;
  subject_clean: boolean;
}

export interface QaResult {
  passed: boolean;
  blockers: string[];
  checks: QaChecks;
  subjectWords: number;
  bodyWords: number;
}

export interface ComposeDraftInput {
  dossier: PersonDossier;
  profile: SenderProfile;
  companyName: string;
  opportunityTitle: string;
  recipientEmail: string;
  evidenceById: ReadonlyMap<string, EvidenceRecord>;
  now?: Date;
}

export type ComposeDraftResult =
  | {
      ok: true;
      subject: string;
      bodyText: string;
      hooks: GroundedHook[];
      claims: DossierFact[];
      subjectWords: number;
      bodyWords: number;
    }
  | { ok: false; blockers: string[] };

export interface DraftContentHashInput {
  subject: string;
  bodyText: string;
  recipientEmail: string;
  contactPointId: string;
  personId: string;
  opportunityId: string;
  dossierId: string;
  dossierVersion: number;
  draftVersion: number;
  hooks: GroundedHook[];
  claims: DossierFact[];
}

export interface EvaluateDraftQaInput {
  subject: string;
  bodyText: string;
  metadata: OutreachDraftMetadata;
  hooks: GroundedHook[];
  dossier: PersonDossier;
  dossierVersion: number;
  dossierExpiresAt: Date;
  completenessThreshold: number;
  expectedProfileUserId: string;
  messageDraftVersion: number;
  evidenceById: ReadonlyMap<string, EvidenceRecord>;
  now?: Date;
}

export function wordCount(value: string): number {
  const text = value.trim();
  return text ? text.split(/\s+/u).length : 0;
}

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function emailDomain(value: string): string | null {
  const email = value.trim();
  const separator = email.lastIndexOf("@");
  if (separator <= 0 || separator === email.length - 1) return null;
  const domain = email.slice(separator + 1).trim().toLowerCase().replace(/\.$/u, "");
  return /^[a-z0-9][a-z0-9.-]*\.[a-z0-9-]+$/u.test(domain) ? domain : null;
}

export function isGenericEmailAddress(value: string): boolean {
  return isGenericEmail(value);
}

export function isSensitiveText(value: string): boolean {
  return sensitiveClaimPattern.test(value);
}

export function mentionsDoNotMention(value: string, dossier: PersonDossier): boolean {
  const normalized = normalizeWhitespace(value).toLowerCase();
  return dossier.do_not_mention.some(({ topic }) => {
    const normalizedTopic = normalizeWhitespace(topic).toLowerCase();
    return normalizedTopic.length >= 4 && normalized.includes(normalizedTopic);
  });
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sortJson(entry));
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record).sort().map((key) => [key, sortJson(record[key])])
    );
  }
  return value;
}

export function draftContentHash(input: DraftContentHashInput): string {
  return createHash("sha256").update(stableStringify({
    subject: input.subject,
    body_text: input.bodyText,
    recipient_email: input.recipientEmail,
    contact_point_id: input.contactPointId,
    person_id: input.personId,
    opportunity_id: input.opportunityId,
    dossier_id: input.dossierId,
    dossier_version: input.dossierVersion,
    draft_version: input.draftVersion,
    hooks_used: input.hooks,
    claims: input.claims
  })).digest("hex");
}

export function parseDraftMetadata(value: unknown): OutreachDraftMetadata | null {
  let candidate = value;
  if (typeof value === "string") {
    try {
      candidate = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const parsed = outreachDraftMetadataSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function parseHooksUsed(value: unknown): GroundedHook[] | null {
  let candidate = value;
  if (typeof value === "string") {
    try {
      candidate = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const parsed = z.array(groundedHookSchema).max(MAX_HOOKS).safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function selectActiveHooks(
  dossier: PersonDossier,
  evidenceById: ReadonlyMap<string, EvidenceRecord>,
  now: Date = new Date()
): { hooks: GroundedHook[]; blockers: string[] } {
  const hooks: GroundedHook[] = [];
  const blockers: string[] = [];
  const seen = new Set<string>();

  for (const candidate of dossier.personalization_hooks) {
    const hook = normalizeWhitespace(candidate.hook);
    if (!hook) continue;
    const key = candidate.fact.evidence_id;
    if (seen.has(key)) continue;

    const evidence = evidenceById.get(candidate.fact.evidence_id);
    if (!evidence) {
      blockers.push("A personalization hook does not reference a workspace evidence record.");
      continue;
    }
    const factExpiresAt = Date.parse(candidate.fact.expires_at);
    if (!Number.isFinite(factExpiresAt) || factExpiresAt <= now.getTime() ||
        evidence.expiresAt.getTime() <= now.getTime()) {
      blockers.push("A personalization hook is expired.");
      continue;
    }
    if (candidate.fact.provenance === "inferred") {
      blockers.push("A personalization hook is inferred rather than verified.");
      continue;
    }
    if (candidate.fact.confidence < MIN_HOOK_CONFIDENCE) {
      blockers.push("A personalization hook does not meet the confidence floor.");
      continue;
    }
    if (candidate.fact.source_url !== evidence.sourceUrl ||
        candidate.fact.retrieved_at !== evidence.retrievedAt.toISOString() ||
        candidate.fact.expires_at !== evidence.expiresAt.toISOString() ||
        normalizeWhitespace(candidate.fact.claim) !== normalizeWhitespace(evidence.claimSummary) ||
        !normalizeWhitespace(evidence.claimSummary).toLowerCase().includes(hook.toLowerCase())) {
      blockers.push("A personalization hook does not match its evidence source.");
      continue;
    }
    if (isSensitiveText(hook) || isSensitiveText(candidate.fact.claim) ||
        isSensitiveText(candidate.safety_note)) {
      blockers.push("A personalization hook contains a sensitive personal claim.");
      continue;
    }
    if (mentionsDoNotMention(hook, dossier) || mentionsDoNotMention(candidate.fact.claim, dossier)) {
      blockers.push("A personalization hook touches a do-not-mention topic.");
      continue;
    }

    hooks.push({
      hook,
      safety_note: normalizeWhitespace(candidate.safety_note),
      fact: candidate.fact
    });
    seen.add(key);
    if (hooks.length >= MAX_HOOKS) break;
  }

  return { hooks, blockers };
}

export function groundedClaim(
  fact: DossierFact,
  evidence: EvidenceRecord
): DossierFact | null {
  if (!evidence.claimSummary.trim()) return null;
  const parsed = dossierFactSchema.safeParse({
    claim: evidence.claimSummary,
    source_url: evidence.sourceUrl,
    evidence_id: evidence.id,
    retrieved_at: evidence.retrievedAt.toISOString(),
    confidence: fact.confidence,
    provenance: fact.provenance,
    expires_at: evidence.expiresAt.toISOString()
  });
  return parsed.success ? parsed.data : null;
}

export function composeGroundedDraft(input: ComposeDraftInput): ComposeDraftResult {
  const now = input.now ?? new Date();
  if (!input.profile.name.trim()) {
    return { ok: false, blockers: ["A sender profile name is required."] };
  }
  const selected = selectActiveHooks(input.dossier, input.evidenceById, now);
  if (!selected.hooks.length) {
    return {
      ok: false,
      blockers: [...new Set([
        ...selected.blockers,
        "At least one active verified personalization hook is required."
      ])]
    };
  }

  const claims: DossierFact[] = [];
  for (const hook of selected.hooks) {
    const evidence = input.evidenceById.get(hook.fact.evidence_id);
    if (!evidence) {
      return { ok: false, blockers: ["A selected hook lost its evidence record."] };
    }
    const claim = groundedClaim(hook.fact, evidence);
    if (!claim) {
      return { ok: false, blockers: ["A selected hook could not be reduced to valid evidence metadata."] };
    }
    claims.push(claim);
  }

  const subject = buildSubject(input.companyName, input.opportunityTitle);
  const hookSets = selected.hooks.length > 1
    ? [selected.hooks, selected.hooks.slice(0, 1)]
    : [selected.hooks];
  const bridges = bridgeSentences(input.opportunityTitle);

  for (const hooks of hookSets) {
    for (let count = bridges.length; count >= 0; count--) {
      const bodyText = buildBody(input, hooks, bridges.slice(0, count));
      const bodyWords = wordCount(bodyText);
      if (bodyWords >= BODY_MIN_WORDS && bodyWords <= BODY_MAX_WORDS) {
        return { ok: true, subject, bodyText, hooks, claims: claims.slice(0, hooks.length),
          subjectWords: wordCount(subject), bodyWords };
      }
    }
  }

  return {
    ok: false,
    blockers: [
      `The grounded copy could not fit the ${BODY_MIN_WORDS}–${BODY_MAX_WORDS} body-word limit ` +
      `with a ${SUBJECT_MIN_WORDS}–${SUBJECT_MAX_WORDS} word subject.`
    ]
  };
}

export function evaluateDraftQa(input: EvaluateDraftQaInput): QaResult {
  const now = input.now ?? new Date();
  const subjectWords = wordCount(input.subject);
  const bodyWords = wordCount(input.bodyText);
  const claims = input.metadata.claims;
  const normalizedBody = normalizeWhitespace(input.bodyText).toLowerCase();

  const checks: QaChecks = {
    subject_word_count: subjectWords >= SUBJECT_MIN_WORDS && subjectWords <= SUBJECT_MAX_WORDS,
    body_word_count: bodyWords >= BODY_MIN_WORDS && bodyWords <= BODY_MAX_WORDS,
    hooks_present: input.hooks.length >= 1 && input.hooks.length <= MAX_HOOKS,
    claims_present: claims.length === input.hooks.length &&
      claims.length >= 1 && claims.length <= MAX_HOOKS,
    claims_verified: claims.every((claim) => {
      const evidence = input.evidenceById.get(claim.evidence_id);
      const expiresAt = Date.parse(claim.expires_at);
      return Boolean(evidence) &&
        claim.provenance !== "inferred" &&
        claim.confidence >= MIN_HOOK_CONFIDENCE &&
        Number.isFinite(expiresAt) &&
        expiresAt > now.getTime() &&
        claim.claim.trim().length > 0 &&
        normalizeWhitespace(claim.claim) === normalizeWhitespace(evidence?.claimSummary ?? "") &&
        claim.source_url === evidence?.sourceUrl &&
        claim.retrieved_at === evidence.retrievedAt.toISOString() &&
        claim.expires_at === evidence.expiresAt.toISOString();
    }),
    hooks_match_dossier: input.hooks.every((hook) => input.dossier.personalization_hooks.some(
      (candidate) => normalizeWhitespace(candidate.hook).toLowerCase() === hook.hook.toLowerCase() &&
        candidate.fact.evidence_id === hook.fact.evidence_id
    )),
    hooks_active: input.hooks.every((hook) =>
      hook.fact.provenance !== "inferred" &&
      hook.fact.confidence >= MIN_HOOK_CONFIDENCE &&
      Date.parse(hook.fact.expires_at) > now.getTime()
    ),
    body_grounded: input.hooks.every((hook) => normalizedBody.includes(hook.hook.toLowerCase())),
    recipient_email_present: EMAIL_PATTERN.test(input.metadata.recipient_email) &&
      emailDomain(input.metadata.recipient_email) !== null,
    draft_version_matches: input.metadata.draft_version === input.messageDraftVersion,
    dossier_version_matches: input.metadata.dossier_version === input.dossierVersion,
    sender_profile_authorized: input.metadata.sender_profile_user_id === input.expectedProfileUserId,
    dossier_send_gate: input.dossier.send_gate.ready && input.dossier.send_gate.blockers.length === 0,
    dossier_not_expired: input.dossierExpiresAt.getTime() > now.getTime(),
    dossier_completeness: input.dossier.completeness >= input.completenessThreshold,
    conflicts_resolved: input.dossier.conflicts.every(({ severity }) => severity !== "high"),
    do_not_mention_clean: !mentionsDoNotMention(input.bodyText, input.dossier) &&
      input.hooks.every((hook) => !mentionsDoNotMention(hook.hook, input.dossier)),
    no_sensitive_claims: input.hooks.every((hook) =>
      !isSensitiveText(hook.hook) && !isSensitiveText(hook.fact.claim)
    ),
    no_cliches: !clichePattern.test(input.bodyText),
    no_placeholders: !placeholderPattern.test(input.bodyText),
    qa_recorded: input.metadata.qa.passed,
    content_hash_matches: input.metadata.content_sha256 === draftContentHash({
      subject: input.subject,
      bodyText: input.bodyText,
      recipientEmail: input.metadata.recipient_email,
      contactPointId: input.metadata.contact_point_id,
      personId: input.metadata.person_id,
      opportunityId: input.metadata.opportunity_id,
      dossierId: input.metadata.dossier_id,
      dossierVersion: input.metadata.dossier_version,
      draftVersion: input.metadata.draft_version,
      hooks: input.hooks,
      claims
    }),
    subject_clean: input.subject.trim().length > 0 && !/[\r\n]/u.test(input.subject)
  };

  const blockerLabels: Record<keyof QaChecks, string> = {
    subject_word_count: `Subject must be ${SUBJECT_MIN_WORDS}–${SUBJECT_MAX_WORDS} words.`,
    body_word_count: `Body must be ${BODY_MIN_WORDS}–${BODY_MAX_WORDS} words.`,
    hooks_present: "A draft must use one or two personalization hooks.",
    claims_present: "Each hook must have exactly one grounded claim.",
    claims_verified: "Every claim must reference active, matching workspace evidence.",
    hooks_match_dossier: "A used hook is not present in the current dossier.",
    hooks_active: "A used hook is expired, inferred, or below the confidence floor.",
    body_grounded: "The body does not contain every used hook.",
    recipient_email_present: "A valid preserved recipient email is required.",
    draft_version_matches: "The draft version no longer matches its persisted metadata.",
    dossier_version_matches: "The dossier version no longer matches the draft.",
    sender_profile_authorized: "The draft was not built from this actor's authorized profile.",
    dossier_send_gate: "The dossier send gate is not ready.",
    dossier_not_expired: "The dossier has expired.",
    dossier_completeness: "The dossier is below the configured completeness threshold.",
    conflicts_resolved: "The dossier has an unresolved high-severity conflict.",
    do_not_mention_clean: "The copy touches a do-not-mention topic.",
    no_sensitive_claims: "The copy contains a sensitive personal claim.",
    no_cliches: "The copy contains a discouraged cliché.",
    no_placeholders: "The copy contains an unresolved placeholder.",
    qa_recorded: "The draft did not record a passing QA result.",
    content_hash_matches: "The draft content changed after QA.",
    subject_clean: "The subject is empty or contains a line break."
  };
  const blockers = (Object.keys(checks) as (keyof QaChecks)[])
    .filter((key) => !checks[key])
    .map((key) => blockerLabels[key]);

  return { passed: blockers.length === 0, blockers, checks, subjectWords, bodyWords };
}

function buildSubject(companyName: string, opportunityTitle: string): string {
  const company = normalizeWhitespace(companyName) || "your team";
  const title = normalizeWhitespace(opportunityTitle) || "the role";
  const candidates = [
    `${company}: ${title}`,
    `About ${title}`,
    `Quick note on ${company}`,
    `${company} opportunity`,
    title,
    "Quick note"
  ];
  return candidates.find((candidate) => {
    const words = wordCount(candidate);
    return words >= SUBJECT_MIN_WORDS && words <= SUBJECT_MAX_WORDS && candidate.length <= 120;
  }) ?? "Quick note";
}

function bridgeSentences(opportunityTitle: string): string[] {
  const title = normalizeWhitespace(opportunityTitle) || "the role";
  return [
    `I would value a short conversation about how I could contribute to the ${title} role and learn what would be most useful for your team.`,
    "I would like to hear how the team approaches the work and what you would look for in someone joining.",
    "If you are open to it, I can work around your schedule.",
  ];
}

function buildBody(
  input: ComposeDraftInput,
  hooks: GroundedHook[],
  bridges: string[],
): string {
  const firstName = normalizeWhitespace(input.dossier.identity.full_name).split(/\s+/u)[0] ?? "there";
  const profileName = normalizeWhitespace(input.profile.name);
  const paragraphs = [
    `Hi ${firstName},`,
    ...hooks.map((hook) => `A detail that stood out: ${ensureTerminal(hook.hook)}`),
    `I'm ${profileName}.`,
    ...bridges,
    "Would you have 15 minutes to talk?",
    `Best,\n${profileName}`,
  ];
  if (input.profile.complianceFooter?.trim()) {
    paragraphs.push(ensureTerminal(input.profile.complianceFooter));
  }
  return paragraphs.join("\n\n");
}

function ensureTerminal(value: string): string {
  const text = normalizeWhitespace(value);
  return /[.!?]$/u.test(text) ? text : `${text}.`;
}
