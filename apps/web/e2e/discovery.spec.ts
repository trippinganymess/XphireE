import { randomUUID } from "node:crypto";
import { createDb, createPool } from "@opportunity-os/db";
import { expect, test, type Page } from "@playwright/test";
import { cacheSnapshot, writeSnapshot } from "../../../packages/core/src/tools/snapshot-store";
import { signIn } from "./sign-in";

async function openDiscover(page: Page) {
  await page.getByRole("navigation").getByRole("link", { name: "Discover" }).click();
  return page.getByRole("search", { name: "Find opportunities" });
}

async function submitSearch(page: Page, query: string) {
  const form = page.getByRole("search", { name: "Find opportunities" });
  await form.getByLabel("Search opportunities").fill(query);
  const [response] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/discover" && response.request().method() === "POST"),
    form.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  return response;
}

test("the worker uses the web search engine selected in Discover", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  const form = await openDiscover(page);
  await form.getByLabel("Web search engine").selectOption({ label: "Tavily" });
  const query = "Find remote product design roles at climate tech companies";
  const created = await submitSearch(page, query);
  expect(created.ok()).toBe(true);
  expect(created.request().postDataJSON()).toEqual({ query, searchEngine: "tavily" });
  const { run } = await created.json();
  await expect(page).toHaveURL((url) => url.searchParams.get("run") === run.id);

  const progress = page.getByRole("region", { name: "Search progress" });
  await expect(progress.getByText("Completed", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(progress.getByText("0 sources scanned")).toBeVisible();
  await expect(progress.getByRole("region", { name: "Provider notices" })).toContainText(/missing key.*TAVILY_API_KEY/i);
  await expect(page.getByRole("region", { name: "Search results" })).toContainText("No opportunities found for this search.");

  const persisted = await page.request.get(`/api/discover/${run.id}`);
  expect(persisted.ok()).toBe(true);
  expect((await persisted.json()).run).toMatchObject({
    id: run.id, status: "completed", sourcesScanned: 0, results: [],
    notices: expect.arrayContaining([expect.stringMatching(/missing key.*TAVILY_API_KEY/i)]),
  });
});

test("web search effort maps to its budget and the default mid effort is omitted (browser fixture)", async ({ page }) => {
  await signIn(page);
  const form = await openDiscover(page);
  const effort = form.getByRole("group", { name: "Search effort" });
  await expect(effort.getByRole("radio", { name: "Mid" })).toBeChecked();
  await expect(form.getByText("Web budget: up to 10 URLs from 1 search query.")).toBeVisible();

  const submissions: unknown[] = [];
  await page.route("**/api/discover", (route) => {
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { run: { id: randomUUID() } } });
  });
  await page.route("**/api/discover/*", (route) => route.fulfill({ json: { run: {
    id: new URL(route.request().url()).pathname.split("/").pop(),
    status: "completed", step: "Discovery complete", sourcesScanned: 0, notices: [],
    effort: "mid", goal: null, round: 1, stopped: false, results: [],
  } } }));

  await submitSearch(page, "Find product design roles");
  await expect(page.getByRole("region", { name: "Search progress" }).getByText("Completed", { exact: true })).toBeVisible();

  await effort.getByRole("radio", { name: "Low" }).check();
  await expect(form.getByText("Web budget: up to 5 URLs from 1 search query.")).toBeVisible();
  await submitSearch(page, "Find product design roles");

  await effort.getByRole("radio", { name: "High", exact: true }).check();
  await expect(form.getByText("Web budget: up to 25 URLs from up to 3 search queries.")).toBeVisible();
  await submitSearch(page, "Find product design roles");

  await effort.getByRole("radio", { name: "XHigh" }).check();
  await expect(form.getByText("Web budget: up to 50 URLs from up to 5 search queries.")).toBeVisible();
  await submitSearch(page, "Find product design roles");

  expect(submissions).toEqual([
    { query: "Find product design roles", searchEngine: "duckduckgo" },
    { query: "Find product design roles", effort: "low", searchEngine: "duckduckgo" },
    { query: "Find product design roles", effort: "high", searchEngine: "duckduckgo" },
    { query: "Find product design roles", effort: "xhigh", searchEngine: "duckduckgo" },
  ]);
});

