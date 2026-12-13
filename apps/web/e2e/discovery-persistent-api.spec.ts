import { expect, test } from "@playwright/test";
import { signIn } from "./sign-in";

test("Persistent preserves the goal through a real empty worker round and stops cleanly", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  const api = page.request;
  const input = { query: "remote engineer", effort: "persistent", searchEngine: "tavily" };
  const invalid = await api.post("/api/discover", { data: input });
  expect(invalid.status()).toBe(400);
  const response = await api.post("/api/discover", { data: { ...input, goal: 3 } });
  expect(response.ok()).toBe(true);
  const { run } = await response.json();
  const path = "/api/discover/" + run.id;
  try {
    await expect.poll(async () => (await (await api.get(path)).json()).run, {
      timeout: 30_000, intervals: [500, 1000, 2000]
    }).toMatchObject({
      effort: "persistent", goal: 3, round: 2, stopped: false, status: "queued",
      notices: expect.arrayContaining([expect.stringContaining("TAVILY_API_KEY")])
    });
    await expect.poll(async () => (await (await api.get(path)).json()).run, {
      timeout: 30_000, intervals: [500, 1000, 1000]
    }).toMatchObject({
      effort: "persistent", goal: 3, round: 3, stopped: false, status: "queued"
    });
  } finally {
    const stopped = await api.delete(path);
    expect(stopped.ok()).toBe(true);
    expect((await stopped.json()).run).toMatchObject({ status: "completed", stopped: true, goal: 3 });
  }
});
