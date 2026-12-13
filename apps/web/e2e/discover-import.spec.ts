import { randomUUID } from "node:crypto";
import { createDb, createPool } from "@opportunity-os/db";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./sign-in";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.getByRole("navigation").getByRole("link", { name: "Discover" }).click();
});

function postingRow(page: Page, url: string) {
  return page.getByRole("row").filter({ has: page.getByRole("link", { name: url, exact: true }) });
}

async function submitUrl(page: Page, url: string, domain = "") {
  const form = page.getByRole("form", { name: "Import by URL" });
  await form.getByLabel(/Opportunity URL/).fill(url);
  await form.getByLabel(/Employer domain/).fill(domain);
  await form.getByRole("button", { name: "Import URL" }).click();
  return form;
}

async function submitCsv(page: Page, text: string) {
  const form = page.getByRole("form", { name: "Import by CSV" });
  await form.getByLabel(/CSV text/).fill(text);
  await form.getByRole("button", { name: "Import CSV" }).click();
  return form;
}

async function storedPostings(...urls: string[]) {
  const databaseUrl = process.env.OPPORTUNITY_OS_E2E_DATABASE_URL;
  if (!databaseUrl) throw new Error("OPPORTUNITY_OS_E2E_DATABASE_URL is required");
  const pool = createPool(databaseUrl);
  try {
    return await createDb(pool).query.opportunities.findMany({
      where: (row, { inArray }) => inArray(row.canonicalUrl, urls),
      columns: { id: true, title: true, type: true, postedAt: true, canonicalUrl: true, externalId: true },
      with: { company: { columns: { canonicalDomain: true } } },
    });
  } finally {
    await pool.end();
  }
}

test("adds a CSV external ID and company name to the original URL import", async ({ page }) => {
  const id = randomUUID();
  const domain = `careers-${id}.example.test`;
  const url = `https://${domain}/roles/42`;
  const manual = page.getByRole("form", { name: "Import by URL" });
  await manual.getByLabel(/Opportunity URL/).fill(`${url}?utm_source=first`);
  await manual.getByLabel(/Title/).fill("Designer");
  await manual.getByRole("button", { name: "Import URL" }).click();
  await expect(manual.getByRole("status")).toHaveText("Import complete: 1 created, 0 updated, 0 unchanged.");
  const row = postingRow(page, url);
  await expect(row.getByRole("cell", { name: "Designer", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: domain, exact: true })).toBeVisible();
  const before = await storedPostings(url);
  expect(before).toHaveLength(1);

  const csv = await submitCsv(page, `title,company,url,external_id\nLead Designer,Northwind,${url}?utm_source=second,${id}`);
  await expect(csv.getByRole("status")).toHaveText("Import complete: 0 created, 1 updated, 0 unchanged.");
  await expect(row.getByRole("cell", { name: "Lead Designer", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "Northwind", exact: true })).toBeVisible();
  expect(await storedPostings(url)).toMatchObject([{ id: before[0]!.id, externalId: id }]);

  await submitCsv(page, `title,domain,external_id\nLead Designer,${domain},${id}`);
  await expect(csv.getByRole("status")).toHaveText("Import complete: 0 created, 0 updated, 1 unchanged.");
  await expect(row).toHaveCount(1);
});

for (const hasExternalId of [false, true]) {
  test(`a bare URL retains CSV details ${hasExternalId ? "with" : "without"} an external ID`, async ({ page }) => {
    const id = randomUUID();
    const url = `https://careers.example.test/roles/${id}`;
    const externalId = hasExternalId ? id : null;
    const title = "Design systems contract";
    const postedAt = "2026-03-12T15:30:00Z";
    const csv = await submitCsv(page, [
      "title,url,type,posted_at,external_id",
      `${title},${url},consulting,${postedAt},${externalId ?? ""}`,
    ].join("\n"));
    await expect(csv.getByRole("status")).toHaveText("Import complete: 1 created, 0 updated, 0 unchanged.");
    const before = await storedPostings(url);
    expect(before).toMatchObject([{ title, type: "consulting", postedAt: new Date(postedAt), externalId }]);

    const manual = await submitUrl(page, url);
    await expect(manual.getByRole("status")).toHaveText("Import complete: 0 created, 0 updated, 1 unchanged.");
    await expect(postingRow(page, url).getByRole("cell", { name: title, exact: true })).toBeVisible();
    expect(await storedPostings(url)).toEqual(before);
  });
}

