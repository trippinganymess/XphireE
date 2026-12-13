import { createHash } from "node:crypto";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  canonicalizeDomain,
  computeOpportunityDedupeKey,
  computePersonDedupeKey,
  decryptSecret,
  encryptSecret,
  extractCanonicalSocialHandle,
  fingerprintKey,
  getProviderHealthReport,
  hashPassword,
  linkedInImportSchema,
  loadConfig,
  normalizeName,
  parseLinkedInManualImport,
  parseManualUrlImport,
  parseOpportunitiesCsv,
  stripQueryAndFragment,
  targetProfileInputSchema,
  userProfileInputSchema,
  verifyLocalCredentials,
  verifyPassword,
  workspaceSettingsInputSchema
} from "../index";
import { server } from "./fixtures/msw-server";

const keyBytes = Buffer.alloc(32, 0xa5);
const keyHex = keyBytes.toString("hex");
const keyBase64 = keyBytes.toString("base64");
const env = {
  AUTH_SECRET: "fixture-auth-secret-for-local-unit-tests",
  AUTH_LOCAL_EMAIL: " Owner@Example.test ",
  AUTH_LOCAL_PASSWORD: "fixture local password",
  ENCRYPTION_KEY: keyHex
};

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("config", () => {
  it.each(["AUTH_SECRET", "AUTH_LOCAL_PASSWORD", "ENCRYPTION_KEY"])("rejects a placeholder in %s", (field) => {
    expect(() => loadConfig({ ...env, [field]: "REPLACE_WITH_A_GENERATED_TEST_SECRET" }))
      .toThrow(/REPLACE_WITH_/);
  });

  it("requires a strong auth secret and a real 32-byte encryption key", () => {
    expect(() => loadConfig({ ...env, AUTH_SECRET: "a".repeat(31) })).toThrow(/32 characters/);
    expect(() => loadConfig({ ...env, AUTH_LOCAL_PASSWORD: "  " })).toThrow(/Secret is required/);
    expect(() => loadConfig({ ...env, ENCRYPTION_KEY: Buffer.alloc(31).toString("base64") })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...env, ENCRYPTION_KEY: `${keyBase64.slice(0, -2)}!` })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...env, ENCRYPTION_KEY: `${keyHex}\n` })).toThrow(/32 bytes/);
    expect(loadConfig({ ...env, ENCRYPTION_KEY: keyBase64 }).ENCRYPTION_KEY).toBe(keyBase64);
  });

  it("loads typed routing and safety defaults and ignores blank optional keys", () => {
    expect(loadConfig({ ...env, EXA_API_KEY: "   " })).toMatchObject({
      AUTH_LOCAL_EMAIL: "owner@example.test",
      AI_PROVIDER_FAST: "mock",
      AI_MODEL_FAST: "gpt-4o-mini",
      AI_PROVIDER_REASONING: "mock",
      AI_MODEL_REASONING: "claude-sonnet-4-20250514",
      AI_EMBEDDING_PROVIDER: "mock",
      AI_EMBEDDING_MODEL: "text-embedding-3-small",
      AI_EMBEDDING_DIMENSIONS: 1536,
      DEFAULT_DAILY_SEND_CAP: 15,
      DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD: 50,
      AUTO_SEND_TIER_A: false,
      OPEN_TRACKING_ENABLED: false,
      DATA_SNAPSHOT_DIR: "./data/snapshots",
      EXA_API_KEY: undefined
    });
  });

  it("parses explicit configuration and rejects unsupported dimensions and safety values", () => {
    expect(loadConfig({
      ...env,
      AI_PROVIDER_FAST: "openai",
      AI_MODEL_FAST: "fast-fixture",
      AI_EMBEDDING_DIMENSIONS: "1536",
      DEFAULT_DAILY_SEND_CAP: "0",
      DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD: "65",
      AUTO_SEND_TIER_A: "false",
      OPEN_TRACKING_ENABLED: "1"
    })).toMatchObject({
      AI_PROVIDER_FAST: "openai",
      AI_MODEL_FAST: "fast-fixture",
      AI_EMBEDDING_DIMENSIONS: 1536,
      DEFAULT_DAILY_SEND_CAP: 0,
      DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD: 65,
      AUTO_SEND_TIER_A: false,
      OPEN_TRACKING_ENABLED: true
    });
    expect(() => loadConfig({ ...env, AI_EMBEDDING_DIMENSIONS: "3072" })).toThrow(ZodError);
    expect(() => loadConfig({ ...env, DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD: "101" })).toThrow(ZodError);
    expect(() => loadConfig({ ...env, DEFAULT_DAILY_SEND_CAP: "-1" })).toThrow(ZodError);
    expect(() => loadConfig({ ...env, AUTO_SEND_TIER_A: "maybe" })).toThrow(ZodError);
  });
});