test("a persistent search shows unique progress and stops through the run endpoint (browser fixture)", async ({ page }) => {
  await signIn(page);
  const form = await openDiscover(page);
  const id = randomUUID();
  const results = [
    { id: randomUUID(), title: "Climate product designer", companyName: "Northwind", canonicalUrl: "https://northwind.example/jobs/design", source: "greenhouse" },
    { id: randomUUID(), title: "Sustainability design lead", companyName: "Contoso", canonicalUrl: "https://contoso.example/jobs/design", source: "lever" },
  ];
  const submissions: unknown[] = [];
  let stopped = false;
  await page.route("**/api/discover", (route) => {
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { run: { id } } });
  });
  await page.route(`**/api/discover/${id}`, (route) => {
    if (route.request().method() === "DELETE") {
      stopped = true;
      return route.fulfill({ json: { run: {
        id, status: "completed", step: "Stopped", sourcesScanned: 12, notices: [],
        effort: "persistent", goal: 50, round: 2, stopped: true, results,
      } } });
    }
    return route.fulfill({ json: { run: stopped ? {
      id, status: "completed", step: "Stopped", sourcesScanned: 12, notices: [],
      effort: "persistent", goal: 50, round: 2, stopped: true, results,
    } : {
      id, status: "running", step: "Scanning round 2", sourcesScanned: 12, notices: [],
      effort: "persistent", goal: 50, round: 2, stopped: false, results,
    } } });
  });

  await form.getByRole("radio", { name: "Persistent" }).check();
  const goal = form.getByLabel("Result goal");
  await expect(goal).toHaveValue("20");
  await goal.fill("50");
  await expect(form.getByText(/Each round scans up to 10 URLs.*ongoing API credits/)).toBeVisible();
  await submitSearch(page, "Find climate product design roles");
  expect(submissions).toEqual([{
    query: "Find climate product design roles", effort: "persistent", goal: 50, searchEngine: "duckduckgo",
  }]);

  const progress = page.getByRole("region", { name: "Search progress" });
  await expect(progress.getByRole("status")).toContainText("2 of 50 unique results");
  await expect(progress.getByText("Round 2", { exact: true })).toBeVisible();
  const bar = progress.getByRole("progressbar", { name: "Unique results collected" });
  await expect(bar).toHaveAttribute("aria-valuenow", "2");
  await expect(bar).toHaveAttribute("aria-valuemax", "50");

  const deleted = page.waitForResponse((response) =>
    response.request().method() === "DELETE" && new URL(response.url()).pathname === `/api/discover/${id}`);
  await progress.getByRole("button", { name: "Stop search" }).click();
  expect((await deleted).status()).toBe(200);
  await expect(progress.getByText("Stopped", { exact: true })).toBeVisible();
  await expect(progress.getByRole("status")).toContainText("Stopped early");
  await expect(progress.getByRole("status")).toContainText("2 of 50 unique results");
  await expect(progress.getByRole("button", { name: "Stop search" })).toHaveCount(0);
});

test("explicit URLs and Hacker News hide effort controls and omit effort from the request (browser fixture)", async ({ page }) => {
  await signIn(page);
  const form = await openDiscover(page);
  const effort = form.getByRole("group", { name: "Search effort" });
  await expect(effort).toBeVisible();

  const submissions: unknown[] = [];
  await page.route("**/api/discover", (route) => {
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { run: { id: randomUUID() } } });
  });
  await page.route("**/api/discover/*", (route) => route.fulfill({ json: { run: {
    id: new URL(route.request().url()).pathname.split("/").pop(),
    status: "completed", step: "Discovery complete", sourcesScanned: 0, notices: [],
    effort: "mid", goal: null, round: 1, stopped: false, results: [],
  } } }));

  const url = "https://northwind.example/jobs/product-designer";
  await form.getByLabel("Search opportunities").fill(url);
  await expect(effort).toHaveCount(0);
  await submitSearch(page, url);
  await expect(page.getByRole("region", { name: "Search progress" }).getByText("Completed", { exact: true })).toBeVisible();

  await form.getByLabel("Search opportunities").fill("Security engineering roles");
  await form.getByLabel("Search Hacker News hiring threads").check();
  await expect(effort).toHaveCount(0);
  await submitSearch(page, "Security engineering roles");
  expect(submissions).toEqual([
    { query: url },
    { query: "Security engineering roles", source: "hacker_news" },
  ]);
});

