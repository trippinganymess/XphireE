import { randomUUID } from "node:crypto";
import type { DossierFact, PersonDossier } from "@opportunity-os/db/schema";
import { describe, expect, it } from "vitest";
import {
  OUTREACH_DRAFT_SCHEMA_VERSION,
  composeGroundedDraft,
  draftContentHash,
  evaluateDraftQa,
  parseDraftMetadata,
  selectActiveHooks,
  stableStringify,
  type EvidenceRecord,
  type SenderProfile
} from "../domain/outreach-policy";

const future = new Date(Date.now() + 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();

function fact(evidenceId: string, claim: string, overrides: Partial<DossierFact> = {}): DossierFact {
  return {
    claim,
    source_url: `https://example.test/evidence/${evidenceId}`,
    evidence_id: evidenceId,
    retrieved_at: past,
    confidence: 0.9,
    provenance: "public_web",
    expires_at: future,
    ...overrides
  };
}

function dossier(overrides: Partial<PersonDossier> = {}): PersonDossier {
  const first = fact(randomUUID(), "The team publishes accessible component primitives.");
  const second = fact(randomUUID(), "The team shared a public keyboard navigation guide.");
  return {
    person_id: randomUUID(),
    identity: { full_name: "Maya Chen", aliases: [], location: null, facts: [first] },
    current_role: {
      title: "Design Systems Lead",
      company: "Patchbay",
      is_hiring_decision_maker: null,
      facts: [first]
    },
    company_context: { company_id: null, team_summary: "Accessible interface tooling.", facts: [first] },
    timeline: [],
    signals: [],
    warm_paths: [],
    contact_points: [{
      type: "email",
      value: "maya@patchbay.test",
      verification_status: "verified",
      usable: true,
      fact: first
    }],
    personalization_hooks: [
      {
        hook: "Accessible component primitives",
        safety_note: "Public technical documentation",
        fact: first
      },
      {
        hook: "Keyboard navigation guide",
        safety_note: "Public technical guide",
        fact: second
      }
    ],
    do_not_mention: [
      { topic: "Personal or private contact details", reason: "private_personal" },
      { topic: "Hiring authority", reason: "unverified" }
    ],
    known: [first, second],
    inferred: [],
    unknown: [{ field: "hiring_decision_maker", note: "Not public." }],
    conflicts: [],
    completeness: 85,
    send_gate: { ready: true, blockers: [] },
    best_angle: "Discuss practical accessibility testing for shared components.",
    recommended_ask: "Would you be open to a short conversation about the team's component audits?",
    ...overrides
  };
}

function evidenceFor(value: PersonDossier): Map<string, EvidenceRecord> {
  const facts = value.personalization_hooks.map(({ fact: hookFact }) => hookFact);
  return new Map(facts.map((hookFact) => [hookFact.evidence_id, {
    id: hookFact.evidence_id,
    sourceUrl: hookFact.source_url,
    claimSummary: hookFact.claim,
    retrievedAt: new Date(hookFact.retrieved_at),
    expiresAt: new Date(hookFact.expires_at)
  }]));
}

function profile(): SenderProfile {
  return {
    name: "Demo Owner",
    headline: "Frontend engineer focused on accessible design systems",
    achievements: ["Established an accessibility review for shared UI components."],
    signature: "Demo Owner",
    complianceFooter: "If you prefer to skip future follow-ups, please let me know.",
    timezone: "UTC"
  };
}

describe("grounded outreach policy", () => {
  it("builds deterministic copy within the subject and body word limits from one or two active hooks", () => {
    const value = dossier();
    const evidenceById = evidenceFor(value);
    const result = composeGroundedDraft({
      dossier: value,
      profile: profile(),
      companyName: "Patchbay",
      opportunityTitle: "Staff Design Systems Engineer",
      recipientEmail: "maya@patchbay.test",
      evidenceById
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.subjectWords).toBeGreaterThanOrEqual(2);
    expect(result.subjectWords).toBeLessThanOrEqual(6);
    expect(result.bodyWords).toBeGreaterThanOrEqual(60);
    expect(result.bodyWords).toBeLessThanOrEqual(130);
    expect(result.hooks.length).toBeGreaterThanOrEqual(1);
    expect(result.hooks.length).toBeLessThanOrEqual(2);
    expect(result.claims).toHaveLength(result.hooks.length);
    for (const hook of result.hooks) {
      expect(result.bodyText).toContain(hook.hook);
    }
    expect(result.claims[0]).toMatchObject({
      evidence_id: result.hooks[0]?.fact.evidence_id,
      provenance: "public_web",
      confidence: 0.9
    });
    expect(result.claims[0]?.source_url).toBe(evidenceById.get(result.claims[0]!.evidence_id)?.sourceUrl);
  });

  it("rejects inferred, expired, sensitive, and do-not-mention hooks", () => {
    const base = dossier();
    const inferred = dossier({
      personalization_hooks: [{
        ...base.personalization_hooks[0]!,
        fact: { ...base.personalization_hooks[0]!.fact, provenance: "inferred" }
      }]
    });
    const expired = dossier({
      personalization_hooks: [{
        ...base.personalization_hooks[0]!,
        fact: { ...base.personalization_hooks[0]!.fact, expires_at: past }
      }]
    });
    const sensitive = dossier({
      personalization_hooks: [{
        ...base.personalization_hooks[0]!,
        hook: "Shared a medical diagnosis",
        fact: { ...base.personalization_hooks[0]!.fact, claim: "Shared a medical diagnosis" }
      }]
    });
    const doNotMention = dossier({
      personalization_hooks: base.personalization_hooks.slice(0, 1),
      do_not_mention: [
        { topic: "Accessible component primitives", reason: "stale" },
        { topic: "Hiring authority", reason: "unverified" }
      ]
    });

    for (const [label, value, blocked] of [
      ["inferred", inferred, /inferred/],
      ["expired", expired, /expired/],
      ["sensitive", sensitive, /sensitive/],
      ["do-not-mention", doNotMention, /do-not-mention/]
    ] as const) {
      const selected = selectActiveHooks(value, evidenceFor(value));
      expect(selected.hooks, label).toHaveLength(0);
      expect(selected.blockers.join(" "), label).toMatch(blocked);
      const result = composeGroundedDraft({
        dossier: value,
        profile: profile(),
        companyName: "Patchbay",
        opportunityTitle: "Staff Design Systems Engineer",
        recipientEmail: "maya@patchbay.test",
        evidenceById: evidenceFor(value)
      });
      expect(result.ok).toBe(false);
    }
  });

  it("round-trips metadata and fails QA when the persisted body changes", () => {
    const value = dossier();
    const evidenceById = evidenceFor(value);
    const copy = composeGroundedDraft({
      dossier: value,
      profile: profile(),
      companyName: "Patchbay",
      opportunityTitle: "Staff Design Systems Engineer",
      recipientEmail: "maya@patchbay.test",
      evidenceById
    });
    expect(copy.ok).toBe(true);
    if (!copy.ok) return;

    const metadata = {
      schema_version: OUTREACH_DRAFT_SCHEMA_VERSION,
      recipient_email: "maya@patchbay.test",
      recipient_domain: "patchbay.test",
      contact_point_id: randomUUID(),
      person_id: value.person_id,
      opportunity_id: randomUUID(),
      dossier_id: randomUUID(),
      dossier_version: 1,
      draft_version: 1,
      sender_profile_user_id: randomUUID(),
      content_sha256: draftContentHash({
        subject: copy.subject,
        bodyText: copy.bodyText,
        recipientEmail: "maya@patchbay.test",
        contactPointId: "00000000-0000-4000-8000-000000000001",
        personId: value.person_id,
        opportunityId: "00000000-0000-4000-8000-000000000002",
        dossierId: "00000000-0000-4000-8000-000000000003",
        dossierVersion: 1,
        draftVersion: 1,
        hooks: copy.hooks,
        claims: copy.claims
      }),
      qa: { passed: true as const, subject_words: copy.subjectWords, body_words: copy.bodyWords, checks: {} },
      claims: copy.claims
    };
    // The hash above intentionally uses fixed IDs; use the same IDs in the metadata for QA.
    metadata.contact_point_id = "00000000-0000-4000-8000-000000000001";
    metadata.opportunity_id = "00000000-0000-4000-8000-000000000002";
    metadata.dossier_id = "00000000-0000-4000-8000-000000000003";
    metadata.sender_profile_user_id = "00000000-0000-4000-8000-000000000004";

    const parsed = parseDraftMetadata(metadata);
    expect(parsed).toMatchObject({ recipient_email: "maya@patchbay.test", claims: copy.claims });
    const qa = evaluateDraftQa({
      subject: copy.subject,
      bodyText: copy.bodyText,
      metadata: parsed!,
      hooks: copy.hooks,
      dossier: value,
      dossierVersion: 1,
      dossierExpiresAt: new Date(future),
      completenessThreshold: 50,
      expectedProfileUserId: "00000000-0000-4000-8000-000000000004",
      messageDraftVersion: 1,
      evidenceById
    });
    expect(qa.passed).toBe(true);

    const tampered = evaluateDraftQa({
      subject: copy.subject,
      bodyText: `${copy.bodyText} This sentence was inserted after QA.`,
      metadata: parsed!,
      hooks: copy.hooks,
      dossier: value,
      dossierVersion: 1,
      dossierExpiresAt: new Date(future),
      completenessThreshold: 50,
      expectedProfileUserId: "00000000-0000-4000-8000-000000000004",
      messageDraftVersion: 1,
      evidenceById
    });
    expect(tampered.passed).toBe(false);
    expect(tampered.blockers.join(" ")).toMatch(/changed after QA/);
  });

  it("hashes JSON stably across key insertion order", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } }))
      .toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
