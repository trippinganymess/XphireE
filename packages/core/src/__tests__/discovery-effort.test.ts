import { expect, it } from "vitest";
import { nextPersistentDelayMs } from "../agents/discovery";
import { createDiscoveryPlan, discoveryRequestSchema, discoverySearchBatch } from "../agents/discovery-plan";

it("validates the Persistent goal and limits effort to web queries", () => {
  const input = { query: "engineer", effort: "persistent" };
  for (const goal of [undefined, 0, -1, 1.5, 1001, "20"]) {
    expect(discoveryRequestSchema.safeParse({ ...input, goal }).success).toBe(false);
  }
  for (const goal of [1, 1000]) expect(discoveryRequestSchema.safeParse({ ...input, goal }).success).toBe(true);
  for (const change of [{ effort: "low" }, { effort: "unknown" }, { source: "hacker_news" },
    { query: "https://acme.example/jobs" }, { board: { provider: "lever", token: "a", domain: "a.example" } }]) {
    expect(discoveryRequestSchema.safeParse({ ...input, goal: 3, ...change }).success).toBe(false);
  }
});

it("varies Persistent source queries while retaining the original matching goal", () => {
  const { criteria } = createDiscoveryPlan({ query: "rust", effort: "persistent", goal: 10 }, null, []);
  const queries = Array.from({ length: 8 }, (_, index) =>
    discoverySearchBatch({ ...criteria, round: index + 1 }).queries[0]);
  expect(new Set(queries).size).toBe(8);
  expect(queries.every((query) => query?.includes("rust"))).toBe(true);
  expect(discoverySearchBatch({ ...criteria, round: 9 }).queries[0]).toBe(queries[0]);
  expect(criteria).toMatchObject({ goal: "rust", jobGoal: 10 });
});

it("schedules 5s rounds during the variant cycle and backs off after a full empty cycle", () => {
  expect(nextPersistentDelayMs(1, 0)).toMatchObject({ delayMs: 5_000 });
  expect(nextPersistentDelayMs(1, 1)).toMatchObject({ delayMs: 5_000 });
  expect(nextPersistentDelayMs(7, 7)).toMatchObject({ delayMs: 5_000 });
  expect(nextPersistentDelayMs(8, 8).delayMs).toBeGreaterThanOrEqual(60_000);
  expect(nextPersistentDelayMs(9, 9).delayMs).toBeGreaterThanOrEqual(120_000);
});
