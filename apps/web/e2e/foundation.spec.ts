import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signIn } from "./sign-in";

test("protects the workspace and signs the local owner out", async ({ page }) => {
  const unauthenticated = await page.request.get("/api/opportunities");
  expect(unauthenticated.status()).toBe(401);
  await page.goto("/discover");
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("Email").fill("owner-e2e@opportunity.local");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password" })).toBeVisible();

  await signIn(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/opportunities")).status()).toBe(401);
});

test("persists profiles and reports missing provider credentials", async ({ page }) => {
  await signIn(page);
  const { request } = page;
  const userURL = "/api/profiles/user";
  const targetsURL = "/api/profiles/targets";
  const profile = { name: "Foundation Test Owner", skills_json: ["TypeScript"], timezone: "UTC" };
  const target = {
    label: `Foundation target ${randomUUID()}`,
    role_titles: ["Engineer"],
    scoring_weights_json: { role_fit: 30, company_fit: 10, seniority: 10, freshness: 10, signal_strength: 15, contactability: 15, feedback_affinity: 10 }
  };

  const saved = await request.put(userURL, { data: profile });
  expect(saved.status()).toBe(200);
  expect((await (await request.get(userURL)).json()).profile).toMatchObject(profile);

  const invalidWeights = await request.post(targetsURL, {
    data: { ...target, scoring_weights_json: { ...target.scoring_weights_json, role_fit: 0 } }
  });
  expect(invalidWeights.status()).toBe(400);
  const created = await request.post(targetsURL, { data: target });
  expect(created.status()).toBe(201);
  const { profile: savedTarget } = await created.json();
  const targetURL = `${targetsURL}/${savedTarget.id}`;
  const edited = await request.put(targetURL, { data: { ...target, role_titles: ["Staff Engineer"] } });
  expect(edited.status()).toBe(200);
  expect((await (await request.get(targetsURL)).json()).profiles).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: savedTarget.id, role_titles: ["Staff Engineer"] })
  ]));
  expect((await request.delete(targetURL)).status()).toBe(204);
  expect((await request.delete(userURL)).status()).toBe(204);
  expect((await (await request.get(userURL)).json()).profile).toBeNull();

  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Exa" })).toBeVisible();
  const exa = (await (await request.get("/api/providers/health")).json()).providers;
  expect(exa).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "exa", status: "Missing Key" }),
    expect.objectContaining({ key: "model_fast", status: "Mock" })
  ]));
});

test("imports authorized LinkedIn rows without creating duplicate contacts", async ({ page }) => {
  await signIn(page);
  const { request } = page;
  const endpoint = "/api/contacts/linkedin";
  const handle = `foundation-${randomUUID()}`;
  const url = `https://www.linkedin.com/in/${handle}`;
  const archive = {
    kind: "connections_csv",
    csvText: `First Name,Last Name,URL,Email Address,Position\nTest,Contact,${url},test@example.test,Engineer\nNo,Profile,,,Analyst`
  };

  const submitted = await request.post(endpoint, { data: archive });
  expect(submitted.status()).toBe(200);
  expect(await submitted.json()).toEqual({ imported: 1, skipped: 1 });

  await page.getByRole("navigation").getByRole("link", { name: "Contacts" }).click();
  await page.getByLabel(/LinkedIn profile URL/).fill(`${url}/?trk=test`);
  await page.getByLabel(/Full name/).fill("Updated Contact");
  await page.getByLabel("Title (optional)").fill("Staff Engineer");
  await page.getByRole("button", { name: "Import profile" }).click();
  await expect(page.getByText("Import complete: 1 imported, 0 skipped.")).toBeVisible();
  await expect(page.getByRole("row").filter({ has: page.getByRole("link", { name: url, exact: true }) }))
    .toContainText("Updated Contact");

  const result = await request.get(endpoint);
  const { contacts } = await result.json() as { contacts: { fullName: string; title: string; linkedinUrl: string }[] };
  expect(contacts.filter(({ linkedinUrl }) => linkedinUrl === url)).toEqual([
    expect.objectContaining({ fullName: "Updated Contact", title: "Staff Engineer" })
  ]);
});
