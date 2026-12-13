import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completeDiscovery, scanDiscoverySource } from "@opportunity-os/core/discovery-worker";
import { guardedFetch, guardedPageFetch } from "@opportunity-os/core/security/ssrf";
import { auditLogs, discoveryResults, discoveryRuns, providerConfigs } from "@opportunity-os/db/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderPage } from "../scraper/browser-task.ts";
import { startValidatingProxy } from "../scraper/validating-proxy.ts";

vi.mock("@opportunity-os/core/security/ssrf", async (original) => ({
  ...await original<typeof import("@opportunity-os/core/security/ssrf")>(), guardedFetch: vi.fn(), guardedPageFetch: vi.fn()
}));
vi.mock("node:fs/promises", async (original) => ({ ...await original<typeof import("node:fs/promises")>(), access: vi.fn() }));
vi.mock("node:child_process", async (original) => ({ ...await original<typeof import("node:child_process")>(), spawn: vi.fn() }));
vi.mock("playwright", () => ({ chromium: { executablePath: () => "/fixture-path/chromium-42/chrome-linux64/chrome" } }));
vi.mock("../scraper/validating-proxy.ts", async (original) => ({
  ...await original<typeof import("../scraper/validating-proxy.ts")>(),
  startValidatingProxy: vi.fn(async () => ({ port: 12345, read: vi.fn(), close: async () => {} }))
}));

type Run = typeof discoveryRuns.$inferSelect;
let run: Run;
let snapshotDir: string;
const shell = "/fixture-path/chromium_headless_shell-42/chrome-headless-shell-linux64/chrome-headless-shell";
const sandbox = "/usr/bin/bwrap";
const source = "https://careers.example/jobs";
const board = { provider: "lever", token: "acme", domain: "acme.example", company: "Acme" };
const posting = "https://jobs.lever.co/acme/post-1";
const genericNotice = "The public page at careers.example could not be processed.";
const hostNotice = "Isolated browser unavailable on this host.";
const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform")!;
const archDescriptor = Object.getOwnPropertyDescriptor(process, "arch")!;

const insert = vi.fn((_table: unknown, values: Record<string, unknown>) => {
  const returning = async () => [{ id: "stored-row", name: values.name }];
  return { returning, onConflictDoNothing: () => ({ returning }), onConflictDoUpdate: () => ({ returning }) };
});
const db = {
  query: { discoveryRuns: { findFirst: async () => run } },
  select: () => ({ from: (table: unknown) => ({
    where: () => table === providerConfigs ? Promise.resolve([]) :
      ({ for: async () => table === discoveryRuns ? [run] : [] }),
    innerJoin: () => ({ where: () => Object.assign(Promise.resolve([]), { limit: async () => [] }) })
  }) }),
  update: () => ({ set: (patch: Partial<Run>) => ({ where: async () => { Object.assign(run, patch); } }) }),
  insert: (table: unknown) => ({ values: (row: Record<string, unknown>) => insert(table, row) })
};
vi.mock("@opportunity-os/db", () => ({
  createDb: () => ({ ...db, transaction: (callback: (tx: typeof db) => Promise<void>) => callback(db) })
}));

