import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  canonicalizeDomain,
  canonicalizeOpportunityUrl,
  computeOpportunityContentHash,
  computeOpportunityDedupeKey,
  extractCanonicalSocialHandle,
  isSharedJobBoard,
  normalizeName,
  parseHttpUrl,
  stripQueryAndFragment
} from "./entity-resolution";

const requiredText = z.string().trim().min(1);
const optionalText = z.string().trim().optional().transform((value) => value || undefined);
const httpUrl = z.string().trim().transform((value, ctx) => {
  try {
    return parseHttpUrl(value).href;
  } catch (error) {
    ctx.addIssue({ code: "custom", message: error instanceof TypeError ? error.message : "Expected an HTTP or HTTPS URL" });
    return z.NEVER;
  }
});
const optionalUrl = optionalText.pipe(httpUrl.optional());
const optionalDomain = optionalText.transform((value, ctx) => {
  if (value === undefined) {
    return undefined;
  }
  try {
    return canonicalizeDomain(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "Expected a company domain or HTTP(S) URL" });
    return z.NEVER;
  }
});

const opportunityType = z.enum(["job", "gig", "consulting", "conference", "vc", "other"]);
const postedDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform((value) => new Date(value));
const quarantinedDescription = optionalText.refine((value) => value === undefined,
  "Remove the description values. Job descriptions require the Phase 2 quarantine.");

function hasEmployerDomain({ domain, url }: { domain?: string; url?: string }) {
  return domain ? !isSharedJobBoard(domain) : !url || !isSharedJobBoard(canonicalizeDomain(url));
}
const employerDomainIssue = { path: ["domain"], message: "Enter the employer's own domain for a shared job-board URL" };

const opportunityCsvRow = z.object({
  title: requiredText,
  company: optionalText,
  domain: optionalDomain,
  url: optionalUrl,
  type: optionalText.pipe(opportunityType.optional()),
  location: optionalText,
  description: quarantinedDescription,
  raw_description: quarantinedDescription,
  external_id: optionalText,
  posted_at: optionalText.pipe(postedDate.optional())
}).refine(({ domain, url }) => Boolean(domain || url), {
  path: ["domain"],
  message: "A company domain or an opportunity URL is required"
}).refine(hasEmployerDomain, employerDomainIssue);

const manualUrlInput = z.strictObject({ url: httpUrl, title: optionalText, company: optionalText, domain: optionalDomain })
  .refine(hasEmployerDomain, employerDomainIssue);
export type ManualUrlImportInput = z.input<typeof manualUrlInput>;

function readCsv(csvText: string, requiredHeaders: readonly string[]): unknown[] {
  return parse(csvText, {
    bom: true,
    trim: true,
    skip_empty_lines: true,
    columns: (header: string[]) => {
      const names = header.map((name) => name.trim().toLowerCase());
      if (new Set(names).size !== names.length) {
        throw new Error("CSV headers must be unique");
      }
      for (const name of requiredHeaders) {
        if (!names.includes(name)) {
          throw new Error(`Missing CSV header: ${name}`);
        }
      }
      return names;
    }
  });
}

function opportunityRecord<T extends { title?: string; canonical_url?: string; source: "csv_import" | "manual_url" }>(
  { domain, company, type, location, external_id, posted_at }: Partial<z.output<typeof opportunityCsvRow>>,
  posting: T
) {
  const canonicalDomain = domain ?? canonicalizeDomain(posting.canonical_url ?? "");
  const identity = { canonicalDomain, url: posting.canonical_url, externalAtsId: external_id, title: posting.title, location };
  return {
    ...posting,
    domain,
    canonical_domain: canonicalDomain,
    company,
    type,
    location,
    external_id,
    posted_at,
    dedupe_key: computeOpportunityDedupeKey(identity),
    content_hash: computeOpportunityContentHash({ ...identity, company, type, postedAt: posted_at })
  };
}

export function parseOpportunitiesCsv(csvText: string) {
  const rows = z.array(opportunityCsvRow).parse(readCsv(csvText, ["title"]));
  return rows.map((row) => opportunityRecord(row, {
    title: row.title, canonical_url: row.url ? canonicalizeOpportunityUrl(row.url) : undefined, source: "csv_import"
  }));
}

export function parseManualUrlImport(input: unknown) {
  const row = manualUrlInput.parse(input);
  return opportunityRecord(row, { title: row.title, canonical_url: canonicalizeOpportunityUrl(row.url), source: "manual_url" });
}

const linkedinUrl = httpUrl.refine((value) => {
  const domain = canonicalizeDomain(value);
  return domain === "linkedin.com" || domain.endsWith(".linkedin.com");
}, "Expected a LinkedIn URL");

const linkedInConnectionRow = z.object({
  "first name": optionalText,
  "last name": optionalText,
  url: optionalText.transform((value) => linkedinUrl.safeParse(value).data),
  "email address": optionalText.pipe(z.email().toLowerCase().optional()),
  company: optionalText,
  position: optionalText,
  "connected on": optionalText
}).refine((row) => Boolean(row["first name"] || row["last name"]), {
  path: ["first name"],
  message: "A first or last name is required"
});

const linkedInPastedText = z.strictObject({
  kind: z.enum(["paste", "profile", "job"]).default("paste"),
  text: requiredText,
  url: linkedinUrl.optional()
});
const linkedInConnectionsCsv = z.strictObject({
  kind: z.literal("connections_csv").default("connections_csv"),
  csvText: requiredText
});
const linkedInManualInput = z.union([linkedInPastedText, linkedInConnectionsCsv]);
export type LinkedInManualImportInput = z.input<typeof linkedInManualInput>;

const connectionsHeader = /^[\t \uFEFF]*"?First Name"?[\t ]*,[\t ]*"?Last Name"?[\t ]*(?:,|$)/im;

export function parseLinkedInManualImport(input: unknown) {
  const manual = linkedInManualInput.parse(input);
  if (manual.kind !== "connections_csv") {
    return { ...manual, source: "linkedin_manual" as const };
  }

  // LinkedIn can prepend a Notes section before the CSV header.
  const header = connectionsHeader.exec(manual.csvText);
  if (!header) {
    throw new Error("Missing LinkedIn Connections CSV header");
  }

  const records = readCsv(manual.csvText.slice(header.index), ["first name", "last name"]);
  const connections = z.array(linkedInConnectionRow).parse(records).map((row) => {
    const firstName = row["first name"];
    const lastName = row["last name"];
    const fullName = [firstName, lastName].filter(Boolean).join(" ");
    return {
      first_name: firstName,
      last_name: lastName,
      full_name: fullName,
      normalized_name: normalizeName(fullName),
      url: row.url ? stripQueryAndFragment(row.url) : undefined,
      social_handle: row.url ? extractCanonicalSocialHandle(row.url) : undefined,
      email: row["email address"],
      company: row.company,
      position: row.position,
      connected_on: row["connected on"]
    };
  });

  return { kind: manual.kind, source: "user_authorized_contacts" as const, connections };
}
