import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, createPool, type Database } from "@opportunity-os/db";
import { agentRuns, auditLogs, companies, discoveryResults, discoveryRuns, evidence, opportunities, targetProfiles, users, workspaces } from "@opportunity-os/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { beginDiscovery, claimDiscoveryDeliveries, completeDiscovery, deliverDiscovery, failDiscovery, readDiscoveryRun, startDiscoveryRun, stopDiscoveryRun } from "../agents/discovery";
import { type DiscoveryRequest } from "../agents/discovery-plan";
import { planDiscoverySources, scanDiscoverySource } from "../agents/discovery-workflow";
import type { LocalActor } from "../auth/local-owner";
import { importOpportunities } from "../domain/opportunity-import";
import { providerCredentialInputSchema, saveProviderConfig } from "../providers/provider-config";
import * as network from "../security/ssrf";
import * as adapters from "../tools/discovery-sources";
import { writeSnapshot } from "../tools/snapshot-store";

const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
const board = { provider: "lever", token: "acme", domain: "acme.example", company: "Acme" } as const;
const query = "Find remote engineers at Acme";
const postingUrl = "https://jobs.lever.co/acme/post-1";
const feedUrl = "https://api.lever.co/v0/postings/acme?mode=json";
const postedAt = new Date().toISOString();
const delivered = async () => {};