beforeEach(async () => {
  vi.clearAllMocks();
  snapshotDir = await mkdtemp(join(tmpdir(), "opportunity-renderer-workflow-"));
  vi.stubEnv("AUTH_SECRET", "test-only-discovery-workflow-auth-secret");
  vi.stubEnv("AUTH_LOCAL_PASSWORD", "fixture");
  vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
  vi.stubEnv("AI_PROVIDER_FAST", "mock");
  vi.stubEnv("DATA_SNAPSHOT_DIR", snapshotDir);
  Object.defineProperty(process, "platform", { value: "linux" });
  Object.defineProperty(process, "arch", { value: "x64" });
  run = {
    id: "run-a", workspaceId: "workspace-a", userId: "user-a", targetProfileId: null, requestKey: null, requestHash: "hash",
    createdAt: new Date(), updatedAt: new Date(), status: "running", step: "Sources planned", planReady: true,
    criteriaJson: { goal: "", profile: null, searchWeb: false, boards: [board] },
    sourcesJson: [{ kind: "page", url: source }, { kind: "board", board }], scannedSources: [], notices: [],
    deliveryAttempts: 1, deliveredAt: null, lastDeliveryAttemptAt: null, nextDeliveryAt: null
  };
  vi.mocked(access).mockReset().mockResolvedValue(undefined);
  vi.mocked(guardedPageFetch).mockReset().mockResolvedValue({ url: source, status: 200, headers: new Headers({ "content-type": "text/html" }),
    body: Buffer.from('<div id="app">Loading</div><script src="/private-bundle.js"></script>') });
  vi.mocked(guardedFetch).mockImplementation(async (url) => ({ url, status: 200,
    headers: new Headers({ "content-type": "application/json" }), body: Buffer.from(JSON.stringify([
      { id: "post-1", text: "Platform Engineer", hostedUrl: posting }
    ])) }));
});

afterEach(async () => {
  Object.defineProperty(process, "platform", platformDescriptor);
  Object.defineProperty(process, "arch", archDescriptor);
  vi.unstubAllEnvs();
  await rm(snapshotDir, { recursive: true, force: true });
});

it.each([
  { prerequisite: "missing headless shell", platform: "linux", missing: shell, checked: [shell] },
  { prerequisite: "missing bubblewrap", platform: "linux", missing: sandbox, checked: [shell, sandbox] },
  { prerequisite: "unsupported platform", platform: "win32", missing: undefined, checked: [] }
])("persists a safe notice for $prerequisite and still saves the ATS result", async ({ platform, missing, checked }) => {
  Object.defineProperty(process, "platform", { value: platform });
  vi.mocked(access).mockImplementation(async (path) => {
    if (path === missing) throw Object.assign(new Error("fixture-host-detail fixture-credential " + path), { code: "ENOENT" });
  });

  await scanDiscoverySource(run.id, 0, renderPage);
  await scanDiscoverySource(run.id, 1, renderPage);
  await completeDiscovery(run.id);

  expect(vi.mocked(access).mock.calls.map(([path]) => path)).toEqual(checked);
  expect(spawn).not.toHaveBeenCalled();
  expect(run).toMatchObject({ status: "completed", scannedSources: [0, 1], notices: [hostNotice, expect.stringContaining("MockAdapter")] });
  expect(insert).toHaveBeenCalledWith(discoveryResults, expect.objectContaining({ title: "Platform Engineer", canonicalUrl: posting }));
  expect(insert).toHaveBeenCalledWith(auditLogs, expect.objectContaining({ action: "discovery.source_processed",
    metadataJson: { index: 0, source: "page", matches: 0, invalid: 0, conflicts: 0 } }));
  expect(JSON.stringify([run.notices, insert.mock.calls.map(([, row]) => row)])).not.toMatch(/fixture-host-detail|fixture-credential|fixture-path|private-bundle/);
});

it("leaves a page outside the renderer allowlist as a generic source failure", async () => {
  await scanDiscoverySource(run.id, 0, (url) => renderPage(url, ["other.example"]));
  expect(run.notices).toEqual([genericNotice]);
  expect(startValidatingProxy).not.toHaveBeenCalled();
  expect(access).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it("redacts guarded fetch failures even when their text resembles a host notice", async () => {
  vi.mocked(guardedPageFetch).mockRejectedValueOnce(new Error(`${hostNotice} robots.txt fixture-credential source-only text`));
  await scanDiscoverySource(run.id, 0, renderPage);
  expect(run.notices).toEqual([genericNotice]);
  expect(startValidatingProxy).not.toHaveBeenCalled();
  expect(JSON.stringify(insert.mock.calls.map(([, row]) => row))).not.toMatch(/robots\.txt|fixture-credential|source-only text/);
});
