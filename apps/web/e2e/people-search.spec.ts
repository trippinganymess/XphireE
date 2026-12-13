import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { cacheSnapshot, writeSnapshot } from "../../../packages/core/src/tools/snapshot-store";
import { signIn } from "./sign-in";

test("finds public team people through the worker and prefills contact research", async ({ page }) => {
  test.setTimeout(120_000);
  const snapshotDir = process.env.DATA_SNAPSHOT_DIR;
  if (!snapshotDir) throw new Error("The Playwright snapshot directory is required.");
  const unique = randomUUID().slice(0, 8);
  const domain = `people-${unique}.example`;
  const url = `https://${domain}/careers/design-systems`;
  const title = "Senior Design Systems Engineer";
  const html = `<!doctype html><html><body><main>
    <h1>Meet the team</h1>
    <div><a href="https://www.linkedin.com/in/maya-chen/">LinkedIn</a>
      <h2>Maya Chen</h2><p>Head of Design Systems</p></div>
    <div><a href="https://github.com/rowanellis">GitHub</a>
      <h2>Rowan Ellis</h2><p>Engineering Manager</p></div>
    <p>Our team builds accessible component systems.</p>
  </main></body></html>`;
  for (const path of ["/team", "/about", "/people", "/leadership", "/company", "/"]) {
    const sourceUrl = `https://${domain}${path}`;
    const snapshot = await writeSnapshot(Buffer.from(html), sourceUrl, snapshotDir);
    await cacheSnapshot(snapshotDir, sourceUrl, snapshot, "html", "utf-8");
  }

  await signIn(page);
  expect((await page.request.post("/api/opportunities/import", { data: {
    kind: "url", url, title, company: "People Studio", domain
  } })).ok()).toBe(true);
  const { opportunities } = await (await page.request.get("/api/opportunities")).json() as {
    opportunities: Array<{ id: string; canonicalUrl: string }>;
  };
  const opportunity = opportunities.find((item) => item.canonicalUrl === url);
  expect(opportunity).toBeDefined();

  await page.goto(`/opportunities/${opportunity!.id}`);
  await expect(page.getByRole("heading", { name: "Find people", exact: true })).toBeVisible();
  await page.getByLabel("Web search engine").selectOption({ label: "Tavily" });
  const [created] = await Promise.all([
    page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith(`/opportunities/${opportunity!.id}/people-search`) &&
      response.request().method() === "POST"),
    page.getByRole("button", { name: "Find people", exact: true }).click()
  ]);
  expect(created.ok()).toBe(true);
  expect(created.request().postDataJSON()).toEqual({ searchEngine: "tavily" });
  const { run } = await created.json() as { run: { id: string } };
  await expect(page).toHaveURL((current) => current.searchParams.get("peopleRun") === run.id);

  await expect(page.getByText("completed", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("6 sources checked")).toBeVisible();
  await expect(page.getByText(/missing key.*TAVILY_API_KEY/i)).toBeVisible();
  const maya = page.getByRole("listitem").filter({ hasText: "Maya Chen" });
  await expect(maya).toContainText("Head of Design Systems");
  await expect(maya.getByRole("link", { name: "linkedin" }))
    .toHaveAttribute("href", "https://linkedin.com/in/maya-chen");

  await maya.getByRole("link", { name: "Use in research" }).click();
  await expect(page).toHaveURL((current) => Boolean(current.searchParams.get("person")));
  await expect(page.getByText("Prefilled from people search.")).toBeVisible();
  await expect(page.getByLabel("Contact name")).toHaveValue("Maya Chen");
  await expect(page.getByLabel("Professional title")).toHaveValue("Head of Design Systems");
  await expect(page.getByLabel("Evidence URL")).toHaveValue(new RegExp(`^https://${domain}/`));
  await page.getByLabel(/I confirmed this is the person/).check();
  await page.getByLabel(/I checked this fact/).check();
  await page.getByRole("button", { name: "Save dossier" }).click();
  await expect(page.getByText("Send gate blocked", { exact: true })).toBeVisible();

  const persisted = await page.request.get(`/api/people-search/${run.id}`);
  expect(persisted.ok()).toBe(true);
  expect((await persisted.json()).run).toMatchObject({
    id: run.id, status: "completed", sourcesScanned: 6,
    notices: expect.arrayContaining([expect.stringMatching(/missing key.*TAVILY_API_KEY/i)]),
    results: expect.arrayContaining([
      expect.objectContaining({ fullName: "Maya Chen", title: "Head of Design Systems" }),
      expect.objectContaining({ fullName: "Rowan Ellis", title: "Engineering Manager" })
    ])
  });
});
