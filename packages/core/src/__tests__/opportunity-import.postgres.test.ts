import { createHash, randomUUID } from "node:crypto";
import { createDb, createPool, type Database } from "@opportunity-os/db";
import { companies, opportunities, workspaces } from "@opportunity-os/db/schema";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalActor } from "../auth/local-owner";
import { computeOpportunityDedupeKey } from "../domain/entity-resolution";
import { importOpportunities, listOpportunities } from "../domain/opportunity-import";

const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
const created = { created: 1, updated: 0, unchanged: 0 };
const updated = { created: 0, updated: 1, unchanged: 0 };
const unchanged = { created: 0, updated: 0, unchanged: 1 };

function csv(...lines: string[]) {
  return { kind: "csv" as const, csvText: lines.join("\n") };
}

describe.skipIf(!databaseUrl)("opportunity imports against PostgreSQL (OPPORTUNITY_OS_E2E_DATABASE_URL)", () => {
  let db: Database;
  let actor: LocalActor;
  const workspaceIds: string[] = [];

  async function newWorkspace(): Promise<LocalActor> {
    const workspaceId = randomUUID();
    await db.insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "Import test" });
    workspaceIds.push(workspaceId);
    return { workspaceId, userId: randomUUID() };
  }

  const rows = () => db.select().from(opportunities).where(eq(opportunities.workspaceId, actor.workspaceId));
  beforeAll(() => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_e2e")) throw new Error("Use a migrated _e2e database");
    vi.stubEnv("DATABASE_URL", databaseUrl);
    db = createDb();
  });
  beforeEach(async () => { actor = await newWorkspace(); });
  afterEach(async () => {
    if (workspaceIds.length) await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds.splice(0)));
  });
  afterAll(async () => {
    if (db) await createPool().end();
    vi.unstubAllEnvs();
  });

  it("preserves a rich CSV posting on URL replay, and its URL and metadata on an ID-only CSV update", async () => {
    const url = "https://recruit.example.test/view?jobId=42";
    const rich = csv("title,domain,company,url,external_id,type,posted_at,location",
      `Consultant,acme.test,Acme,${url},42,consulting,2026-12-01,Remote`);
    expect(await importOpportunities(actor, rich)).toEqual(created);
    const [original] = await rows();
    expect(original).toMatchObject({ title: "Consultant", type: "consulting", location: "Remote", postedAt: new Date("2026-12-01") });
    expect(await importOpportunities(actor, { kind: "url", url: `${url}&utm_source=paste` })).toEqual(unchanged);
    expect(await rows()).toEqual([original]);
    expect(await importOpportunities(actor, csv("title,domain,external_id", "Lead Consultant,acme.test,42"))).toEqual(updated);
    expect(await rows()).toMatchObject([{ id: original?.id, title: "Lead Consultant", canonicalUrl: url,
      type: "consulting", location: "Remote", postedAt: new Date("2026-12-01"), externalId: "42" }]);
    expect(await db.select({ name: companies.name }).from(companies).where(eq(companies.workspaceId, actor.workspaceId)))
      .toEqual([{ name: "Acme" }]);
    expect(await importOpportunities(actor, csv("title,domain,external_id,location", "Lead Consultant,acme.test,42,Berlin"))).toEqual(updated);
    expect(await rows()).toMatchObject([{ id: original?.id, location: "Berlin", canonicalUrl: url }]);
  });

  it("promotes a URL to an employer-scoped ATS ID and fills a placeholder company name once", async () => {
    const url = "https://jobs.lever.co/acme/42";
    const domain = "acme.test";
    expect(await importOpportunities(actor, { kind: "url", url, domain })).toEqual(created);
    const [first] = await rows();
    const rich = csv("title,domain,company,url,external_id", `Engineer,${domain},Acme,${url},42`);
    expect(await importOpportunities(actor, rich)).toEqual(updated);
    expect(await rows()).toMatchObject([{ id: first?.id, externalId: "42",
      dedupeKey: computeOpportunityDedupeKey({ canonicalDomain: domain, externalAtsId: "42" }) }]);
    expect(await importOpportunities(actor, { kind: "url", url, domain, company: "Unverified rename" })).toEqual(unchanged);
    const otherUrl = "https://jobs.lever.co/other/42";
    expect(await importOpportunities(actor, csv("title,domain,company,url,external_id",
      `Engineer,other.test,Other,${otherUrl},42`))).toEqual(created);
    expect(await listOpportunities(actor)).toMatchObject([
      { canonicalUrl: otherUrl, companyName: "Other" }, { canonicalUrl: url, companyName: "Acme" }
    ]);
    await expect(importOpportunities(actor, { kind: "url", url, domain: "other.test" })).rejects.toThrow(/different employer/);
  });

  it("keeps identical Jobvite external IDs separate for each employer", async () => {
    const acmeUrl = "https://jobs.jobvite.com/acme/job/42";
    const otherUrl = "https://jobs.jobvite.com/other/job/42";
    await expect(importOpportunities(actor, { kind: "url", url: acmeUrl })).rejects.toThrow(/employer/);
    await expect(importOpportunities(actor, csv("title,url,external_id", `Engineer,${acmeUrl},42`)))
      .rejects.toThrow(/employer/);
    expect(await importOpportunities(actor, csv("title,domain,url,external_id",
      `Engineer,acme.test,${acmeUrl},42`, `Designer,other.test,${otherUrl},42`)))
      .toEqual({ ...created, created: 2 });
    expect(await importOpportunities(actor, csv("title,domain,external_id", "Lead Engineer,acme.test,42"))).toEqual(updated);
    expect(await importOpportunities(actor, { kind: "url", url: otherUrl, domain: "other.test" })).toEqual(unchanged);
    await expect(importOpportunities(actor, { kind: "url", url: acmeUrl, domain: "other.test" }))
      .rejects.toThrow(/different employer/);
    const result = await listOpportunities(actor);
    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Lead Engineer", companyName: "acme.test", canonicalUrl: acmeUrl }),
      expect.objectContaining({ title: "Designer", companyName: "other.test", canonicalUrl: otherUrl })
    ]));
  });

  it.each([
    { base: "https://job-boards.greenhouse.io/acme", referral: "gh_src", taggedFirst: true },
    { base: "https://jobs.eu.lever.co/acme", referral: "lever-source", taggedFirst: false }
  ])("reconciles tagged and plain URLs on $base", async ({ base, referral, taggedFirst }) => {
    const plain = `${base}?jobId=42#/details/42`;
    const tagged = `${base}?${referral}=first&jobId=42#/details/42`;
    const [firstUrl, replayUrl] = taggedFirst ? [tagged, plain] : [plain, tagged];
    const domain = "acme.test";
    expect(await importOpportunities(actor, { kind: "url", url: firstUrl, domain, title: "Engineer" })).toEqual(created);
    expect(await importOpportunities(actor, { kind: "url", url: replayUrl, domain })).toEqual(unchanged);
    expect(await listOpportunities(actor)).toMatchObject([{ canonicalUrl: plain, title: "Engineer" }]);
  });

  it.each([
    { base: "https://job-boards.greenhouse.io/acme", referral: "%67h_SRC" },
    { base: "https://jobs.eu.lever.co/acme", referral: "lever-source" }
  ])("updates a uniquely matching legacy tagged URL on $base", async ({ base, referral }) => {
    const { workspaceId } = actor;
    const companyId = randomUUID();
    const canonicalDomain = "acme.test";
    const url = `${base}?jobId=42#/details/42`;
    const legacyUrl = `${base}?${referral}=old&jobId=42#/details/42`;
    const storedUrls = [legacyUrl.replace("jobId=42", "jobId=43"), legacyUrl.replace("details/42", "details/43"), legacyUrl];
    await db.insert(companies).values({ workspaceId, id: companyId, canonicalDomain, name: "Acme" });
    await db.insert(opportunities).values(storedUrls.map((canonicalUrl) => ({
      workspaceId, companyId, canonicalUrl, title: "Legacy posting", type: "consulting" as const,
      source: "csv_import", location: "Remote", rawDescription: "Legacy fixture",
      dedupeKey: createHash("sha256").update(`${canonicalDomain}|${canonicalUrl}`).digest("hex")
    })));
    const before = await rows();
    const existing = before.find((row) => row.canonicalUrl === legacyUrl);
    const replay = { kind: "url" as const, url, domain: canonicalDomain };
    expect(await importOpportunities(actor, replay)).toEqual(updated);
    expect(await importOpportunities(actor, replay)).toEqual(unchanged);
    const after = await rows();
    expect(after).toHaveLength(3);
    expect(after.find((row) => row.id === existing?.id)).toMatchObject({
      canonicalUrl: url, title: "Legacy posting", location: "Remote", rawDescription: "Legacy fixture", type: "consulting",
      dedupeKey: createHash("sha256").update(`${canonicalDomain}|${url}`).digest("hex")
    });
    expect(after.filter((row) => row.id !== existing?.id)).toEqual(expect.arrayContaining(before.filter((row) => row.id !== existing?.id)));
  });

  it.each([
    { duplicate: "a plain URL", query: "" },
    { duplicate: "a second tagged URL", query: "?gh_src=other" }
  ])("rejects a legacy tagged URL that also matches $duplicate", async ({ query }) => {
    const { workspaceId } = actor;
    const companyId = randomUUID();
    const canonicalDomain = "acme.test";
    const url = "https://job-boards.greenhouse.io/acme/jobs/42";
    await db.insert(companies).values({ workspaceId, id: companyId, canonicalDomain, name: "Acme" });
    await db.insert(opportunities).values([`${url}?gh_src=old`, `${url}${query}`].map((canonicalUrl) => ({
      workspaceId, companyId, canonicalUrl, title: "Engineer", type: "job" as const, source: "manual_url",
      dedupeKey: createHash("sha256").update(`${canonicalDomain}|${canonicalUrl}`).digest("hex")
    })));
    const before = await rows();
    await expect(importOpportunities(actor, { kind: "url", url, domain: canonicalDomain })).rejects.toThrow(/multiple postings/);
    expect(await rows()).toEqual(before);
  });

  it("resolves seeded external-ID rows by URL and historical keys by the stored external ID", async () => {
    const canonicalDomain = "seed.example";
    const companyId = randomUUID();
    const { workspaceId } = actor;
    await db.insert(companies).values({ workspaceId, id: companyId, canonicalDomain, name: "Seed Company" });
    const externalId = "already-seeded";
    const url = "https://seed.example/jobs/1";
    const dedupeKey = computeOpportunityDedupeKey({ canonicalDomain, externalAtsId: externalId });
    await db.insert(opportunities).values({ workspaceId, companyId, dedupeKey, externalId, canonicalUrl: url,
      title: "Seed posting", type: "consulting", source: "demo", rawDescription: "Legacy fixture", contentHash: "legacy-hash" });
    const [seed] = await rows();
    expect(await importOpportunities(actor, { kind: "url", url })).toEqual(unchanged);
    expect(await rows()).toEqual([seed]);
    await db.update(opportunities).set({ dedupeKey: "historical-key" }).where(eq(opportunities.workspaceId, workspaceId));
    expect(await importOpportunities(actor, csv("title,domain,external_id", `New title,${canonicalDomain},${externalId}`))).toEqual(updated);
    expect(await rows()).toMatchObject([{ id: seed?.id, dedupeKey, canonicalUrl: url, rawDescription: "Legacy fixture", type: "consulting" }]);
  });

  it("attaches a URL to an ID-only posting and rejects a title that collides with its historical key", async () => {
    const url = "https://acme.test/job?jobId=43";
    await importOpportunities(actor, csv("title,domain,external_id", "Original title,acme.test,designer"));
    const [original] = await rows();
    await expect(importOpportunities(actor, csv("title,domain", "Designer,acme.test"))).rejects.toThrow(/conflicts/);
    expect(await importOpportunities(actor, csv("title,domain,external_id,url", `Design Lead,acme.test,designer,${url}`))).toEqual(updated);
    expect(await importOpportunities(actor, { kind: "url", url })).toEqual(unchanged);
    expect(await rows()).toMatchObject([{ id: original?.id, title: "Design Lead", canonicalUrl: url, externalId: "designer" }]);
    await expect(importOpportunities(actor, { kind: "url", url, domain: "other.test" })).rejects.toThrow(/different employer/);
  });

  it("promotes an inferred careers host to its employer parent on the same posting URL", async () => {
    const url = "https://careers.acme.test/view?jobId=42#/details/42";
    const inferred = { kind: "url" as const, url, company: "Acme" };
    expect(await importOpportunities(actor, inferred)).toEqual(created);
    const [original] = await listOpportunities(actor);
    for (const domain of ["other.test", "cme.test", "division.acme.test", "test"]) {
      await expect(importOpportunities(actor, { kind: "url", url, domain })).rejects.toThrow(/different employer/);
    }
    expect(await listOpportunities(actor)).toEqual([original]);

    const identified = csv("title,domain,url,external_id", `Engineer,acme.test,${url},42`);
    const other = await newWorkspace();
    expect(await importOpportunities(other, identified)).toEqual(created);
    const otherOriginal = await listOpportunities(other);
    expect(await importOpportunities(actor, identified)).toEqual(updated);
    expect(await importOpportunities(actor, { kind: "url", url })).toEqual(unchanged);
    expect(await importOpportunities(actor, csv("title,domain,external_id", "Engineer,acme.test,42"))).toEqual(unchanged);
    expect(await listOpportunities(actor)).toMatchObject([{ id: original?.id, canonicalUrl: url, title: "Engineer", companyName: "Acme" }]);
    expect(await listOpportunities(other)).toEqual(otherOriginal);
  });

  it("keeps a supplied parent employer domain when the same careers URL arrives later", async () => {
    const url = "https://careers.acme.test/view?jobId=42#/details/42";
    const identified = csv("title,domain,company,url,external_id,type,location", `Engineer,acme.test,Acme,${url},42,gig,Remote`);
    expect(await importOpportunities(actor, identified)).toEqual(created);
    const before = await rows();
    expect(await importOpportunities(actor, { kind: "url", url })).toEqual(unchanged);
    expect(await rows()).toEqual(before);
    expect(await listOpportunities(actor)).toMatchObject([{ canonicalUrl: url, companyName: "Acme" }]);
    await expect(importOpportunities(actor, { kind: "url", url, domain: "careers.acme.test" })).rejects.toThrow(/different employer/);
  });

  it("refuses to change an employer domain that differs from the posting host", async () => {
    const url = "https://careers.acme.test/jobs/42";
    expect(await importOpportunities(actor, { kind: "url", url, domain: "division.acme.test" })).toEqual(created);
    await expect(importOpportunities(actor, csv("title,domain,url,external_id", `Engineer,acme.test,${url},42`)))
      .rejects.toThrow(/different employer/);
  });

  it("rejects a parent promotion if the external ID already belongs to another posting", async () => {
    const url = "https://careers.acme.test/jobs/42";
    await importOpportunities(actor, { kind: "url", url });
    await importOpportunities(actor, csv("title,domain,external_id", "Different role,acme.test,42"));
    const before = await rows();
    await expect(importOpportunities(actor, csv("title,domain,url,external_id", `Engineer,acme.test,${url},42`)))
      .rejects.toThrow(/multiple postings/);
    expect(await rows()).toEqual(before);
  });

  it.each([
    { canonicalDomain: "jobs.lever.co", url: "https://jobs.lever.co/acme/1", other: "https://jobs.lever.co/other/2" },
    { canonicalDomain: "jobs.jobvite.com", url: "https://jobs.jobvite.com/acme/job/1", other: "https://jobs.jobvite.com/other/job/2" }
  ])("moves only the matching legacy posting on $canonicalDomain to its supplied employer", async ({ canonicalDomain, url, other }) => {
    const { workspaceId } = actor;
    const companyId = randomUUID();
    await db.insert(companies).values({ workspaceId, id: companyId, canonicalDomain, name: canonicalDomain });
    await db.insert(opportunities).values([url, other].map((canonicalUrl) => ({
      workspaceId, companyId, canonicalUrl, title: "Engineer", type: "job" as const, source: "manual_url",
      dedupeKey: computeOpportunityDedupeKey({ canonicalDomain, url: canonicalUrl })
    })));
    expect(await importOpportunities(actor, { kind: "url", url, domain: "acme.test", company: "Acme" })).toEqual(updated);
    expect(await listOpportunities(actor)).toEqual(expect.arrayContaining([
      expect.objectContaining({ canonicalUrl: url, companyName: "Acme" }),
      expect.objectContaining({ canonicalUrl: other, companyName: canonicalDomain })
    ]));
    expect(await importOpportunities(actor, { kind: "url", url, domain: "acme.test" })).toEqual(unchanged);
  });

  it("rolls back the whole batch when URL and external ID point to different existing rows", async () => {
    const url = "https://acme.test/jobs/1";
    await importOpportunities(actor, { kind: "url", url, title: "One" });
    await importOpportunities(actor, csv("title,domain,external_id", "Two,acme.test,2"));
    const before = await rows();
    await expect(importOpportunities(actor, csv("title,domain,url,external_id", "Would be new,new.test,,3",
      `Conflicting,acme.test,${url},2`))).rejects.toThrow(/multiple postings/);
    expect(await rows()).toEqual(before);
    expect(await db.select({ domain: companies.canonicalDomain }).from(companies).where(eq(companies.workspaceId, actor.workspaceId)))
      .toEqual([{ domain: "acme.test" }]);
    await db.update(opportunities).set({ canonicalUrl: url }).where(eq(opportunities.workspaceId, actor.workspaceId));
    await expect(importOpportunities(actor, { kind: "url", url })).rejects.toThrow(/multiple postings/);
  });

  it("serializes concurrent URL and external-ID imports per workspace", async () => {
    const url = "https://acme.test/view?jobId=42";
    const bare = { kind: "url" as const, url };
    const rich = csv("title,domain,url,external_id,type", `Designer,acme.test,${url},42,gig`);
    const counts = await Promise.all([bare, rich, bare, rich].map((input) => importOpportunities(actor, input)));
    expect(counts.reduce((total, count) => total + count.created, 0)).toBe(1);
    expect(await rows()).toMatchObject([{ canonicalUrl: url, externalId: "42", title: "Designer", type: "gig" }]);
    const other = await newWorkspace();
    expect(await importOpportunities(other, { ...bare, title: "Other workspace", domain: "other.test" })).toEqual(created);
    expect(await listOpportunities(other)).toMatchObject([{ title: "Other workspace", companyName: "other.test" }]);
    expect(await listOpportunities(actor)).toMatchObject([{ title: "Designer", companyName: "acme.test" }]);
  });
});
