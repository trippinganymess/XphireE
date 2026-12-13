import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { guardedPageFetch } from "../security/ssrf.ts";
import { fetchPage, writeSnapshot } from "../tools/fetch-page.ts";

vi.mock("../security/ssrf.ts", async (original) => ({
  ...await original<typeof import("../security/ssrf.ts")>(), guardedPageFetch: vi.fn()
}));

let dir: string;
const source = "https://careers.example/opening";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "opportunity-snapshot-fixture-"));
  vi.mocked(guardedPageFetch).mockReset();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function reply(body: string | Buffer, contentType: string, url = source) {
  vi.mocked(guardedPageFetch).mockResolvedValueOnce({
    url, status: 200, headers: new Headers({ "content-type": contentType }), body: Buffer.from(body)
  });
}

it("retains a visible matching H1 and separates adjacent blocks in real Readability output", async () => {
  const html = "<title>Senior Software Engineer</title><main><h1>Senior Software Engineer</h1>" +
    "<p>Location: Remote</p><p>Apply for this role.</p><p hidden>Private template text</p></main>";
  reply(html, "text/html");
  const result = await fetchPage(source, { snapshotDir: dir });
  expect(result.text).toBe("Senior Software Engineer\nLocation: Remote\nApply for this role.");
  expect(result.contentHash).toBe(createHash("sha256").update(html).digest("hex"));
  expect(await readFile(result.snapshotPath, "utf8")).toBe(html);
});

it("reuses verified blobs from disk and forces a real refresh at maxAgeMs zero", async () => {
  reply("Still hiring", "text/plain", "https://careers.example/roles/1");
  const first = await fetchPage(source, { snapshotDir: dir });
  expect(first.sourceUrl).toBe("https://careers.example/roles/1");
  expect(await fetchPage(source + "#fragment", { snapshotDir: dir })).toEqual(first);
  expect(guardedPageFetch).toHaveBeenCalledTimes(1);
  reply("Position closed", "text/plain", first.sourceUrl);
  const next = await fetchPage(source, { snapshotDir: dir, maxAgeMs: 0 });
  expect(next.text).toBe("Position closed");
  expect(next.snapshotPath).not.toBe(first.snapshotPath);
  expect(await readFile(first.snapshotPath, "utf8")).toBe("Still hiring");
});

it("revalidates expired/corrupt cache entries and never overwrites an immutable blob", async () => {
  reply("Content A", "text/plain");
  const first = await fetchPage(source, { snapshotDir: dir });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.parse(first.retrievedAt) + 10_000);
    reply("Content B", "text/plain");
    const fresh = await fetchPage(source, { snapshotDir: dir, maxAgeMs: 500 });
    expect(fresh.text).toBe("Content B");
    await writeFile(fresh.snapshotPath, "modified on disk");
    reply("Content B", "text/plain");
    await expect(fetchPage(source, { snapshotDir: dir })).rejects.toThrow(/integrity/);
    expect(await readFile(fresh.snapshotPath, "utf8")).toBe("modified on disk");
  } finally {
    vi.useRealTimers();
  }
});

it("publishes concurrent identical bytes atomically with private permissions", async () => {
  const snapshots = await Promise.all(Array.from({ length: 10 }, () => writeSnapshot(Buffer.from("shared"), source, dir)));
  expect(new Set(snapshots.map((item) => item.snapshotPath)).size).toBe(1);
  expect(await readFile(snapshots[0]!.snapshotPath, "utf8")).toBe("shared");
  expect((await stat(snapshots[0]!.snapshotPath)).mode & 0o077).toBe(0);
  await expect(writeSnapshot(Buffer.from("body"), source + "?api_key=fixture-secret", dir)).rejects.toThrow(/credential/);
});

it("snapshots rendered DOM and restricts the renderer to the checked final host", async () => {
  const shell = '<div id="app"></div><script src="/bundle.js"></script>';
  const html = "<article><h1>Engineering</h1><p>We are hiring distributed systems engineers.</p></article>";
  reply(shell, "text/html");
  const renderPage = vi.fn().mockResolvedValue(html);
  const result = await fetchPage(source, { snapshotDir: dir, renderPage });
  expect(renderPage).toHaveBeenCalledWith(source, ["careers.example"]);
  expect(result.text).toContain("We are hiring distributed systems engineers.");
  expect(await readFile(result.snapshotPath, "utf8")).toBe(html);
  reply(shell, "text/html");
  await expect(fetchPage(source, { snapshotDir: dir, maxAgeMs: 0 })).rejects.toThrow(/requires the isolated browser/);
});

// A two-page PDF with genuine text streams and byte-accurate xref offsets.
function fixturePdf() {
  const stream = (text: string) => {
    const commands = "BT /F1 12 Tf 40 700 Td (" + text + ") Tj ET\n";
    return "<< /Length " + Buffer.byteLength(commands) + " >>\nstream\n" + commands + "endstream";
  };
  const page = (content: number) => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
    "/Resources << /Font << /F1 3 0 R >> >> /Contents " + content + " 0 R >>";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", page(5), stream("First opening"), page(7), stream("Second opening")];
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(Buffer.byteLength(pdf)).padStart(10, "0") + " 00000 n ");
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
  }
  const xref = Buffer.byteLength(pdf);
  return Buffer.from(pdf + "xref\n0 8\n" + offsets.join("\n") + "\ntrailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF");
}

it("extracts page-marked PDF text while preserving the original binary snapshot", async () => {
  const pdf = fixturePdf();
  reply(pdf, "application/pdf");
  const result = await fetchPage(source, { snapshotDir: dir });
  expect(result.text).toBe("[Page 1]\nFirst opening\n\n[Page 2]\nSecond opening");
  expect(await readFile(result.snapshotPath)).toEqual(pdf);
});