test("keeps jobId in the destination of each posting on the same path", async ({ page }) => {
  const base = `https://careers.example.test/${randomUUID()}/job`;
  const design = `${base}?jobId=21`;
  const research = `${base}?jobId=22`;
  const csv = await submitCsv(page, [
    "title,url",
    `Design lead,${design}&utm_campaign=weekly`,
    `Research lead,${base}?utm_source=newsletter&jobId=22`,
  ].join("\n"));
  await expect(csv.getByRole("status")).toHaveText("Import complete: 2 created, 0 updated, 0 unchanged.");

  for (const [url, title] of [[design, "Design lead"], [research, "Research lead"]] as const) {
    const row = postingRow(page, url);
    await expect(row.getByRole("cell", { name: title, exact: true })).toBeVisible();
    await expect(row.getByRole("link", { name: url, exact: true })).toHaveAttribute("href", url);
  }
});

test("requires employer domains for shared-board URL and CSV imports and shows both employers", async ({ page }) => {
  const id = randomUUID();
  const firstUrl = `https://jobs.lever.co/northwind-${id}/engineer`;
  const secondUrl = `https://jobs.lever.co/contoso-${id}/engineer`;
  const secondDomain = `contoso-${id}.example`;
  const manual = page.getByRole("form", { name: "Import by URL" });
  await manual.getByLabel(/Opportunity URL/).fill(firstUrl);
  await manual.getByLabel(/Title/).fill("Engineer");
  await manual.getByLabel(/Company/).fill("Northwind");
  await manual.getByRole("button", { name: "Import URL" }).click();
  await expect(manual.getByRole("alert")).toContainText(/employer.*domain/i);

  await manual.getByLabel(/Employer domain/).fill(`northwind-${id}.example`);
  await manual.getByRole("button", { name: "Import URL" }).click();
  await expect(manual.getByRole("status")).toHaveText("Import complete: 1 created, 0 updated, 0 unchanged.");

  await manual.getByLabel(/Opportunity URL/).fill(secondUrl);
  await manual.getByLabel(/Title/).fill("Engineer");
  await manual.getByLabel(/Company/).fill("Contoso");
  await manual.getByLabel(/Employer domain/).fill(secondDomain);
  await manual.getByRole("button", { name: "Import URL" }).click();
  await expect(postingRow(page, firstUrl).getByRole("cell", { name: "Northwind", exact: true })).toBeVisible();
  await expect(postingRow(page, secondUrl).getByRole("cell", { name: "Contoso", exact: true })).toBeVisible();

  const csvRow = `Engineer,Contoso,${secondUrl},`;
  const csv = await submitCsv(page, `title,company,url,domain\n${csvRow}`);
  await expect(csv.getByRole("alert")).toContainText(/employer.*domain/i);
  await submitCsv(page, `title,company,url,domain\n${csvRow}${secondDomain}`);
  await expect(csv.getByRole("status")).toHaveText("Import complete: 0 created, 0 updated, 1 unchanged.");
});

test("requires a Jobvite employer domain and allows the same external ID for two employers", async ({ page }) => {
  const externalId = randomUUID();
  const employers = ["Northwind", "Contoso"].map((name) => {
    const employer = `${name.toLowerCase()}-${externalId}`;
    return { name, domain: `${employer}.example.test`, url: `https://jobs.jobvite.com/${employer}/job/${externalId}` };
  });
  const first = employers[0]!;
  const manual = await submitUrl(page, first.url);
  await expect(manual.getByRole("alert")).toContainText(/employer.*domain/i);

  const header = "title,company,url,domain,external_id";
  const rejected = await submitCsv(page, `${header}\nEngineer,${first.name},${first.url},,${externalId}`);
  await expect(rejected.getByRole("alert")).toContainText(/employer.*domain/i);
  expect(await storedPostings(first.url)).toEqual([]);

  const rows = employers.map(({ name, domain, url }) => `Engineer,${name},${url},${domain},${externalId}`);
  const csv = await submitCsv(page, [header, ...rows].join("\n"));
  await expect(csv.getByRole("status")).toHaveText("Import complete: 2 created, 0 updated, 0 unchanged.");
  for (const { name, domain, url } of employers) {
    await expect(postingRow(page, url).getByRole("cell", { name, exact: true })).toBeVisible();
    expect(await storedPostings(url)).toMatchObject([{ externalId, company: { canonicalDomain: domain } }]);
  }
});

