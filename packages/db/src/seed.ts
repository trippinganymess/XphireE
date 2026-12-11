import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { createDb, createPool, type Database } from "./client.ts";
import { loadDatabaseEnv } from "./env.ts";
import {
  companies, contactPoints, evidence, opportunities, people, personDossiers, signals, targetProfiles,
  userProfiles, users, workspaces, workspaceSettings, type DossierFact, type PersonDossier,
} from "./schema/index.ts";

const defaultWorkspaceSlug = "default";
const defaultOwnerEmail = "owner@opportunity.local";
const millisecondsPerDay = 86_400_000;

const demoListings = [
  {
    company: {
      canonicalDomain: "patchbay.example", name: "Patchbay", stage: "Series A", headcountBand: "11–50",
      description: "Builds accessible interface tooling for software teams.", location: "Remote",
    },
    opportunity: {
      type: "job", title: "Staff Design Systems Engineer", externalId: "design-systems-engineer",
      rawDescription: "Build accessible component primitives and maintain the team's public component guides.",
    },
  },
  {
    company: {
      canonicalDomain: "wayline.example", name: "Wayline", stage: "Seed", headcountBand: "11–50",
      description: "Builds collaboration software for distributed research teams.", location: "Remote",
    },
    opportunity: {
      type: "job", title: "Senior Frontend Engineer", externalId: "senior-frontend-engineer",
      rawDescription: "Own the frontend accessibility and performance of a shared research workspace.",
    },
  },
  {
    company: {
      canonicalDomain: "beaconmetrics.example", name: "Beacon Metrics", stage: "Series B", headcountBand: "51–200",
      description: "Makes product analytics tools for developer platforms.", location: "Remote",
    },
    opportunity: {
      type: "consulting", title: "Component Library Consultant", externalId: "component-library-consultant",
      rawDescription: "Audit the component library and prioritize improvements to documentation and accessibility.",
    },
  },
] as const;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function demoId(scope: string, fixture: string): string {
  const hash = sha256(`opportunity-os-demo|${scope}|${fixture}`);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function requireSeedRow<T>(row: T | undefined, label: string): T {
  if (row === undefined) throw new Error(`Could not find demo ${label}`);
  return row;
}

function dossierFact(row: typeof evidence.$inferSelect, confidence: number): DossierFact {
  return {
    claim: row.claimSummary,
    source_url: row.sourceUrl,
    evidence_id: row.id,
    retrieved_at: row.retrievedAt.toISOString(),
    confidence,
    provenance: "public_web",
    expires_at: row.expiresAt.toISOString(),
  };
}

async function seedDemo(db: Database, ownerEmail: string): Promise<void> {
  const now = new Date();
  const twoDaysAgo = new Date(now.getTime() - 2 * millisecondsPerDay);
  const expiresAt = new Date(now.getTime() + 30 * millisecondsPerDay);

  await db.transaction(async (tx) => {
    await tx.insert(workspaces).values({ slug: defaultWorkspaceSlug, name: "Opportunity OS" })
      .onConflictDoNothing({ target: workspaces.slug });
    const { id: workspaceId } = requireSeedRow(await tx.query.workspaces.findFirst({
      where: eq(workspaces.slug, defaultWorkspaceSlug),
    }), "workspace");

    await tx.insert(users).values({ workspaceId, email: ownerEmail, name: "Demo Owner" })
      .onConflictDoNothing({ target: users.email });
    const owner = await tx.query.users.findFirst({ where: eq(users.email, ownerEmail) });
    if (owner?.workspaceId !== workspaceId) {
      throw new Error("The configured demo owner email belongs to another workspace");
    }

    await tx.insert(workspaceSettings).values({ workspaceId })
      .onConflictDoNothing({ target: workspaceSettings.workspaceId });
    await tx.insert(userProfiles).values({
      workspaceId,
      userId: owner.id,
      name: "Demo Owner",
      headline: "Frontend engineer focused on accessible design systems",
      cvText: "Built and maintained accessible component libraries and documentation for product teams.",
      skillsJson: ["TypeScript", "React", "Accessibility", "Design systems"],
      achievementsJson: ["Established an accessibility review for shared UI components."],
      voiceGuide: "Use concise, specific language. Lead with the shared professional topic.",
      signature: "Demo Owner",
      complianceFooter: "If you prefer to skip future follow-ups, please let me know.",
    }).onConflictDoNothing({ target: [userProfiles.workspaceId, userProfiles.userId] });
    await tx.insert(targetProfiles).values({
      id: demoId(owner.id, "design-systems-target"),
      workspaceId,
      userId: owner.id,
      label: "Remote design systems roles",
      roleTitles: ["Design Systems Engineer", "Frontend Engineer"],
      alternateTitles: ["UI Platform Engineer"],
      seniority: ["Senior", "Staff"],
      industries: ["Developer tools", "B2B software"],
      companyStages: ["Seed", "Series A", "Series B"],
      locations: ["Remote"],
      remotePolicy: "remote",
      mustHaveKeywords: ["accessibility"],
      exclusionKeywords: ["unpaid"],
      postedWithinDays: 30,
      scoringWeightsJson: {
        role_fit: 30, company_fit: 15, seniority: 15, freshness: 15, signal_strength: 10,
        contactability: 10, feedback_affinity: 5,
      },
    }).onConflictDoNothing({ target: targetProfiles.id });

    await tx.insert(companies).values(demoListings.map(({ company }) => ({ workspaceId, ...company })))
      .onConflictDoNothing({ target: [companies.workspaceId, companies.canonicalDomain] });
    const companyRows = await tx.query.companies.findMany({
      where: and(eq(companies.workspaceId, workspaceId), inArray(companies.canonicalDomain,
        demoListings.map(({ company }) => company.canonicalDomain))),
    });
    const companiesByDomain = new Map(companyRows.map((company) => [company.canonicalDomain, company]));
    const listings = demoListings.map(({ company, opportunity }) => ({
      ...opportunity,
      workspaceId,
      companyId: requireSeedRow(companiesByDomain.get(company.canonicalDomain), company.name).id,
      canonicalUrl: `https://${company.canonicalDomain}/careers/${opportunity.externalId}`,
      dedupeKey: sha256(`${company.canonicalDomain}|${opportunity.externalId}`),
      contentHash: sha256(opportunity.rawDescription),
      source: "demo",
      postedAt: twoDaysAgo,
    }));
    await tx.insert(opportunities).values(listings)
      .onConflictDoNothing({ target: [opportunities.workspaceId, opportunities.dedupeKey] });

    const patchbay = requireSeedRow(companiesByDomain.get("patchbay.example"), "Patchbay company");
    const wayline = requireSeedRow(companiesByDomain.get("wayline.example"), "Wayline company");
    const patchbayJob = requireSeedRow(await tx.query.opportunities.findFirst({
      where: and(eq(opportunities.workspaceId, workspaceId),
        eq(opportunities.dedupeKey, sha256("patchbay.example|design-systems-engineer"))),
    }), "Patchbay opportunity");

    const mayaKey = sha256("name|maya chen|patchbay.example");
    const rowanKey = sha256("name|rowan ellis|wayline.example");
    await tx.insert(people).values([
      {
        workspaceId, companyId: patchbay.id, dedupeKey: mayaKey, fullName: "Maya Chen",
        normalizedName: "maya chen", title: "Design Systems Lead",
      },
      {
        workspaceId, companyId: wayline.id, dedupeKey: rowanKey, fullName: "Rowan Ellis",
        normalizedName: "rowan ellis", title: "Engineering Manager",
      },
    ]).onConflictDoNothing({ target: [people.workspaceId, people.dedupeKey] });
    const personRows = await tx.query.people.findMany({
      where: and(eq(people.workspaceId, workspaceId), inArray(people.dedupeKey, [mayaKey, rowanKey])),
    });
    const maya = requireSeedRow(personRows.find((person) => person.dedupeKey === mayaKey), "Maya Chen contact");
    const rowan = requireSeedRow(personRows.find((person) => person.dedupeKey === rowanKey), "Rowan Ellis contact");

    const mayaEmail = "maya@patchbay.example";
    const rowanEmail = "rowan@wayline.example";
    const mayaProfileUrl = "https://patchbay.example/team/maya-chen";
    const sources = {
      role: {
        entityType: "person", entityId: maya.id, sourceUrl: mayaProfileUrl, title: "Patchbay demo team profile",
        claimSummary: "Maya Chen leads Patchbay's team that maintains its accessible component library.",
      },
      hiring: {
        entityType: "opportunity", entityId: patchbayJob.id,
        sourceUrl: "https://patchbay.example/careers/design-systems-engineer", title: "Patchbay demo careers listing",
        claimSummary: "Patchbay posted a Staff Design Systems Engineer opening focused on accessible primitives.",
      },
      talk: {
        entityType: "person", entityId: maya.id, sourceUrl: "https://patchbay.example/talks/component-audits",
        title: "Patchbay demo talk notes", claimSummary: "Maya shared a component accessibility audit checklist.",
      },
      guide: {
        entityType: "person", entityId: maya.id, sourceUrl: "https://patchbay.example/guides/keyboard-testing",
        title: "Patchbay demo keyboard testing guide", claimSummary: "Maya published a guide to testing keyboard navigation in components.",
      },
      mayaContact: {
        entityType: "person", entityId: maya.id, sourceUrl: mayaProfileUrl, title: "Patchbay demo contact details",
        claimSummary: `Maya's demo team profile lists ${mayaEmail}.`,
      },
      rowanContact: {
        entityType: "person", entityId: rowan.id, sourceUrl: "https://wayline.example/team/rowan-ellis",
        title: "Wayline demo contact details", claimSummary: `Rowan's demo team profile lists ${rowanEmail}.`,
      },
    };
    const evidenceRows = Object.entries(sources).map(([key, source]) => ({
      ...source, id: demoId(workspaceId, key), workspaceId, retrievedAt: now, expiresAt,
      snippet: source.claimSummary, contentHash: sha256(source.claimSummary),
    }));
    await tx.insert(evidence).values(evidenceRows).onConflictDoNothing({ target: evidence.id });
    const persistedEvidence = await tx.query.evidence.findMany({
      where: and(eq(evidence.workspaceId, workspaceId), inArray(evidence.id, evidenceRows.map((row) => row.id))),
    });
    const evidenceById = new Map(persistedEvidence.map((row) => [row.id, row]));
    const fact = (key: keyof typeof sources, confidence: number) => dossierFact(
      requireSeedRow(evidenceById.get(demoId(workspaceId, key)), `${key} evidence`), confidence,
    );

    const role = fact("role", 0.98);
    const hiring = fact("hiring", 0.98);
    const talk = fact("talk", 0.95);
    const guide = fact("guide", 0.95);
    const mayaContact = fact("mayaContact", 0.8);
    const rowanContact = fact("rowanContact", 0.8);
    await tx.insert(contactPoints).values([
      {
        workspaceId, personId: maya.id, type: "email", valueNormalized: mayaEmail,
        sourceEvidenceId: mayaContact.evidence_id, confidence: mayaContact.confidence,
      },
      {
        workspaceId, personId: rowan.id, type: "email", valueNormalized: rowanEmail,
        sourceEvidenceId: rowanContact.evidence_id, confidence: rowanContact.confidence,
      },
    ]).onConflictDoNothing({ target: [contactPoints.workspaceId, contactPoints.personId, contactPoints.valueNormalized] });
    await tx.insert(signals).values([
      {
        id: demoId(workspaceId, "patchbay-hiring"), workspaceId, companyId: patchbay.id, type: "hiring",
        summary: hiring.claim, evidenceId: hiring.evidence_id, occurredAt: twoDaysAgo, expiresAt: new Date(hiring.expires_at),
      },
      {
        id: demoId(workspaceId, "maya-guide"), workspaceId, companyId: patchbay.id, personId: maya.id, type: "post",
        summary: guide.claim, evidenceId: guide.evidence_id, occurredAt: twoDaysAgo, expiresAt: new Date(guide.expires_at),
      },
    ]).onConflictDoNothing({ target: signals.id });

    const dossier: PersonDossier = {
      person_id: maya.id,
      identity: { full_name: "Maya Chen", aliases: [], location: null, facts: [role] },
      current_role: {
        title: "Design Systems Lead", company: "Patchbay", is_hiring_decision_maker: null, facts: [role],
      },
      company_context: { company_id: patchbay.id, team_summary: "Maintains accessible components.", facts: [role, hiring] },
      timeline: [{ date: twoDaysAgo.toISOString().slice(0, 10), type: "talk", summary: talk.claim, fact: talk }],
      signals: [
        { type: "hiring", occurred_at: twoDaysAgo.toISOString(), fact: hiring },
        { type: "post", occurred_at: twoDaysAgo.toISOString(), fact: guide },
      ],
      warm_paths: [],
      contact_points: [{ type: "email", value: mayaEmail, verification_status: "unknown", usable: false, fact: mayaContact }],
      personalization_hooks: [
        { hook: "Accessible primitives in the open role", safety_note: "Public demo careers listing", fact: hiring },
        { hook: "Component accessibility audit checklist", safety_note: "Public demo professional talk", fact: talk },
        { hook: "Keyboard navigation testing guide", safety_note: "Public demo technical guide", fact: guide },
      ],
      do_not_mention: [
        { topic: "Personal or private contact details", reason: "private_personal" },
        { topic: "Hiring authority", reason: "unverified" },
      ],
      known: [role, hiring, talk, guide, mayaContact],
      inferred: [],
      unknown: [
        { field: "hiring_decision_maker", note: "The demo team profile does not identify who makes hiring decisions." },
        { field: "email_deliverability", note: "The demo email is on a reserved example domain." },
      ],
      conflicts: [],
      completeness: 82,
      send_gate: { ready: false, blockers: ["No usable verified email for this demo contact"] },
      best_angle: "Discuss practical accessibility testing for shared components.",
      recommended_ask: "Ask whether Maya is open to a short discussion about the team's component audits.",
    };
    await tx.insert(personDossiers).values({
      workspaceId, personId: maya.id, opportunityId: patchbayJob.id, version: 1, dossierJson: dossier,
      completeness: dossier.completeness, sendGateReady: dossier.send_gate.ready,
      sendGateBlockersJson: dossier.send_gate.blockers, bestAngle: dossier.best_angle,
      recommendedAsk: dossier.recommended_ask, generatedAt: now,
      expiresAt: new Date(Math.min(...dossier.known.map((item) => Date.parse(item.expires_at)))),
    }).onConflictDoNothing();
  });
}

async function main(): Promise<void> {
  loadDatabaseEnv(new URL("../../../.env", import.meta.url));
  const ownerEmail = (process.env.AUTH_LOCAL_EMAIL ?? defaultOwnerEmail).trim().toLowerCase();
  const pool = createPool();
  try {
    await seedDemo(createDb(pool), ownerEmail);
    console.info("Opportunity OS demo data seeded.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Unable to seed Opportunity OS demo data.", error);
  process.exitCode = 1;
});
