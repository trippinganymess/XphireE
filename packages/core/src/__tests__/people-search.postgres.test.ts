import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, createPool, type Database } from "@opportunity-os/db";
import {
  companies, contactPoints, evidence, opportunities, people, peopleSearchResults, peopleSearchRuns, users, workspaces
} from "@opportunity-os/db/schema";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalActor } from "../auth/local-owner";
import { beginPeopleSearch, completePeopleSearch, readPeopleSearchRun, readPersonResearchPrefill, startPeopleSearch } from "../agents/people-search";
import { planPeopleSources, scanPeopleSource } from "../agents/people-workflow";
import { fetchPage } from "../tools/fetch-page";

vi.mock("../tools/fetch-page", async (original) => ({
  ...await original<typeof import("../tools/fetch-page")>(),
  fetchPage: vi.fn()
}));

const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
const delivered = async () => {};

describe.skipIf(!databaseUrl)("people search in PostgreSQL (OPPORTUNITY_OS_E2E_DATABASE_URL)", () => {
  let db: Database;
  let dir: string;
  let snapshotPath: string;
  let actor: LocalActor;
  let opportunityId: string;
  const workspaceIds: string[] = [];

  async function newActor() {
    const workspaceId = randomUUID();
    await db.insert(workspaces).values({ id: workspaceId, slug: workspaceId, name: "People test" });
    workspaceIds.push(workspaceId);
    const userId = randomUUID();
    await db.insert(users).values({ id: userId, workspaceId, email: userId + "@test.example" });
    return { userId, workspaceId };
  }

  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_e2e")) throw new Error("Use a migrated _e2e database");
    vi.stubEnv("DATABASE_URL", databaseUrl);
    for (const key of ["AUTH_SECRET", "AUTH_LOCAL_PASSWORD", "ENCRYPTION_KEY"]) vi.stubEnv(key, randomBytes(32).toString("hex"));
    vi.stubEnv("EXA_API_KEY", "");
    dir = await mkdtemp(join(tmpdir(), "people-search-"));
    vi.stubEnv("DATA_SNAPSHOT_DIR", dir);
    snapshotPath = join(dir, "team.html");
    await writeFile(snapshotPath, `<html><body><ul>
      <li><a href="https://www.linkedin.com/in/maya-chen/">Maya Chen</a><span>Head of Design Systems</span></li>
      <li><a href="https://github.com/rowanellis">Rowan Ellis</a><span>Engineering Manager</span></li>
    </ul></body></html>`);
    db = createDb();
  });
  beforeEach(async () => {
    actor = await newActor();
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId, workspaceId: actor.workspaceId, canonicalDomain: "acme.example", name: "Acme"
    });
    opportunityId = randomUUID();
    await db.insert(opportunities).values({
      id: opportunityId, workspaceId: actor.workspaceId, companyId, dedupeKey: randomUUID(),
      type: "job", title: "Senior Design Systems Engineer", source: "test",
      canonicalUrl: "https://acme.example/careers/design-systems"
    });
    vi.mocked(fetchPage).mockImplementation(async (url) => ({
      sourceUrl: url,
      retrievedAt: new Date().toISOString(),
      contentHash: createHash("sha256").update(url).digest("hex"),
      snapshotPath,
      text: "Maya Chen\nHead of Design Systems\nRowan Ellis — Engineering Manager",
      hasPostingMetadata: false, postings: [],
      links: []
    }));
  });
  afterEach(async () => {
    vi.mocked(fetchPage).mockReset();
    if (workspaceIds.length) await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds.splice(0)));
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    if (db) await createPool().end();
    vi.unstubAllEnvs();
  });

  it("plans public pages, quarantines people, persists evidence and social contacts, and scopes reads", async () => {
    const run = await startPeopleSearch(actor, opportunityId, { searchEngine: "exa" }, delivered);
    expect(run).toMatchObject({ status: "queued", sourcesScanned: 0, results: [] });
    await beginPeopleSearch(run.id);
    const count = await planPeopleSources(run.id);
    expect(count).toBe(6);
    for (let index = 0; index < count; index++) await scanPeopleSource(run.id, index);
    await completePeopleSearch(run.id);

    const completed = await readPeopleSearchRun(actor, run.id);
    expect(completed).toMatchObject({
      status: "completed",
      sourcesScanned: 6,
      results: [
        { fullName: "Maya Chen", title: "Head of Design Systems", socials: [{ type: "linkedin", url: "https://linkedin.com/in/maya-chen" }] },
        { fullName: "Rowan Ellis", title: "Engineering Manager", socials: [{ type: "github", url: "https://github.com/rowanellis" }] }
      ]
    });
    expect(completed?.notices.join(" ")).toMatch(/Missing Key.*EXA_API_KEY/);
    expect(await db.select().from(people).where(eq(people.workspaceId, actor.workspaceId))).toHaveLength(2);
    expect(await db.select().from(contactPoints).where(eq(contactPoints.workspaceId, actor.workspaceId))).toHaveLength(2);
    expect(await db.select().from(evidence).where(eq(evidence.workspaceId, actor.workspaceId))).toHaveLength(12);
    expect(await db.select().from(peopleSearchResults).where(eq(peopleSearchResults.workspaceId, actor.workspaceId))).toHaveLength(2);

    const maya = completed!.results.find(({ fullName }) => fullName === "Maya Chen")!;
    expect(await readPersonResearchPrefill(actor, opportunityId, maya.personId, run.id)).toMatchObject({
      personId: maya.personId, fullName: "Maya Chen", title: "Head of Design Systems",
      sourceUrl: expect.stringMatching(/^https:\/\/acme\.example\//)
    });
    expect(await readPeopleSearchRun({ ...actor, userId: randomUUID() }, run.id)).toBeNull();
    expect(await readPersonResearchPrefill({ ...actor, workspaceId: randomUUID() }, opportunityId, maya.personId)).toBeNull();
  });

  it("keeps request keys idempotent and rejects a different request under the same key", async () => {
    const key = randomUUID();
    const first = await startPeopleSearch(actor, opportunityId, { searchEngine: "exa" }, delivered, key);
    const replay = await startPeopleSearch(actor, opportunityId, { searchEngine: "exa" }, delivered, key);
    expect(replay.id).toBe(first.id);
    await expect(startPeopleSearch(actor, opportunityId, { searchEngine: "tavily" }, delivered, key))
      .rejects.toMatchObject({ status: 409 });
    const runs = await db.select().from(peopleSearchRuns).where(eq(peopleSearchRuns.workspaceId, actor.workspaceId));
    expect(runs).toHaveLength(1);
  });
});