for (const { board, host, prefix, externalId, tag } of [
  { board: "Greenhouse", host: "boards.greenhouse.io", prefix: "jobs/", externalId: "424242", tag: "gh_src" },
  { board: "Lever", host: "jobs.lever.co", prefix: "", externalId: "93db7616-b1c8-4c05-8dd2-2cd8879202aa", tag: "lever-source" },
]) {
  test(`reconciles a ${board} link with ${tag} when CSV adds the external ID`, async ({ page }) => {
    const employer = `northwind-${randomUUID()}`;
    const domain = `${employer}.example.test`;
    const url = `https://${host}/${employer}/${prefix}${externalId}`;
    const taggedUrl = `${url}?${tag}=newsletter`;
    const manual = await submitUrl(page, taggedUrl, domain);
    await expect(manual.getByRole("status")).toHaveText("Import complete: 1 created, 0 updated, 0 unchanged.");
    const before = await storedPostings(url, taggedUrl);
    expect(before).toHaveLength(1);

    const csv = await submitCsv(page, `title,domain,url,external_id\nEngineer,${domain},${url},${externalId}`);
    await expect(csv.getByRole("status")).toHaveText("Import complete: 0 created, 1 updated, 0 unchanged.");
    await expect(postingRow(page, url).getByRole("link", { name: url, exact: true })).toHaveAttribute("href", url);
    expect(await storedPostings(url, taggedUrl)).toMatchObject([{ id: before[0]!.id, canonicalUrl: url, externalId }]);
  });
}

for (const csvFirst of [false, true]) {
  test(`keeps one posting on the parent company domain after ${csvFirst ? "CSV then URL" : "URL then CSV"} imports`, async ({ page }) => {
    const domain = `northwind-${randomUUID()}.example.test`;
    const careersDomain = `careers.${domain}`;
    const url = `https://${careersDomain}/jobs/42`;
    const csvText = `title,domain,url\nProduct Designer,${domain},${url}`;
    const first = csvFirst ? await submitCsv(page, csvText) : await submitUrl(page, url);
    await expect(first.getByRole("status")).toHaveText("Import complete: 1 created, 0 updated, 0 unchanged.");
    const before = await storedPostings(url);
    expect(before).toMatchObject([{ company: { canonicalDomain: csvFirst ? domain : careersDomain } }]);

    const second = csvFirst ? await submitUrl(page, url) : await submitCsv(page, csvText);
    await expect(second.getByRole("status")).toHaveText(csvFirst
      ? "Import complete: 0 created, 0 updated, 1 unchanged."
      : "Import complete: 0 created, 1 updated, 0 unchanged.");
    await expect(postingRow(page, url).getByRole("cell", { name: domain, exact: true })).toBeVisible();
    expect(await storedPostings(url)).toMatchObject([
      { id: before[0]!.id, title: "Product Designer", company: { canonicalDomain: domain } },
    ]);
  });
}

test("rejects the whole CSV when a row contains a raw job description", async ({ page }) => {
  const base = `https://careers.example.test/${randomUUID()}`;
  const blankDescriptions = [
    "title,url,description",
    `Product designer,${base}/design,`,
    `Product engineer,${base}/engineering,`,
  ].join("\n");
  const withDescription = `${blankDescriptions}Design and build product features.`;
  const form = await submitCsv(page, withDescription);
  await expect(form.getByRole("alert")).toContainText(/description/i);
  await expect(form.getByRole("alert")).toContainText(/quarantine/i);
  await expect(form.getByLabel(/CSV text/)).toHaveValue(withDescription);
  expect(await storedPostings(`${base}/design`)).toEqual([]);
  expect(await storedPostings(`${base}/engineering`)).toEqual([]);

  await submitCsv(page, blankDescriptions);
  await expect(form.getByRole("status")).toHaveText("Import complete: 2 created, 0 updated, 0 unchanged.");
});
