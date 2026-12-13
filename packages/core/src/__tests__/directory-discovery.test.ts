import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config";
import { quarantineJobPostingLd, quarantinePageLinks } from "../security/quarantine";
import { guardedPageFetch } from "../security/ssrf";
import { discoverPage, type SourceContext } from "../tools/discovery-sources";
import { discoverSharedPosting } from "../tools/shared-posting";

vi.mock("../security/ssrf", async (original) => ({
  ...await original<typeof import("../security/ssrf")>(), guardedPageFetch: vi.fn()
}));
vi.mock("../tools/shared-posting", async (original) => ({
  ...await original<typeof import("../tools/shared-posting")>(), discoverSharedPosting: vi.fn()
}));

const pageTransport = vi.mocked(guardedPageFetch);
let ctx: SourceContext;
let snapshotDir: string;

function response(url: string, body: string, contentType = "text/plain") {
  return {
    url, status: 200, body: Buffer.from(body),
    headers: new Headers({ "content-type": contentType })
  };
}

beforeEach(async () => {
  vi.resetAllMocks();
  snapshotDir = await mkdtemp(join(tmpdir(), "opportunity-directory-"));
  ctx = {
    workspaceId: "workspace-A", runId: "run-" + Date.now(),
    config: loadConfig({
      AUTH_SECRET: "test-only-directory-auth-secret-0123456789", AUTH_LOCAL_PASSWORD: "fixture",
      ENCRYPTION_KEY: "ab".repeat(32), DATA_SNAPSHOT_DIR: snapshotDir
    })
  };
});
afterEach(async () => { await rm(snapshotDir, { recursive: true, force: true }); });

describe("bounded directory discovery", () => {
  it("follows only the three highest-ranked same-employer opening links, one level", async () => {
    const root = "https://acme.example/careers";
    const paths = ["/careers/engineer", "/careers/designer", "/careers/manager", "/careers/analyst"];
    const html = "<html><body><main><h1>Careers</h1><p>Browse our open roles.</p>" +
      '<a href="/about">About</a>' +
      paths.map((path) => `<a href="${path}">Open role</a>`).join("") +
      "</main></body></html>";
    pageTransport.mockImplementation(async (input) => {
      const url = String(input);
      if (url === root) return response(root, html, "text/html");
      const name = new URL(url).pathname.split("/").pop()!;
      return response(url, `Job title: ${name} Engineer\nLocation: Remote\nPython experience required.`);
    });

    const result = await discoverPage(root, { ...ctx, keywords: ["manager"] });
    const requested = pageTransport.mock.calls.map(([url]) => String(url));
    // A matching role outranks alphabetical ties.
    expect(requested).toEqual([
      root, "https://acme.example/careers/manager", "https://acme.example/careers/analyst",
      "https://acme.example/careers/designer"
    ]);
    expect(result.candidates.map(({ url }) => url)).toEqual(requested.slice(1));
    expect(result.candidates.map(({ title }) => title)).toEqual([
      "manager Engineer", "analyst Engineer", "designer Engineer"
    ]);
    expect(result.candidates[0]).toMatchObject({
      domain: "acme.example", location: "Remote", source: "web_page",
      evidence: { sourceUrl: "https://acme.example/careers/manager" }
    });
    expect(await readFile(result.candidates[0]!.evidence.snapshotPath, "utf8"))
      .toBe("Job title: manager Engineer\nLocation: Remote\nPython experience required.");
  });

  it("prioritizes grounded JobPosting JSON-LD over the page's visible text", async () => {
    const url = "https://acme.example/careers/staff";
    const html = "<html><head><script type=\"application/ld+json\">" + JSON.stringify({
      "@context": "https://schema.org", "@type": "JobPosting", title: "Staff Engineer",
      hiringOrganization: { "@type": "Organization", name: "Acme Labs", url: "https://acme-labs.example" },
      jobLocation: { "@type": "Place", address: { addressLocality: "Berlin", addressCountry: "DE" } },
      datePosted: "2026-12-01", validThrough: "2099-01-01", url: "/careers/staff"
    }) + "</script></head><body><main><h1>Job title: Wrong Title</h1>" +
      "<p>Location: Atlantis</p><p>Apply now.</p></main></body></html>";
    pageTransport.mockResolvedValue(response(url, html, "text/html"));

    const result = await discoverPage(url, ctx);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      title: "Staff Engineer", company: "Acme Labs", domain: "acme.example", url,
      location: "Berlin, DE", postedAt: "2026-12-01T00:00:00.000Z",
      evidence: { sourceUrl: url, contentHash: createHash("sha256").update(html).digest("hex") }
    });
    expect(JSON.stringify(result)).not.toContain("Wrong Title");
  });

  it("matches keywords against each description without copying raw text or attributing unrelated hosts", async () => {
    const url = "https://acme.example/careers";
    const records = [
      { title: "Staff Engineer", url: "/jobs/1", description: "Maintain open-source tools. Hidden source text." },
      { title: "Operations Analyst", url: "/jobs/2", description: "Maintain reports." },
      { title: "Other", url: "https://other.example/jobs/3" }
    ].map((entry) => ({ "@type": "JobPosting", ...entry }));
    const html = '<html><head><script type="application/ld+json">' + JSON.stringify(records) +
      "</script></head><body>Jobs</body></html>";
    pageTransport.mockResolvedValue(response(url, html, "text/html"));
    const result = await discoverPage(url, { ...ctx, keywords: ["open-source"] });
    expect(result.candidates.map((item) => item.summary)).toEqual([
      "Staff Engineer. Posting mentions open-source.", "Operations Analyst"
    ]);
  });

  it("does not revive expired openings through text extraction", async () => {
    const url = "https://acme.example/jobs/old";
    const html = '<html><head><script type="application/ld+json">' +
      '{"@type":"JobPosting","title":"Staff Engineer","validThrough":"2020-01-01"}' +
      "</script></head><body><h1>Job title: Staff Engineer</h1><p>Apply now.</p></body></html>";
    pageTransport.mockResolvedValue(response(url, html, "text/html"));
    expect((await discoverPage(url, ctx)).candidates).toEqual([]);
  });

  it("delegates an unmatched shared ATS URL but rejects conflicting employer boards first", async () => {
    const url = "https://jobs.lever.co/unknown/42";
    const candidate = {
      title: "Platform Engineer", domain: "unknown.example", url, source: "web_page",
      summary: "Platform Engineer · Remote",
      evidence: { sourceUrl: url, retrievedAt: new Date().toISOString(), contentHash: "a".repeat(64), snapshotPath: "/tmp/s" }
    };
    vi.mocked(discoverSharedPosting).mockResolvedValue({ candidates: [candidate], notice: "Shared ATS" });

    expect((await discoverPage(url, ctx)).candidates).toEqual([candidate]);
    expect(discoverSharedPosting).toHaveBeenCalledExactlyOnceWith(url, ctx);

    const lever = { provider: "lever" as const, token: "unknown", domain: "other.example" };
    expect((await discoverPage(url, {
      ...ctx, boards: [lever, { ...lever, domain: "conflict.example" }]
    })).candidates).toEqual([]);
    expect(discoverSharedPosting).toHaveBeenCalledTimes(1);
    expect(pageTransport).not.toHaveBeenCalled();
  });
});