describe("secret encryption", () => {
  it("round-trips UTF-8 and empty strings with a random 12-byte IV and 16-byte auth tag", () => {
    const secret = "a test token 🔑\n";
    const ciphertext = encryptSecret(secret, keyHex);
    const [version, iv, tag] = ciphertext.split(":");

    expect(version).toBe("v1");
    expect(Buffer.from(iv ?? "", "base64")).toHaveLength(12);
    expect(Buffer.from(tag ?? "", "base64")).toHaveLength(16);
    expect(decryptSecret(ciphertext, keyBase64)).toBe(secret);
    expect(encryptSecret(secret, keyHex)).not.toBe(ciphertext);
    expect(decryptSecret(encryptSecret("", keyBase64.replace(/=$/, "")), keyHex)).toBe("");
  });

  it.each([["IV", 1], ["tag", 2], ["ciphertext", 3]])("rejects tampering with the %s", (_field, index) => {
    const parts = encryptSecret("a test token", keyHex).split(":");
    const bytes = Buffer.from(parts[index] ?? "", "base64");
    bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
    parts[index] = bytes.toString("base64");

    expect(() => decryptSecret(parts.join(":"), keyHex)).toThrow();
  });

  it("rejects an incorrect key, an unsupported version, and malformed base64", () => {
    const ciphertext = encryptSecret("secret", keyHex);
    expect(() => decryptSecret(ciphertext, "11".repeat(32))).toThrow();
    expect(() => decryptSecret(ciphertext.replace("v1:", "v2:"), keyHex)).toThrow(/format/);
    expect(() => decryptSecret(`${ciphertext}!`, keyHex)).toThrow(/base64/);
  });

  it("fingerprints the decoded key consistently across encodings", () => {
    const expected = createHash("sha256").update(keyBytes).digest("hex").slice(0, 16);
    expect(fingerprintKey(keyHex)).toBe(expected);
    expect(fingerprintKey(keyBase64)).toBe(expected);
    expect(fingerprintKey("11".repeat(32))).not.toBe(expected);
  });
});

