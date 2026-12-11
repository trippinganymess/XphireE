import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });

export const dossierFactSchema = z.strictObject({
  claim: z.string().min(1),
  source_url: z.url(),
  evidence_id: z.uuid(),
  retrieved_at: timestamp,
  confidence: z.number().min(0).max(1),
  provenance: z.enum([
    "public_web", "ats_api", "github_api", "press_release", "licensed_provider",
    "user_authorized_contacts", "inferred",
  ]),
  expires_at: timestamp,
});

export const personDossierSchema = z.strictObject({
  person_id: z.uuid(),
  identity: z.strictObject({
    full_name: z.string().min(1),
    aliases: z.array(z.string()),
    location: z.string().nullable(),
    facts: z.array(dossierFactSchema),
  }),
  current_role: z.strictObject({
    title: z.string().nullable(),
    company: z.string().nullable(),
    is_hiring_decision_maker: z.boolean().nullable(),
    facts: z.array(dossierFactSchema),
  }),
  company_context: z.strictObject({
    company_id: z.uuid().nullable(),
    team_summary: z.string().nullable(),
    facts: z.array(dossierFactSchema),
  }),
  timeline: z.array(z.strictObject({
    date: z.iso.date(),
    type: z.enum(["talk", "repo", "article", "role_change", "podcast", "other"]),
    summary: z.string(),
    fact: dossierFactSchema,
  })),
  signals: z.array(z.strictObject({
    type: z.enum(["hiring", "funding", "launch", "post", "role_change"]),
    occurred_at: timestamp,
    fact: dossierFactSchema,
  })),
  warm_paths: z.array(z.strictObject({
    connector_name: z.string(),
    relationship: z.string(),
    authorized_source: z.enum(["user_contacts_csv", "gmail_history", "outlook_history"]),
    fact: dossierFactSchema,
  })),
  contact_points: z.array(z.strictObject({
    type: z.enum(["email", "linkedin", "github", "x", "phone", "other"]),
    value: z.string(),
    verification_status: z.enum(["verified", "risky", "catch_all", "unknown", "bounced"]),
    usable: z.boolean(),
    fact: dossierFactSchema,
  })),
  personalization_hooks: z.array(z.strictObject({
    hook: z.string(),
    safety_note: z.string(),
    fact: dossierFactSchema,
  })).max(5),
  do_not_mention: z.array(z.strictObject({
    topic: z.string(),
    reason: z.enum(["stale", "unverified", "private_personal", "sensitive", "creepy"]),
  })).min(2).max(3),
  known: z.array(dossierFactSchema),
  inferred: z.array(dossierFactSchema),
  unknown: z.array(z.strictObject({ field: z.string(), note: z.string() })),
  conflicts: z.array(z.strictObject({
    topic: z.string(),
    severity: z.enum(["high", "medium", "low"]),
    conflicting_evidence_ids: z.array(z.uuid()),
    summary: z.string(),
  })),
  completeness: z.number().int().min(0).max(100),
  send_gate: z.strictObject({ ready: z.boolean(), blockers: z.array(z.string().min(1)) })
    .refine((gate) => gate.ready === (gate.blockers.length === 0)),
  best_angle: z.string(),
  recommended_ask: z.string(),
});

export type DossierFact = z.infer<typeof dossierFactSchema>;
export type PersonDossier = z.infer<typeof personDossierSchema>;