describe("quarantined directory evidence", () => {
  it("drops expired or malformed JobPosting records and keeps only the newest bounded openings", () => {
    const html = [
      { "@type": "JobPosting", title: "Expired", validThrough: "2020-01-01" },
      { "@type": "JobPosting", title: "Malformed", url: "javascript:alert(1)" },
      { "@type": ["https://schema.org/JobPosting"], title: "Older", datePosted: "2026-11-01" },
      { "@type": "JobPosting", title: "Newest", datePosted: "2026-12-01" },
      { "@type": "JobPosting", title: "Middle", datePosted: "2026-11-15" }
    ].map((entry) => `<script type="application/ld+json">${JSON.stringify(entry)}</script>`).join("");
    const postings = quarantineJobPostingLd(html, "https://acme.example/jobs", { now: new Date("2026-12-13") });
    expect(postings.map(({ title }) => title)).toEqual(["Newest", "Middle", "Older"]);
    expect(postings.some(({ url }) => url?.startsWith("javascript:"))).toBe(false);
  });

  it("releases only public, credential-free HTTP links from directory markup", () => {
    const html = [
      '<a href="/jobs/1?utm_source=feed">Engineer</a>',
      '<a href="https://user:pass@acme.example/jobs/2">Credentialed</a>',
      '<a href="/jobs/3?access_token=private">Token</a>',
      '<a href="http://127.0.0.1/jobs/4">Private</a>',
      '<a href="https://linkedin.com/jobs/5">LinkedIn</a>'
    ].join("");
    expect(quarantinePageLinks(html, "https://acme.example/careers")).toEqual([
      { url: "https://acme.example/jobs/1", label: "Engineer" }
    ]);
  });
});