describe("provider health", () => {
  it("reports every provider and keeps public ATS feeds active without credentials", () => {
    const report = getProviderHealthReport(loadConfig(env));
    expect(Object.fromEntries(report.map(({ key, status }) => [key, status]))).toEqual({
      model_fast: "Mock",
      model_reasoning: "Mock",
      embeddings: "Mock",
      greenhouse: "Active",
      lever: "Active",
      ashby: "Active",
      workable: "Missing Key",
      exa: "Missing Key",
      langsearch: "Missing Key",
      tavily: "Missing Key",
      google_custom_search: "Missing Key",
      duckduckgo: "Active",
      searxng: "Active",
      brave: "Missing Key",
      serpapi: "Missing Key",
      github: "Missing Key",
      hunter: "Missing Key",
      prospeo: "Missing Key",
      zerobounce: "Missing Key",
      pdl: "Missing Key",
      apollo: "Missing Key",
      clearbit: "Missing Key",
      gmail: "Missing Key",
      microsoft: "Missing Key",
      mock: "Mock"
    });
    expect(report).toHaveLength(25);
    expect(report.find(({ key }) => key === "gmail")?.requiredEnvVars).toEqual([
      "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET"
    ]);
  });

  it("combines env credentials and repository health without exposing credential values", () => {
    const config = loadConfig({
      ...env,
      AI_PROVIDER_FAST: "openai",
      AI_MODEL_FAST: "fast-fixture",
      AI_PROVIDER_REASONING: "gemini",
      AI_EMBEDDING_PROVIDER: "openai",
      EXA_API_KEY: "fixture-exa-private-key",
      GMAIL_CLIENT_ID: "fixture-gmail-id",
      MICROSOFT_CLIENT_ID: "fixture-microsoft-id",
      MICROSOFT_CLIENT_SECRET: "fixture-microsoft-secret"
    });
    const report = getProviderHealthReport(config, {
      openai: { hasCredentials: true },
      model_fast: { degraded: true },
      greenhouse: { hasCredentials: false },
      workable: { hasCredentials: true }
    });

    expect(report).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "exa", status: "Active", category: "search" }),
      expect.objectContaining({ key: "model_fast", status: "Degraded", provider: "openai", model: "fast-fixture" }),
      expect.objectContaining({ key: "model_reasoning", status: "Missing Key" }),
      expect.objectContaining({ key: "embeddings", status: "Active" }),
      expect.objectContaining({ key: "greenhouse", status: "Active" }),
      expect.objectContaining({ key: "workable", status: "Active" }),
      expect.objectContaining({ key: "gmail", status: "Missing Key" }),
      expect.objectContaining({ key: "microsoft", status: "Degraded" })
    ]));
    expect(JSON.stringify(report)).not.toContain(config.EXA_API_KEY);
    expect(JSON.stringify(report)).not.toContain(config.MICROSOFT_CLIENT_SECRET);
  });
});

describe("entity resolution", () => {
  it("normalizes domains, strips URL tracking, and normalizes whitespace in names", () => {
    expect(canonicalizeDomain(" HTTPS://WWW.Example.CO.UK:8443/careers/?utm_source=demo#role ")).toBe("example.co.uk");
    expect(canonicalizeDomain("www.Acme.test.:8080/roles/")).toBe("acme.test");
    expect(stripQueryAndFragment("https://acme.test/Role?utm_source=demo#about")).toBe("https://acme.test/Role");
    expect(stripQueryAndFragment("https://acme.test/Role#about")).toBe("https://acme.test/Role");
    expect(normalizeName("  Zoë\t  Lee  ")).toBe("zoë lee");
  });

  it("canonicalizes social identities from profile URLs", () => {
    expect(extractCanonicalSocialHandle("https://www.github.com/OctoCat/?tab=repositories")).toBe("github.com/octocat");
    expect(extractCanonicalSocialHandle("https://uk.linkedin.com/in/Zoe-Lee/?trk=search")).toBe("linkedin.com/in/zoe-lee");
    expect(extractCanonicalSocialHandle("https://twitter.com/Zoe_Lee#bio")).toBe("x.com/zoe_lee");
    expect(extractCanonicalSocialHandle("https://x.com/Zoe_Lee")).toBe("x.com/zoe_lee");
    expect(extractCanonicalSocialHandle("https://github.com/OctoCat/repo")).toBeUndefined();
    expect(extractCanonicalSocialHandle("https://linkedin.com.example.test/in/Zoe-Lee")).toBeUndefined();
  });

  it("uses the ATS ID, URL without tracking, or normalized title and location in order", () => {
    const input = { canonicalDomain: "example.test", title: " Senior   Designer ", location: "New York" };
    const url = "https://example.test/roles/12";
    const digest = (identity: string) => createHash("sha256").update(`example.test|${identity}`).digest("hex");

    expect(computeOpportunityDedupeKey({ ...input, externalAtsId: "job-12", url })).toBe(digest("job-12"));
    expect(computeOpportunityDedupeKey({ ...input, url: `${url}?utm_source=one#role` })).toBe(digest(url));
    expect(computeOpportunityDedupeKey({ ...input, url: `${url}?utm_source=two` })).toBe(digest(url));
    expect(computeOpportunityDedupeKey(input)).toBe(digest("senior designernew york"));
  });

  it("prefers verified email, then canonical social identity, then name and company domain", () => {
    const input = { normalizedName: "Zoë Lee", canonicalDomain: "example.test" };
    expect(computePersonDedupeKey({ ...input, verifiedEmail: " ZOE@example.test ", socialHandle: "x.com/zoe" }))
      .toBe(computePersonDedupeKey({ verifiedEmail: "zoe@example.test" }));
    expect(computePersonDedupeKey({ ...input, socialHandle: "https://twitter.com/Zoe" }))
      .toBe(computePersonDedupeKey({ socialHandle: "x.com/zoe" }));
    expect(computePersonDedupeKey(input))
      .toBe(computePersonDedupeKey({ normalizedName: " zoë LEE ", canonicalDomain: "www.example.test" }));
    expect(computePersonDedupeKey(input))
      .not.toBe(computePersonDedupeKey({ ...input, canonicalDomain: "other.test" }));
  });
});