describe.skipIf(!databaseUrl)("durable discovery in PostgreSQL (OPPORTUNITY_OS_E2E_DATABASE_URL)", () => {
  let db: Database;
  let dir: string;
  let actor: LocalActor;
  const workspaceIds: string[] = [];
  async function newActor(workspaceId = randomUUID() as string) {
    if (!workspaceIds.includes(workspaceId)) {
      await db.insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "Discovery test" });
      workspaceIds.push(workspaceId);
    }
    const userId = randomUUID();
    await db.insert(users).values({ id: userId, workspaceId, email: userId + "@test.example" });
    return { userId, workspaceId };
  }
  async function candidate(title = "Senior Software Engineer", boardRevision = "one"): Promise<adapters.DiscoveryCandidate> {
    const bytes = Buffer.from(JSON.stringify({ title, revision: boardRevision, description: "<b>source-only text</b>" }));
    return { title, company: "Acme", domain: board.domain, url: postingUrl, externalId: "post-1", location: "Remote",
      postedAt, source: "lever", summary: title + " · Remote. Posting mentions TypeScript.",
      contentHash: createHash("sha256").update(title).digest("hex"), evidence: await writeSnapshot(bytes, feedUrl, dir) };
  }
  async function started(input: DiscoveryRequest) {
    const run = await startDiscoveryRun(actor, input, delivered);
    await beginDiscovery(run.id);
    const count = await planDiscoverySources(run.id);
    return { id: run.id, count };
  }
  async function crawl(input: DiscoveryRequest = { query, board }) {
    const { id, count } = await started(input);
    for (let i = 0; i < count; i++) await scanDiscoverySource(id, i);
    await completeDiscovery(id);
    return (await readDiscoveryRun(actor, id))!;
  }
  const postings = () => db.select().from(opportunities).where(eq(opportunities.workspaceId, actor.workspaceId));
  const proofs = () => db.select().from(evidence).where(eq(evidence.workspaceId, actor.workspaceId));
  const audits = (action: string) => db.select().from(auditLogs)
    .where(and(eq(auditLogs.workspaceId, actor.workspaceId), eq(auditLogs.action, action)));

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_e2e")) throw new Error("Use a migrated _e2e database");
    vi.stubEnv("DATABASE_URL", databaseUrl);
    for (const key of ["AUTH_SECRET", "AUTH_LOCAL_PASSWORD", "ENCRYPTION_KEY"]) vi.stubEnv(key, randomBytes(32).toString("hex"));
    vi.stubEnv("EXA_API_KEY", "");
    vi.stubEnv("AI_PROVIDER_FAST", "mock");
    dir = await mkdtemp(join(tmpdir(), "opportunity-discovery-"));
    vi.stubEnv("DATA_SNAPSHOT_DIR", dir);
    db = createDb();
  });
  beforeEach(async () => { actor = await newActor(); });
  afterEach(async () => {
    vi.restoreAllMocks();
    if (workspaceIds.length) await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds.splice(0)));
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    if (db) await createPool().end();
    vi.unstubAllEnvs();
  });

  it("scopes profile selection, reads, duplicate intake and auditing to the authenticated requester", async () => {
    const peer = await newActor(actor.workspaceId);
    const other = await newActor();
    const targetProfileId = randomUUID();
    await db.insert(targetProfiles).values({ ...actor, id: targetProfileId, label: "Mine", roleTitles: ["Engineer"] });
    const input = { query, targetProfileId };
    const key = randomUUID();
    const [first, replay] = await Promise.all([1, 2].map(() => startDiscoveryRun(actor, input, delivered, key)));
    expect(first!.id).toBe(replay!.id);
    expect(await audits("discovery.requested")).toHaveLength(1);
    expect(await startDiscoveryRun(actor, input, delivered, key)).toMatchObject({ id: first!.id, status: "queued" });
    await expect(startDiscoveryRun(actor, { query: "Designers" }, delivered, key)).rejects.toMatchObject({ status: 409 });
    for (const unrelated of [peer, other]) {
      expect(await readDiscoveryRun(unrelated, first!.id)).toBeNull();
      await expect(startDiscoveryRun(unrelated, input, delivered)).rejects.toMatchObject({ status: 404 });
      expect((await startDiscoveryRun(unrelated, { query }, delivered, key)).id).not.toBe(first!.id);
    }
    await db.delete(targetProfiles).where(eq(targetProfiles.id, targetProfileId));
    expect((await startDiscoveryRun(actor, input, delivered, key)).id).toBe(first!.id);
    const saved = await db.query.discoveryRuns.findFirst({ where: eq(discoveryRuns.id, first!.id) });
    expect(saved).toMatchObject({ userId: actor.userId, workspaceId: actor.workspaceId, targetProfileId: null,
      criteriaJson: { profile: { roleTitles: ["Engineer"] } } });
  });

  it("claims due retries after unconfirmed delivery, supports same-key retry and throttles stale acknowledged jobs", async () => {
    const key = randomUUID();
    const offline = vi.fn(async () => { throw new Error("provider-secret"); });
    const failed = await startDiscoveryRun(actor, { query, searchEngine: "exa" }, offline, key);
    expect(failed).toMatchObject({ status: "queued", step: "Worker delivery will retry" });
    expect(failed.notices.join(" ")).toMatch(/Inngest could not confirm delivery/);
    expect(JSON.stringify(failed)).not.toContain("provider-secret");
    const id = failed.id;
    const makeDue = () => db.update(discoveryRuns).set({ nextDeliveryAt: new Date(0) }).where(eq(discoveryRuns.id, id));
    expect(await claimDiscoveryDeliveries({ id })).toEqual([]);
    await makeDue();
    const competing = await Promise.all([claimDiscoveryDeliveries({ id }), claimDiscoveryDeliveries({ id })]);
    expect(competing.flat()).toEqual([{ id, attempt: 2 }]);
    expect(await claimDiscoveryDeliveries({ id })).toEqual([]);
    await deliverDiscovery(competing.flat()[0]!, offline);
    await deliverDiscovery(competing.flat()[0]!, offline);
    expect(offline).toHaveBeenCalledTimes(2);
    // The automatic retry did not need a user request; an explicit replay now bypasses its backoff.
    const accepted = await startDiscoveryRun(actor, { query, searchEngine: "exa" }, delivered, key);
    expect(accepted).toMatchObject({ id, status: "queued", step: "Waiting for the discovery worker", notices: [] });
    const ack = await db.query.discoveryRuns.findFirst({ where: eq(discoveryRuns.id, id) });
    expect(ack?.deliveryAttempts).toBe(3);
    expect(ack!.nextDeliveryAt!.getTime() - ack!.lastDeliveryAttemptAt!.getTime()).toBeGreaterThan(4 * 60_000);
    expect(await claimDiscoveryDeliveries({ id })).toEqual([]);
    await db.update(discoveryRuns).set({ createdAt: new Date(Date.now() - 65_000) }).where(eq(discoveryRuns.id, accepted.id));
    expect((await readDiscoveryRun(actor, accepted.id))?.notices.join(" ")).toMatch(/still waiting/);
    await makeDue();
    const [stale] = await claimDiscoveryDeliveries({ id });
    expect(stale).toEqual({ id, attempt: 4 });
    expect(await claimDiscoveryDeliveries({ id })).toEqual([]);
    await beginDiscovery(accepted.id);
    await deliverDiscovery(stale!, offline);
    expect(offline).toHaveBeenCalledTimes(2);
    expect(await planDiscoverySources(accepted.id)).toBe(0);
    await completeDiscovery(accepted.id);
    await failDiscovery(accepted.id);
    const completed = await readDiscoveryRun(actor, accepted.id);
    expect(completed).toMatchObject({ status: "completed", sourcesScanned: 0, results: [] });
    expect(completed?.notices.join(" ")).toMatch(/Missing Key.*EXA_API_KEY/);
    expect(await audits("discovery.completed")).toHaveLength(1);
  });

  it("renews unchanged content after expiry, linking a stale replay to its own immutable observation", async () => {
    const current = await candidate();
    const oldTime = new Date(Date.parse(current.evidence.retrievedAt) - 31 * 86_400_000).toISOString();
    const old = { ...current, evidence: { ...current.evidence, retrievedAt: oldTime } };
    const source = vi.spyOn(adapters, "discoverBoard").mockResolvedValueOnce({ candidates: [old] });
    const first = await crawl();
    source.mockResolvedValueOnce({ candidates: [current] });
    const refreshed = await crawl();
    source.mockResolvedValue({ candidates: [old] });
    const replay = await crawl();
    const rows = await proofs();
    expect(rows).toHaveLength(2);
    const historical = rows.find((row) => row.retrievedAt.toISOString() === oldTime)!;
    const fresh = rows.find((row) => row.retrievedAt.toISOString() === current.evidence.retrievedAt)!;
    expect(historical.contentHash).toBe(fresh.contentHash);
    expect(historical.snapshotPath).toBe(fresh.snapshotPath);
    expect(historical.expiresAt.getTime()).toBeLessThan(Date.now());
    expect(fresh.expiresAt.getTime()).toBeGreaterThan(Date.now());
    for (const [run, observation] of [[first, historical], [refreshed, fresh], [replay, historical]] as const) {
      expect(await db.query.discoveryResults.findFirst({ where: eq(discoveryResults.runId, run.id) })).toMatchObject({ evidenceId: observation.id });
    }
    expect(await postings()).toMatchObject([{ id: first.results[0]!.id, lastObservedAt: fresh.retrievedAt }]);
  });

  it("uses a workspace-saved OpenRouter key for audited free extraction in the discovery worker", async () => {
    const previousModel = process.env.AI_MODEL_FAST;
    vi.stubEnv("AI_PROVIDER_FAST", undefined);
    vi.stubEnv("AI_MODEL_FAST", undefined);
    const credential = `fixture-${randomUUID()}`;
    const chatUrl = "https://openrouter.ai/api/v1/chat/completions";
    const fetch = vi.spyOn(network, "guardedFetch").mockImplementation(async (url) => {
      const response = url === feedUrl
        ? [{ id: "post-1", text: "Remote Software Engineer", categories: { location: "Remote" }, hostedUrl: postingUrl }]
        : url === chatUrl
          ? { choices: [{ message: { content: JSON.stringify({ titleIndex: 0, locationIndex: 0 }) } }],
            usage: { prompt_tokens: 24, completion_tokens: 8 } }
          : undefined;
      if (!response) throw new Error("Unexpected fixture request");
      return { url, status: 200, headers: new Headers({ "content-type": "application/json" }), body: Buffer.from(JSON.stringify(response)) };
    });
    try {
      await saveProviderConfig(actor, providerCredentialInputSchema.parse({
        providerKey: "openrouter", values: { OPENROUTER_API_KEY: credential }
      }));
      const run = await crawl();
      expect(run).toMatchObject({ status: "completed", results: [{ title: "Remote Software Engineer", canonicalUrl: postingUrl }] });
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([feedUrl, chatUrl]);
      const [, request] = fetch.mock.calls[1]!;
      expect(request?.headers?.authorization).toBe(`Bearer ${credential}`);
      expect(request?.body).not.toContain(credential);
      expect(JSON.parse(request!.body!)).toMatchObject({ model: "openrouter/free",
        provider: { max_price: { prompt: 0, completion: 0, request: 0 }, require_parameters: true } });
      const modelRuns = await db.select().from(agentRuns).where(eq(agentRuns.runId, run.id));
      expect(modelRuns).toMatchObject([{ workspaceId: actor.workspaceId, status: "succeeded", costUsd: 0,
        model: "openrouter/openrouter/free", tokensIn: 24, tokensOut: 8 }]);
      expect(JSON.stringify(modelRuns)).not.toContain(credential);
    } finally {
      vi.stubEnv("AI_PROVIDER_FAST", "mock");
      vi.stubEnv("AI_MODEL_FAST", previousModel);
    }
  });

  it("reconciles imports, timestamp-reordered recrawls and repeat deliveries against immutable run results", async () => {
    await importOpportunities(actor, { kind: "url", domain: board.domain, url: postingUrl + "?utm_source=paste" });
    const [original] = await postings();
    const first = await candidate();
    const source = vi.spyOn(adapters, "discoverBoard").mockResolvedValue({ candidates: [first] });
    const { id, count } = await started({ query, board });
    expect(count).toBe(1);
    await Promise.all([scanDiscoverySource(id, 0), scanDiscoverySource(id, 0)]);
    await scanDiscoverySource(id, 0);
    await completeDiscovery(id);
    expect(await readDiscoveryRun(actor, id)).toMatchObject({ status: "completed", sourcesScanned: 1,
      results: [{ id: original!.id, canonicalUrl: postingUrl, title: first.title }] });
    expect(await audits("discovery.source_processed")).toHaveLength(1);
    expect(await proofs()).toHaveLength(1);
    expect((await crawl()).results).toHaveLength(1);
    expect(await proofs()).toHaveLength(1);
    const [proof] = await proofs();
    expect(proof).toMatchObject({ snapshotPath: first.evidence.snapshotPath, entityId: original!.id,
      title: first.title, sourceUrl: feedUrl, retrievedAt: new Date(first.evidence.retrievedAt) });
    expect(createHash("sha256").update(await readFile(proof!.snapshotPath!)).digest("hex")).toBe(proof!.contentHash);

    const unchanged = await candidate(first.title, "an unrelated board change");
    source.mockResolvedValue({ candidates: [{ ...unchanged, url: postingUrl + "?utm_medium=email" }] });
    await crawl();
    expect(await postings()).toMatchObject([{ id: original!.id, lastChangeType: "unchanged", contentHash: first.contentHash }]);
    expect(await proofs()).toHaveLength(2);
    const renamed = await candidate("Staff Software Engineer", "renamed");
    source.mockResolvedValue({ candidates: [renamed] });
    await crawl();
    source.mockResolvedValue({ candidates: [first] });
    await crawl();
    expect(await postings()).toMatchObject([{ id: original!.id, title: renamed.title, lastChangeType: "updated", contentHash: renamed.contentHash }]);
    expect(await proofs()).toHaveLength(3);
    expect(await importOpportunities(actor, { kind: "url", domain: board.domain, url: postingUrl + "?utm_source=replay" }))
      .toEqual({ unchanged: 1, created: 0, updated: 0 });
    expect((await readDiscoveryRun(actor, id))?.results[0]?.title).toBe(first.title);
    expect(await db.select().from(discoveryResults).where(eq(discoveryResults.runId, id))).toMatchObject([{ evidenceId: proof!.id }]);
  });

  it("adds an ATS identity from an older observation without reverting the newer posting or duplicating a moved URL", async () => {
    const employerUrl = "https://careers.acme.example/jobs/1";
    const recent = { ...await candidate("Current Engineer"), domain: "careers.acme.example", url: employerUrl,
      externalId: undefined, source: "web_page" };
    vi.spyOn(adapters, "discoverPage").mockResolvedValue({ candidates: [recent] });
    const before = await crawl({ query: "Find engineers at " + employerUrl });
    const older = { ...await candidate("Earlier Engineer"), url: employerUrl };
    older.evidence.retrievedAt = new Date(Date.parse(recent.evidence.retrievedAt) - 60_000).toISOString();
    const ats = vi.spyOn(adapters, "discoverBoard").mockResolvedValue({ candidates: [older] });
    await crawl();
    const id = before.results[0]!.id;
    expect(await postings()).toMatchObject([{ id, title: recent.title, externalId: older.externalId,
      lastObservedAt: new Date(recent.evidence.retrievedAt) }]);
    ats.mockResolvedValue({ candidates: [await candidate("Moved Engineer")] });
    await crawl();
    expect(await postings()).toMatchObject([{ id, title: "Moved Engineer", canonicalUrl: postingUrl }]);
  });

  it("targets vacancy pages and saves only grounded open-source jobs from DuckDuckGo", async () => {
    const url = "https://careers.acme.example/jobs/engineer";
    const other = "https://careers.acme.example/jobs/analyst";
    const general = "https://careers.acme.example/jobs/general";
    const search = vi.spyOn(adapters, "searchDiscoveryUrls").mockResolvedValue({ urls: [url, other, general] });
    vi.spyOn(network, "guardedPageFetch").mockImplementation(async (page) => ({
      url: page, status: 200, headers: new Headers({ "content-type": "text/html" }),
      body: Buffer.from(page === general
        ? "<main><h1>Job title: Spontaneous Application</h1><p>Open source projects.</p></main>"
        : page === url
        ? "<main><h1>Job title: Platform Engineer</h1><p>Maintain open-source libraries.</p></main>"
        : "<main><h1>Job title: Analyst</h1><p>Open role for a data source analyst.</p></main>")
    }));
    const run = await crawl({ query: "open source jobs", searchEngine: "duckduckgo" });
    expect(search).toHaveBeenCalledWith('"open source" jobs "apply for this job"', expect.objectContaining({
      keywords: expect.arrayContaining(["open source", "open-source"])
    }));
    expect(run.results).toMatchObject([{ title: "Platform Engineer", canonicalUrl: url }]);
    expect(await proofs()).toMatchObject([{ sourceUrl: url }]);
  });

  it("relaxes an empty keyless posting search without spending paid provider credits", async () => {
    const search = vi.spyOn(adapters, "searchDiscoveryUrls").mockResolvedValue({ urls: [] });
    await crawl({ query: "rust jobs", searchEngine: "searxng" });
    expect(search.mock.calls.map(([query]) => query)).toEqual(['rust jobs "apply for this job"', "rust jobs"]);
    search.mockClear();
    await crawl({ query: "rust jobs", searchEngine: "tavily" });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("distinguishes denied and expired postings without exposing source details", async () => {
    vi.spyOn(adapters, "discoverPage")
      .mockRejectedValueOnce(new Error("Source path is disallowed by robots.txt."))
      .mockRejectedValueOnce(new Error("Source returned HTTP 410."))
      .mockRejectedValueOnce(new Error("Source returned HTTP 403."));
    const run = await crawl({ query: "https://a.example/1 https://b.example/2 https://c.example/3" });
    expect(run.notices).toEqual([
      "Skipped the public page at a.example under its robots.txt rules.",
      "The public page at b.example is no longer available.",
      "Access to the public page at c.example was denied or rate limited."
    ]);
  });

  it.each([["low", 5, 1], ["mid", 10, 1], ["high", 25, 3], ["xhigh", 50, 5]] as const)(
    "bounds %s search rounds and deduplicates results", async (effort, expected, calls) => {
      let page = 0;
      const search = vi.spyOn(adapters, "searchDiscoveryUrls").mockImplementation(async () => ({
        urls: Array.from({ length: 12 }, () => "https://acme.example/jobs/" + ++page)
      }));
      const { count } = await started({ query, effort });
      expect(count).toBe(expected);
      expect(new Set(search.mock.calls.map(([value]) => value)).size).toBe(calls);
    });

  it("persists rounds, skips seen URLs and stops at the exact number of unique matching jobs", async () => {
    const first = await candidate();
    const second = { ...first, externalId: "post-2", url: "https://jobs.lever.co/acme/post-2" };
    const third = { ...first, externalId: "post-3", url: "https://jobs.lever.co/acme/post-3" };
    const search = vi.spyOn(adapters, "searchDiscoveryUrls").mockResolvedValueOnce({ urls: [first.url, first.url] })
      .mockResolvedValueOnce({ urls: [first.url, second.url, third.url] });
    const fetch = vi.spyOn(adapters, "discoverPage").mockResolvedValueOnce({ candidates: [first, first] })
      .mockResolvedValueOnce({ candidates: [first, second, third] });
    const run = await crawl({ query, effort: "persistent", goal: 2 });
    expect(run).toMatchObject({ status: "queued", effort: "persistent", goal: 2, round: 2, sourcesScanned: 1 });
    expect(run.results).toHaveLength(1);
    const { id } = run;
    expect(await claimDiscoveryDeliveries({ id })).toEqual([]);
    expect(await beginDiscovery(id, 1)).toBe(false);
    await db.update(discoveryRuns).set({ nextDeliveryAt: new Date(0) }).where(eq(discoveryRuns.id, id));
    const [claim] = await claimDiscoveryDeliveries({ id });
    const dispatch = vi.fn(delivered);
    await deliverDiscovery(claim!, dispatch);
    expect(dispatch).toHaveBeenCalledWith(id, 2, 2);
    expect(await beginDiscovery(id, 2)).toBe(true);
    await failDiscovery(id, 1);
    expect(await planDiscoverySources(id)).toBe(2);
    expect(search.mock.calls[0]![0]).not.toBe(search.mock.calls[1]![0]);
    expect(await scanDiscoverySource(id, 0)).toBe(true);
    await scanDiscoverySource(id, 1);
    await completeDiscovery(id, 2);
    expect(fetch).toHaveBeenCalledTimes(2);
    const final = await readDiscoveryRun(actor, id);
    expect(final).toMatchObject({ status: "completed", step: "Job goal reached", sourcesScanned: 2, stopped: false });
    expect(final?.results).toHaveLength(2);
    expect(await postings()).toHaveLength(2);
    expect(await audits("discovery.completed")).toHaveLength(1);
  });

  it("keeps existing leads and rejects an in-flight page commit after Stop", async () => {
    const first = await candidate();
    const second = { ...first, externalId: "post-2", url: "https://jobs.lever.co/acme/post-2" };
    vi.spyOn(adapters, "searchDiscoveryUrls").mockResolvedValue({ urls: [first.url, second.url] });
    const { id } = await started({ query, effort: "persistent", goal: 5 });
    vi.spyOn(adapters, "discoverPage").mockResolvedValueOnce({ candidates: [first] }).mockImplementationOnce(async () => {
      await stopDiscoveryRun(actor, id);
      return { candidates: [second] };
    });
    await scanDiscoverySource(id, 0);
    await scanDiscoverySource(id, 1);
    await completeDiscovery(id, 1);
    expect(await readDiscoveryRun(actor, id)).toMatchObject({
      status: "completed", stopped: true, results: [{ canonicalUrl: first.url }], sourcesScanned: 1
    });
    expect(await postings()).toHaveLength(1);
    expect(await proofs()).toHaveLength(1);
  });

  it("schedules quick variant rounds, backs off after empty cycles, and allows only the owner to stop further deliveries", async () => {
    vi.spyOn(adapters, "searchDiscoveryUrls").mockResolvedValue({ urls: [] });
    const { id } = await crawl({ query, effort: "persistent", goal: 10 });
    const row = await db.query.discoveryRuns.findFirst({ where: eq(discoveryRuns.id, id) });
    expect(row!.nextDeliveryAt!.getTime()).toBeGreaterThan(Date.now() + 4_000);
    expect(row!.nextDeliveryAt!.getTime()).toBeLessThan(Date.now() + 15_000);
    expect(await stopDiscoveryRun(await newActor(actor.workspaceId), id)).toBeNull();
    expect(await stopDiscoveryRun(actor, id)).toMatchObject({ stopped: true, status: "completed" });
    expect(await beginDiscovery(id, 2)).toBe(false);
    expect(await claimDiscoveryDeliveries({ id })).toEqual([]);
    await stopDiscoveryRun(actor, id);
    expect(await audits("discovery.stopped")).toHaveLength(1);
  });

  it("plans from known boards, expands the goal, checks target constraints, and keeps useful results when another source fails", async () => {
    await db.insert(companies).values({ workspaceId: actor.workspaceId, canonicalDomain: board.domain, name: board.company,
      atsProvider: board.provider, atsBoardToken: board.token });
    const targetProfileId = randomUUID();
    await db.insert(targetProfiles).values({ ...actor, id: targetProfileId, label: "Backend", roleTitles: ["Software Engineer"],
      seniority: ["Senior"], locations: ["Remote"], mustHaveKeywords: ["TypeScript"], exclusionKeywords: ["Unpaid"],
      industries: ["Developer tools"], remotePolicy: "remote", postedWithinDays: 7 });
    const good = await candidate();
    const search = vi.spyOn(adapters, "searchDiscoveryUrls").mockResolvedValue({ urls: ["https://careers.example/jobs/2"] });
    const boardLookup = vi.spyOn(adapters, "discoverBoard").mockResolvedValue({ candidates: [
      good, { ...good, title: "Software Designer" }, { ...good, location: "Onsite" },
      { ...good, summary: "Unpaid TypeScript placement" }, { ...good, summary: "Java only" },
      { ...good, postedAt: "2000-01-01T00:00:00Z" }, { ...good, company: "Other", domain: "other.test" },
      { ...good, url: postingUrl + "?session_id=private-capability" },
      { ...good, url: postingUrl + "#/apply?session_id=private-capability" }
    ] });
    vi.spyOn(adapters, "discoverPage").mockRejectedValue(new Error("credential-in-internal-error"));
    const { id, count } = await started({ query, targetProfileId });
    expect(count).toBe(2);
    expect(search.mock.calls[0]?.[0]).toMatch(/Software Engineer.*TypeScript.*Developer tools/);
    await scanDiscoverySource(id, 0);
    expect(boardLookup).toHaveBeenCalledWith(board, expect.objectContaining({ workspaceId: actor.workspaceId, runId: id,
      keywords: expect.arrayContaining(["Unpaid", "TypeScript", "Developer tools"]), boards: [board] }));
    const partial = await readDiscoveryRun(actor, id);
    expect(partial).toMatchObject({ status: "running", sourcesScanned: 1, results: [{ title: good.title }] });
    await expect(completeDiscovery(id)).rejects.toThrow(/unprocessed/);
    await scanDiscoverySource(id, 1);
    await completeDiscovery(id);
    const completed = await readDiscoveryRun(actor, id);
    expect(completed).toMatchObject({ status: "completed", sourcesScanned: 2, results: partial!.results });
    expect(completed?.notices.join(" ")).toMatch(/careers.example.*could not be processed/);
    expect(JSON.stringify(completed)).not.toMatch(/private-capability|credential-in-internal-error|source-only text|snapshotPath|criteriaJson/);
    expect(await audits("discovery.created")).toHaveLength(1);
    expect(await audits("discovery.updated")).toHaveLength(0);
    expect(await audits("discovery.unchanged")).toHaveLength(0);
  });

  it("rolls back an interrupted source commit and retries an explicit URL from its original plan", async () => {
    const page = await candidate();
    const broken = { ...page, evidence: { ...page.evidence, snapshotPath: "invalid\u0000path" } };
    const fetch = vi.spyOn(adapters, "discoverPage").mockResolvedValueOnce({ candidates: [broken] }).mockResolvedValue({ candidates: [page] });
    const search = vi.spyOn(adapters, "searchDiscoveryUrls");
    const { id, count } = await started({ query: "Find engineers at https://acme.example/careers/job-one." });
    expect(count).toBe(1);
    expect(search).not.toHaveBeenCalled();
    await expect(scanDiscoverySource(id, 0)).rejects.toThrow();
    expect(await postings()).toHaveLength(0);
    expect(await proofs()).toHaveLength(0);
    expect(await audits("discovery.source_processed")).toHaveLength(0);
    expect(await readDiscoveryRun(actor, id)).toMatchObject({ sourcesScanned: 0, results: [] });
    await scanDiscoverySource(id, 0);
    await completeDiscovery(id);
    expect(fetch.mock.calls[1]?.[0]).toBe("https://acme.example/careers/job-one");
    expect(await postings()).toHaveLength(1);
    expect(await proofs()).toHaveLength(1);
    expect(await audits("discovery.source_processed")).toHaveLength(1);
  });
});
