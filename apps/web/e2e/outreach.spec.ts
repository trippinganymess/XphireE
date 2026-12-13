import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signIn } from "./sign-in";

test("moves from a saved opportunity to approved mock outreach and stops reminders on opt-out", async ({ page }) => {
  await signIn(page);
  const unique = randomUUID();
  const domain = `studio-${unique}.example`;
  const url = `https://${domain}/jobs/platform-engineer`;
  const title = "Platform Engineer";
  const contact = `Jordan Ellis ${unique.slice(0, 6)}`;
  const email = `jordan@${domain}`;
  const source = `https://${domain}/team/jordan`;
  expect((await page.request.put("/api/profiles/user", { data: {
    name: "Taylor Morgan", timezone: "UTC", headline: "Software engineer",
  } })).ok()).toBe(true);
  const targetLabel = `Platform engineering ${unique.slice(0, 6)}`;
  const target = await page.request.post("/api/profiles/targets", { data: {
    label: targetLabel, role_titles: ["Platform Engineer"],
    scoring_weights_json: { role_fit: 30, company_fit: 10, seniority: 10, freshness: 10,
      signal_strength: 15, contactability: 15, feedback_affinity: 10 },
  } });
  expect(target.ok()).toBe(true);
  expect((await page.request.post("/api/opportunities/import", { data: {
    kind: "url", url, title, company: "Studio North", domain,
  } })).ok()).toBe(true);
  const { opportunities } = await (await page.request.get("/api/opportunities")).json() as {
    opportunities: Array<{ id: string; canonicalUrl: string }>;
  };
  const opportunity = opportunities.find(({ canonicalUrl }) => canonicalUrl === url);
  expect(opportunity).toBeDefined();
  const id = opportunity!.id;

  await page.goto("/discover");
  await page.getByRole("table", { name: "Saved opportunities" }).getByRole("row")
    .filter({ hasText: url }).getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await page.getByLabel("Target profile").selectOption({ label: targetLabel });
  await page.getByRole("button", { name: "Score opportunity" }).click();
  await expect(page.getByText(/Fit score \d+\/100/)).toBeVisible();
  await page.getByRole("button", { name: "Watch listing" }).click();
  await expect(page.getByRole("button", { name: "Stop watching" })).toBeVisible();
  await page.getByRole("button", { name: "Stop watching" }).click();
  await expect(page.getByRole("button", { name: "Watch listing" })).toBeVisible();
  await page.getByLabel("Contact name").fill(contact);
  await page.getByLabel("Professional title").fill("Engineering Manager");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Evidence URL").fill(source);
  await page.getByLabel("Evidence-backed professional fact").fill("Jordan published a guide to developer tooling.");
  await page.getByLabel(/I confirmed this is the person/).check();
  await page.getByLabel(/I checked this fact/).check();
  await page.getByRole("button", { name: "Save dossier" }).click();
  await expect(page.getByText("Send gate blocked", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create draft" })).toHaveCount(0);

  const confirmed = {
    fullName: contact, title: "Engineering Manager", email, sourceUrl: source,
    hook: "Jordan published a guide to developer tooling.",
    identityConfirmed: true, publicEvidenceAttested: true, emailVerified: true,
  };
  const research = await page.request.post(`/api/opportunities/${id}/research`, { data: confirmed });
  expect(research.ok(), await research.text()).toBe(true);
  await page.reload();
  await expect(page.getByText("Send gate ready", { exact: true })).toBeVisible();
  const [created] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(`/opportunities/${id}/drafts`)),
    page.getByRole("button", { name: "Create draft" }).click(),
  ]);
  expect(created.ok(), await created.text()).toBe(true);
  const { draft } = await created.json() as { draft: { id: string; draftVersion: number } };
  const deliver = `/api/drafts/${draft.id}/deliver`;
  expect((await page.request.post(deliver, { data: {} })).ok()).toBe(false);
  await page.getByRole("button", { name: "Approve draft" }).click();
  await expect(page.getByRole("button", { name: "Deliver with mock mail" })).toBeVisible();

  const limits = "/api/settings/outreach";
  const cap = { dailySendCap: "0", dossierCompletenessThreshold: "50" };
  expect((await page.request.post(limits, { data: cap })).ok()).toBe(true);
  try {
    expect((await page.request.post(deliver, { data: {} })).status()).toBe(429);
  } finally {
    expect((await page.request.post(limits, { data: { ...cap, dailySendCap: "15" } })).ok()).toBe(true);
  }

  expect((await page.request.post(`/api/opportunities/${id}/research`, { data: {
    ...confirmed, hook: "Jordan presented a public talk about developer tooling.",
  } })).ok()).toBe(true);
  expect((await page.request.post(deliver, { data: {} })).status()).toBe(409);
  await page.reload();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText(/Jordan presented a public talk/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve draft" })).toBeVisible();
  const stale = await page.request.post(`/api/drafts/${draft.id}/approve`, { data: { draftVersion: draft.draftVersion } });
  expect(stale.status()).toBe(409);
  await page.getByRole("button", { name: "Approve draft" }).click();
  await expect(page.getByRole("button", { name: "Deliver with mock mail" })).toBeVisible();

  const [delivered] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(deliver)),
    page.getByRole("button", { name: "Deliver with mock mail" }).click(),
  ]);
  expect(delivered.ok(), await delivered.text()).toBe(true);
  const replay = await page.request.post(deliver, { data: {} });
  expect(replay.ok()).toBe(true);
  expect((await replay.json()).draft).toMatchObject({ id: draft.id, status: "sent", sendAttempts: 1, idempotent: true });

  await page.goto("/sequences");
  const sequence = page.getByRole("region", { name: `Sequence for ${contact}` });
  await sequence.getByRole("button", { name: "Create follow-up reminders" }).click();
  await expect(sequence.getByRole("button", { name: "Complete reminder" })).toHaveCount(3);

  const reply = `/api/inbox/${draft.id}`;
  const data = { body: "Please unsubscribe me." };
  const first = await page.request.post(reply, { data });
  expect(first.ok(), await first.text()).toBe(true);
  const recorded = await first.json();
  expect(recorded.reply.classification).toBe("unsubscribe");
  expect(await (await page.request.post(reply, { data })).json()).toEqual(recorded);
  await page.reload();
  await expect(sequence.getByText("stopped", { exact: true })).toBeVisible();
  await expect(sequence.getByText("cancelled", { exact: true })).toHaveCount(3);
  await page.goto(`/opportunities/${id}`);
  await expect(page.getByText("Send gate blocked", { exact: true })).toBeVisible();
});
