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
  await request.delete("/api/providers/config?providerKey=exa");
  await expect(page.getByRole("heading", { name: "Provider health" })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Provider health" }).click();
  await expect(page.getByRole("heading", { name: "Provider health" })).toBeVisible();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "API keys" }).click();
  const providerKeys = page.locator("#provider-keys");
  await expect(providerKeys.getByRole("heading", { name: "Exa" })).toBeVisible();
  const exa = (await (await request.get("/api/providers/health")).json()).providers;
  expect(exa).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "exa", status: "Missing Key" }),
    expect.objectContaining({ key: "model_fast", status: "Mock" })
  ]));

  const exaKey = `fixture-${randomUUID()}`;
  await providerKeys.getByLabel("Exa API key").fill(exaKey);
  await providerKeys.getByRole("button", { name: "Save Exa" }).click();
  await expect(providerKeys.getByRole("status").filter({ hasText: "Exa credentials saved." })).toBeVisible();

  const savedConfig = await (await request.get("/api/providers/config")).json() as {
    providers: { key: string; status: string; fields: { key: string; saved: boolean; source: string }[] }[];
  };
  const savedExa = savedConfig.providers.find(({ key }) => key === "exa");
  expect(savedExa).toMatchObject({
    status: "Saved",
    fields: [expect.objectContaining({ key: "EXA_API_KEY", saved: true, source: "workspace" })]
  });
  expect(JSON.stringify(savedConfig)).not.toContain(exaKey);
  const active = (await (await request.get("/api/providers/health")).json()).providers;
  expect(active).toEqual(expect.arrayContaining([expect.objectContaining({ key: "exa", status: "Active" })]));

  await providerKeys.getByRole("button", { name: "Remove saved keys" }).click();
  await providerKeys.getByRole("button", { name: "Confirm remove" }).click();
  await expect(providerKeys.getByRole("status").filter({ hasText: /credentials removed/ })).toBeVisible();
  const cleared = (await (await request.get("/api/providers/health")).json()).providers;
  expect(cleared).toEqual(expect.arrayContaining([expect.objectContaining({ key: "exa", status: "Missing Key" })]));
});

test("saves and removes an OpenRouter key without returning the secret", async ({ page }) => {
  await signIn(page);
  const configURL = "/api/providers/config";
  const removeURL = `${configURL}?providerKey=openrouter`;
  await page.request.delete(removeURL);

  try {
    await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
    await page.getByRole("link", { name: "Manage API keys" }).click();
    const providerKeys = page.locator("#provider-keys");
    const form = providerKeys.locator("form").filter({ has: page.getByLabel("OpenRouter API key") });
    const input = form.getByLabel("OpenRouter API key");
    const secret = `fixture-${randomUUID()}`;
    await expect(input).toHaveAttribute("type", "password");
    await input.fill(secret);
    await form.getByRole("button", { name: "Save OpenRouter" }).click();
    await expect(form.getByRole("status")).toContainText("OpenRouter credentials saved.");
    await expect(input).toHaveValue("");

    const saved = await (await page.request.get(configURL)).json();
    expect(saved.providers).toContainEqual(expect.objectContaining({
      key: "openrouter",
      status: "Saved",
      fields: [expect.objectContaining({ key: "OPENROUTER_API_KEY", saved: true, source: "workspace" })]
    }));
    expect(JSON.stringify(saved)).not.toContain(secret);

    await form.getByRole("button", { name: "Remove saved keys" }).click();
    await form.getByRole("button", { name: "Confirm remove" }).click();
    await expect(form.getByRole("status")).toContainText("OpenRouter credentials removed");
    const cleared = await (await page.request.get(configURL)).json();
    expect(cleared.providers).toContainEqual(expect.objectContaining({ key: "openrouter", saved: false }));
  } finally {
    await page.request.delete(removeURL);
  }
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