describe("manual imports", () => {
  it("parses quoted opportunity CSV rows and detects edits to an existing ATS posting", () => {
    const headers = "title,company,domain,url,type,location,external_id,posted_at";
    const row = 'Designer,"Acme, Inc.",www.ACME.test,https://example.test/jobs/12?utm_source=one,job,Remote,12,2026-12-10';
    const [initial] = parseOpportunitiesCsv(`\uFEFF${headers}\n${row}\n`);
    const [trackingChange] = parseOpportunitiesCsv(`${headers}\n${row.replace("source=one", "source=two")}`);
    const [edit] = parseOpportunitiesCsv(`${headers}\n${row.replace("Designer,", "Senior Designer,")}`);

    expect(initial).toMatchObject({
      title: "Designer",
      company: "Acme, Inc.",
      canonical_domain: "acme.test",
      canonical_url: "https://example.test/jobs/12",
      type: "job",
      location: "Remote",
      external_id: "12",
      posted_at: new Date("2026-12-10"),
      source: "csv_import",
      dedupe_key: computeOpportunityDedupeKey({ canonicalDomain: "acme.test", externalAtsId: "12" }),
      content_hash: expect.stringMatching(/^[0-9a-f]{64}$/)
    });
    expect(trackingChange?.content_hash).toBe(initial?.content_hash);
    expect(edit?.dedupe_key).toBe(initial?.dedupe_key);
    expect(edit?.content_hash).not.toBe(initial?.content_hash);
  });

  it("validates manual URLs and produces consistent identity and content hashes across import formats", () => {
    const record = parseManualUrlImport({ url: "https://WWW.ACME.test/jobs/42?utm_source=manual#top", title: " Designer " });
    expect(record).toMatchObject({
      canonical_domain: "acme.test",
      canonical_url: "https://www.acme.test/jobs/42",
      title: "Designer",
      source: "manual_url"
    });
    const [csvRecord] = parseOpportunitiesCsv("title,url\nDesigner,https://www.acme.test/jobs/42?utm_source=csv");
    expect(csvRecord?.dedupe_key).toBe(record.dedupe_key);
    expect(csvRecord?.content_hash).toBe(record.content_hash);
    expect(parseManualUrlImport({ url: "https://acme.test/jobs/42" }).title).toBeUndefined();
    expect(() => parseManualUrlImport({ url: "file:///etc/passwd" })).toThrow(ZodError);
    expect(() => parseManualUrlImport({ url: "https://user:secret@acme.test/jobs" })).toThrow(ZodError);
  });

  it("rejects invalid CSV headers and field values", () => {
    expect(() => parseOpportunitiesCsv("company,url\nAcme,https://acme.test/job")).toThrow(/Missing CSV header: title/);
    expect(() => parseOpportunitiesCsv("title,title\nDesigner,Engineer")).toThrow(/headers must be unique/);
    expect(() => parseOpportunitiesCsv("title,domain,posted_at\nDesigner,acme.test,2026-02-30")).toThrow(ZodError);
    expect(() => parseOpportunitiesCsv("title,company\nDesigner,Acme")).toThrow(ZodError);
    for (const header of ["description", "raw_description"]) {
      const csv = `title,domain,${header}\nDesigner,acme.test`;
      expect(() => parseOpportunitiesCsv(`${csv},Raw listing text`)).toThrow(/Phase 2 quarantine/);
      const [record] = parseOpportunitiesCsv(`${csv},`);
      expect(record).not.toHaveProperty(header);
    }
    expect(() => parseManualUrlImport({ url: "not a URL" })).toThrow(ZodError);
    expect(() => parseOpportunitiesCsv("title,url\nEngineer,https://.")).toThrow(ZodError);
  });

  it("keeps posting identifiers in query URLs and uses employer domains on shared boards", () => {
    const first = parseManualUrlImport({ url: "https://acme.test/view?jobId=41&utm_source=email" });
    const second = parseManualUrlImport({ url: "https://acme.test/view?jobId=42" });
    expect(first.canonical_url).toBe("https://acme.test/view?jobId=41");
    expect(first.dedupe_key).not.toBe(second.dedupe_key);
    expect(() => parseManualUrlImport({ url: "https://jobs.lever.co/example/role" })).toThrow(/employer/);
    expect(parseManualUrlImport({ url: "https://jobs.lever.co/example/role", domain: "example.test" }).canonical_domain)
      .toBe("example.test");
    expect(() => parseOpportunitiesCsv("title,domain,external_id\nDesigner,jobs.lever.co,12")).toThrow(/employer/);
    expect(() => parseOpportunitiesCsv("title,url,company\nDesigner,https://job-boards.eu.greenhouse.io/acme/42,Acme")).toThrow(/employer/);
    expect(() => parseManualUrlImport({ url: "https://jobs.lever.co/acme/42", domain: "https://jobs.ashbyhq.com" })).toThrow(/employer/);
  });

  it("requires an employer domain for Jobvite URL and CSV imports", () => {
    const url = "https://jobs.jobvite.com/acme/job/42";
    const domain = "acme.test";
    expect(() => parseManualUrlImport({ url, company: "Acme" })).toThrow(/employer/);
    expect(() => parseManualUrlImport({ url, domain: "https://www.jobvite.com" })).toThrow(/employer/);
    expect(() => parseOpportunitiesCsv(`title,url,company\nEngineer,${url},Acme`)).toThrow(/employer/);
    expect(() => parseOpportunitiesCsv("title,domain,external_id\nEngineer,jobs.jobvite.com,42")).toThrow(/employer/);
    expect(parseManualUrlImport({ url, domain }).canonical_domain).toBe(domain);
    expect(parseOpportunitiesCsv(`title,url,domain,external_id\nEngineer,${url},${domain},42`))
      .toMatchObject([{ canonical_domain: domain, canonical_url: url, external_id: "42" }]);
    for (const host of ["jobs.jobvite.com.acme.test", "jobs.notjobvite.com", "careers.acme.test"]) {
      expect(parseManualUrlImport({ url: `https://${host}/jobs/42` }).canonical_domain).toBe(host);
    }
  });

  it.each([
    ["https://job-boards.eu.greenhouse.io/acme", "gh_jid", "gh_src", "%67H_SRC", "lever-source"],
    ["https://jobs.eu.lever.co/acme", "posting", "lever-source", "Lever-Source", "gh_src"]
  ])("strips only its own referral keys on %s", (base, postingKey, referralKey, encodedKey, otherReferralKey) => {
    const domain = "acme.test";
    const url = `${base}?${postingKey}=42&tag=A%20B%2B~&tag=two&${otherReferralKey}=kept#/details/42`;
    const tagged = url.replace("&tag=two", `&amp;${encodedKey}=one&tag=two&${referralKey}=two`);
    const plain = parseManualUrlImport({ url, domain });
    expect(parseManualUrlImport({ url: tagged, domain })).toEqual(plain);
    expect(parseOpportunitiesCsv(`title,domain,url\nEngineer,${domain},${tagged}`)).toMatchObject([
      { canonical_url: url, dedupe_key: plain.dedupe_key }
    ]);
  });

  it("keeps similarly named parameters on employer and lookalike hosts", () => {
    for (const host of ["careers.acme.test", "greenhouse.io.acme.test", "jobs.notlever.co"]) {
      const url = `https://${host}/view?gh_src=42&lever-source=43#jobId=42`;
      expect(parseManualUrlImport({ url }).canonical_url).toBe(url);
    }
  });

  it("preserves the encoding, repeated parameters, and route of navigable posting links", () => {
    const url = "https://acme.test/view?jobId=A%20B%2B~&tag=one&tag=two#/details/42";
    const tracked = "https://acme.test/view?jobId=A%20B%2B~&amp;utm_source=mail&amp;tag=one&tag=two#/details/42";
    expect(parseManualUrlImport({ url: tracked })).toMatchObject({
      canonical_url: url,
      dedupe_key: parseManualUrlImport({ url }).dedupe_key
    });
    expect(parseManualUrlImport({ url: "https://acme.test/view#jobId=42" }).canonical_url)
      .toBe("https://acme.test/view#jobId=42");
  });

  it("accepts pasted profile or job text as LinkedIn manual input", () => {
    expect(parseLinkedInManualImport({
      kind: "profile", text: "Zoë Lee\nDesigner at Acme", url: "https://www.linkedin.com/in/zoe-lee"
    })).toMatchObject({ kind: "profile", text: "Zoë Lee\nDesigner at Acme", source: "linkedin_manual" });
    expect(parseLinkedInManualImport({ kind: "job", text: "Senior Designer\nAcme" }))
      .toEqual({ kind: "job", text: "Senior Designer\nAcme", source: "linkedin_manual" });
    expect(() => parseLinkedInManualImport({ url: "https://www.linkedin.com/in/zoe-lee" })).toThrow(ZodError);
  });

  it("parses a user-uploaded LinkedIn Connections archive with a Notes preamble and blank contact fields", () => {
    const csvText = [
      "\uFEFFNotes:",
      "An explanation, with commas, about omitted email addresses.",
      "",
      '"First Name","Last Name","URL","Email Address","Company","Position","Connected On"',
      'Zoë,Lee,https://www.linkedin.com/in/Zoe-Lee/?trk=export,ZOE@example.test,"Acme, Inc.",Designer,12 Dec 2026',
      "Lin,Li,,,Example,Engineer,10 Dec 2026"
    ].join("\r\n");

    expect(parseLinkedInManualImport({ csvText })).toMatchObject({
      kind: "connections_csv",
      source: "user_authorized_contacts",
      connections: [
        {
          first_name: "Zoë",
          last_name: "Lee",
          full_name: "Zoë Lee",
          normalized_name: "zoë lee",
          url: "https://www.linkedin.com/in/Zoe-Lee/",
          social_handle: "linkedin.com/in/zoe-lee",
          email: "zoe@example.test",
          company: "Acme, Inc.",
          position: "Designer",
          connected_on: "12 Dec 2026"
        },
        { full_name: "Lin Li", url: undefined, email: undefined }
      ]
    });
    expect(() => parseLinkedInManualImport({ csvText: "title,company\nDesigner,Acme" })).toThrow(/Connections CSV header/);
    expect(() => parseLinkedInManualImport({
      csvText: "First Name,Last Name,Email Address\nZoë,Lee,bad-address"
    })).toThrow(ZodError);
  });

  it("keeps valid LinkedIn contacts when optional profile URLs are malformed", () => {
    const invalid = ["not a URL", "https://.", "https://linkedin.com/in/%ZZ", "https://other.test/in/example"];
    const csvText = ["First Name,Last Name,URL", ...invalid.map((url) => `Unusable,Profile,${url}`),
      "Valid,Profile,https://www.linkedin.com/in/valid"].join("\n");
    const parsed = parseLinkedInManualImport({ kind: "connections_csv", csvText });
    expect(parsed.kind === "connections_csv" && parsed.connections.map((row) => row.social_handle))
      .toEqual([undefined, undefined, undefined, undefined, "linkedin.com/in/valid"]);
  });

  it("validates and trims user-authored LinkedIn profile notes", () => {
    const profile = { kind: "profile", url: "https://www.linkedin.com/in/example", fullName: "Example" };
    expect(linkedInImportSchema.parse({ ...profile, text: "  Met at the workshop.  " })).toMatchObject({ text: "Met at the workshop." });
    expect(linkedInImportSchema.safeParse({ ...profile, text: "a".repeat(20_001) }).success).toBe(false);
    expect(linkedInImportSchema.safeParse({ ...profile, text: "invalid\0note" }).success).toBe(false);
  });
});