test("a cached posting goes through the worker and retains one opportunity and evidence record on recrawl", async ({ page }) => {
  test.setTimeout(150_000);
  const snapshotDir = process.env.DATA_SNAPSHOT_DIR;
  const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
  if (!snapshotDir || !databaseUrl) throw new Error("The Playwright snapshot directory and database are required.");
  const title = "Platform Engineer";
  const url = `https://northwind-${randomUUID()}.example/jobs/platform-engineer`;
  const html = `<!doctype html><html><body><main><h1>Job title: ${title}</h1><p>Location: Remote</p>
    <p>We are hiring a platform engineer to build data services. Apply now.</p></main></body></html>`;
  const snapshot = await writeSnapshot(Buffer.from(html), url, snapshotDir);
  await cacheSnapshot(snapshotDir, url, snapshot, "html", "utf-8");

  await signIn(page);
  await openDiscover(page);
  const query = `Find a platform engineer role at ${url}`;
  const created = await submitSearch(page, query);
  expect(created.ok()).toBe(true);
  const { run: first } = await created.json();
  const progress = page.getByRole("region", { name: "Search progress" });
  await expect(progress.getByText("Completed", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(progress.getByRole("status")).toContainText("1 source scanned");
  const result = page.getByRole("table", { name: "Search results" }).getByRole("row").filter({ hasText: title });
  await expect(result.getByRole("link")).toHaveAttribute("href", url);
  await expect(page.getByRole("table", { name: "Saved opportunities" }).getByRole("link", { name: url })).toBeVisible();

  const repeated = await page.request.post("/api/discover", { data: { query } });
  expect(repeated.ok()).toBe(true);
  const { run: second } = await repeated.json();
  expect(second.id).not.toBe(first.id);
  await expect.poll(async () => {
    const response = await page.request.get(`/api/discover/${second.id}`);
    return (await response.json()).run.status;
  }, { timeout: 60_000 }).toBe("completed");

  const pool = createPool(databaseUrl);
  try {
    const db = createDb(pool);
    const postings = await db.query.opportunities.findMany({
      where: (row, { eq }) => eq(row.canonicalUrl, url), columns: { id: true, title: true },
    });
    expect(postings).toMatchObject([{ title }]);
    const opportunityId = postings[0]!.id;
    const proofs = await db.query.evidence.findMany({ where: (row, { eq }) => eq(row.entityId, opportunityId) });
    expect(proofs).toMatchObject([{
      sourceUrl: url, title, retrievedAt: new Date(snapshot.retrievedAt), expiresAt: expect.any(Date),
      snippet: expect.stringContaining(title), claimSummary: expect.stringContaining(title),
      contentHash: snapshot.contentHash, snapshotPath: snapshot.snapshotPath,
    }]);
    const evidenceId = proofs[0]!.id;
    const links = await db.query.discoveryResults.findMany({
      where: (row, { inArray }) => inArray(row.runId, [first.id, second.id]),
      columns: { runId: true, opportunityId: true, evidenceId: true },
    });
    expect(links).toHaveLength(2);
    expect(links).toEqual(expect.arrayContaining([
      { runId: first.id, opportunityId, evidenceId }, { runId: second.id, opportunityId, evidenceId },
    ]));
  } finally {
    await pool.end();
  }
});

test("submits a known board, displays validation errors, and offers sign-in after session expiry", async ({ page }) => {
  await signIn(page);
  const form = await openDiscover(page);
  const query = "Find platform engineering roles";
  await expect(form.getByLabel("Board token")).toHaveCount(0);
  await form.getByLabel("Known ATS board (optional)").selectOption("ashby");
  await form.getByLabel("Board token").fill("northwind");
  await form.getByLabel("Employer domain").fill("invalid");
  const invalid = await submitSearch(page, query);
  expect(invalid.status()).toBe(400);
  expect(invalid.request().postDataJSON()).toEqual({
    query, board: { provider: "ashby", token: "northwind", domain: "invalid" },
  });
  await expect(form.getByRole("alert")).toContainText(/domain/i);

  await page.context().clearCookies();
  await form.getByLabel("Employer domain").fill("northwind.example");
  await form.getByRole("button", { name: "Search", exact: true }).click();
  await expect(form.getByRole("alert").getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  expect((await page.request.get(`/api/discover/${randomUUID()}`)).status()).toBe(401);
});

test("reuses the submission key after a lost response and renews it for a new search (browser fixture)", async ({ page }) => {
  await signIn(page);
  const form = await openDiscover(page);
  const keys: (string | undefined)[] = [];
  let delivery: "disconnect" | "unconfirmed" | "accepted" = "disconnect";
  await page.route("**/api/discover", (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (delivery === "disconnect") return route.abort("connectionreset");
    if (delivery === "unconfirmed") return route.fulfill({ status: 503, json: { error: "Could not confirm delivery." } });
    return route.fulfill({ json: { run: { id: randomUUID() } } });
  });
  await page.route("**/api/discover/*", (route) => route.fulfill({ json: { run: {
    id: new URL(route.request().url()).pathname.split("/").pop(),
    status: "completed", step: "Search complete", sourcesScanned: 0, notices: [], results: [],
  } } }));

  const original = "Find design roles";
  const changed = "Find engineering roles";
  await form.getByLabel("Search opportunities").fill(original);
  await form.getByRole("button", { name: "Search", exact: true }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  delivery = "unconfirmed";
  expect((await submitSearch(page, original)).status()).toBe(503);
  expect((await submitSearch(page, changed)).status()).toBe(503);
  delivery = "accepted";
  await submitSearch(page, changed);
  await expect(page.getByRole("region", { name: "Search progress" })).toContainText("Completed");
  await submitSearch(page, changed);

  expect(keys).toHaveLength(5);
  expect(keys.every(Boolean)).toBe(true);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[3]).toBe(keys[2]);
  expect(new Set(keys).size).toBe(3);
});

test("resumes progress, refreshes saved opportunities, and filters populated results (browser fixture)", async ({ page }) => {
  await signIn(page);
  const id = randomUUID();
  const target = await page.request.post("/api/profiles/targets", { data: {
    label: `Discovery target ${id}`,
    role_titles: ["Engineer"],
    scoring_weights_json: {
      role_fit: 30, company_fit: 10, seniority: 10, freshness: 10,
      signal_strength: 15, contactability: 15, feedback_affinity: 10,
    },
  } });
  expect(target.status()).toBe(201);
  const { profile } = await target.json();
  try {
    const results = [
      { id: randomUUID(), title: "Staff platform engineer", companyName: "Northwind", canonicalUrl: "https://northwind.example/jobs/staff", source: "greenhouse" },
      { id: randomUUID(), title: "Product engineer", companyName: "Contoso", canonicalUrl: "https://contoso.example/jobs/product", source: "lever" },
    ];
    const snapshots = {
      queued: { status: "queued", step: "Waiting for the discovery worker", sourcesScanned: 0, results: [] },
      running: { status: "running", step: "Reading the next board", sourcesScanned: 1, results: [] },
      completed: { status: "completed", step: "Finished scanning boards", sourcesScanned: 2, results },
    };
    let stage: keyof typeof snapshots = "queued";
    let interruptPoll = false;
    const submissions: unknown[] = [];
    await page.route("**/api/discover", (route) => {
      submissions.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { run: { id } } });
    });
    await page.route(`**/api/discover/${id}`, (route) => interruptPoll
      ? route.fulfill({ status: 503, json: { error: "Progress temporarily unavailable." } })
      : route.fulfill({ json: { run: { id, notices: [], ...snapshots[stage] } } }));
    await page.route("**/api/opportunities", (route) =>
      route.fulfill({ json: { opportunities: stage === "completed" ? results : [] } }));

    const form = await openDiscover(page);
    const query = "Find engineering roles on company boards";
    await form.getByLabel("Target profile (optional)").selectOption(profile.id);
    await submitSearch(page, query);
    await expect(page).toHaveURL((url) => url.searchParams.get("run") === id);
    const progress = page.getByRole("region", { name: "Search progress" });
    await expect(progress.getByRole("status")).toContainText("Waiting for the discovery worker");

    stage = "running";
    await expect(progress.getByRole("status")).toContainText("Reading the next board");
    await expect(progress.getByRole("status")).toContainText("1 source scanned");
    interruptPoll = true;
    await expect(
      page.getByRole("alert").and(page.getByText("Progress temporarily unavailable.", { exact: true })),
    ).toBeVisible();
    interruptPoll = false;
    await page.getByRole("button", { name: "Retry progress" }).click();
    await expect(progress.getByText("Running", { exact: true })).toBeVisible();
    await page.reload();
    await expect(progress.getByRole("status")).toContainText("1 source scanned");
    await expect(page.getByText(/No saved opportunities yet/)).toBeVisible();
    expect(submissions).toEqual([{ query, targetProfileId: profile.id, searchEngine: "duckduckgo" }]);

    stage = "completed";
    await expect(progress.getByRole("status")).toContainText("2 sources scanned");
    const table = page.getByRole("table", { name: "Search results" });
    await expect(table.getByRole("row")).toHaveCount(3);
    await expect(page.getByRole("table", { name: "Saved opportunities" }).getByRole("row")).toHaveCount(3);
    const section = page.getByRole("region", { name: "Search results" });
    const filter = section.getByLabel("Filter by title or company");
    await filter.fill("NORTHWIND");
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("link")).toHaveAttribute("href", results[0]!.canonicalUrl);
    await section.getByLabel("Filter by source").selectOption("lever");
    await expect(section.getByText("No results match these filters.")).toBeVisible();
    await filter.fill("product");
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("cell", { name: "Contoso", exact: true })).toBeVisible();
  } finally {
    expect((await page.request.delete(`/api/profiles/targets/${profile.id}`)).status()).toBe(204);
  }
});
