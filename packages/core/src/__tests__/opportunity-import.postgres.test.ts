import { randomUUID } from "node:crypto";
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

  it("moves only the matching legacy shared-host posting to its supplied employer", async () => {
    const { workspaceId } = actor;
    const companyId = randomUUID();
    const canonicalDomain = "jobs.lever.co";
    const url = "https://jobs.lever.co/acme/1";
    const other = "https://jobs.lever.co/other/2";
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