describe("profile inputs", () => {
  const weights = {
    role_fit: 25,
    company_fit: 15,
    seniority: 10,
    freshness: 10,
    signal_strength: 15,
    contactability: 15,
    feedback_affinity: 10
  };

  it("requires precisely the seven scoring features and a total weight of 100", () => {
    expect(targetProfileInputSchema.parse({ label: "Design roles", scoring_weights_json: weights }).scoring_weights_json)
      .toEqual(weights);
    expect(() => targetProfileInputSchema.parse({
      label: "Design roles", scoring_weights_json: { ...weights, role_fit: 24 }
    })).toThrow(/sum to 100/);
    expect(targetProfileInputSchema.safeParse({
      label: "Design roles", scoring_weights_json: { ...weights, feedback_affinity: undefined, other: 10 }
    }).success).toBe(false);
  });

  it("validates a profile and workspace settings and rejects unknown keys and invalid limits", () => {
    expect(userProfileInputSchema.parse({ name: " Zoë Lee ", timezone: "Asia/Kolkata" }).name).toBe("Zoë Lee");
    expect(userProfileInputSchema.safeParse({ name: "Zoë Lee", timezone: "Nowhere/Test" }).success).toBe(false);
    expect(userProfileInputSchema.safeParse({ name: "Zoë Lee", workspace_id: "other" }).success).toBe(false);
    expect(workspaceSettingsInputSchema.parse({ daily_send_cap: 0, dossier_completeness_threshold: 50 })).toEqual({
      daily_send_cap: 0, dossier_completeness_threshold: 50
    });
    expect(workspaceSettingsInputSchema.safeParse({ jitter_min_sec: 720, jitter_max_sec: 180 }).success).toBe(false);
    expect(workspaceSettingsInputSchema.safeParse({ open_tracking_enabled: "false" }).success).toBe(false);
  });
});

describe("local auth", () => {
  it("hashes passwords with a random salt and verifies only the matching password", () => {
    const password = "fixture password";
    const hash = hashPassword(password);
    expect(hashPassword(password)).not.toBe(hash);
    expect(verifyPassword(password, hash)).toBe(true);
    expect(verifyPassword("wrong password", hash)).toBe(false);
    expect(verifyPassword(password, hash.slice(0, -1))).toBe(false);
  });

  it("matches the configured email case-insensitively and the password exactly", () => {
    const config = loadConfig(env);
    expect(verifyLocalCredentials(" OWNER@example.test ", env.AUTH_LOCAL_PASSWORD, config)).toBe(true);
    expect(verifyLocalCredentials("other@example.test", env.AUTH_LOCAL_PASSWORD, config)).toBe(false);
    expect(verifyLocalCredentials("owner@example.test", `${env.AUTH_LOCAL_PASSWORD} `, config)).toBe(false);
  });
});

it("serves HTTP fixtures through MSW", async () => {
  const url = "https://example.test/provider-health";
  server.use(http.get(url, () => HttpResponse.json({ status: "Active" })));

  const response = await fetch(url);
  expect(response.ok).toBe(true);
  await expect(response.json()).resolves.toEqual({ status: "Active" });
});
