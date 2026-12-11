import { isDeepStrictEqual } from "node:util";
import { createDb, type Database } from "@opportunity-os/db";
import { companies, opportunities, workspaces } from "@opportunity-os/db/schema";
import { and, desc, eq, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { parseManualUrlImport, parseOpportunitiesCsv } from "./csv-import";
import {
  canonicalizeDomain, canonicalizeOpportunityUrl, computeOpportunityContentHash, computeOpportunityDedupeKey,
  getOpportunityReferralParameter, isSharedJobBoard, normalizeName, stripQueryAndFragment
} from "./entity-resolution";

export const opportunityImportSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("url"),
    url: z.string().min(1).max(4096),
    title: z.string().max(300).optional(),
    company: z.string().max(300).optional(),
    domain: z.string().max(4096).optional()
  }),
  z.strictObject({ kind: z.literal("csv"), csvText: z.string().min(1).max(1_000_000) })
]);

export class InvalidOpportunityImport extends Error {}

function parseImport(input: z.infer<typeof opportunityImportSchema>) {
  try {
    if (input.kind === "csv") return parseOpportunitiesCsv(input.csvText);
    const { url, title, company, domain } = input;
    return [parseManualUrlImport({ url, title, company, domain })];
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues.map(({ path, message }) => path.length ? `${path.join(".")} — ${message}` : message).join(". ")
      : "Check the CSV headers and ensure each row has the same number of fields.";
    throw new InvalidOpportunityImport(message);
  }
}

export async function listOpportunities({ workspaceId }: LocalActor) {
  return createDb().select({
    id: opportunities.id,
    title: opportunities.title,
    canonicalUrl: opportunities.canonicalUrl,
    source: opportunities.source,
    companyName: companies.name
  }).from(opportunities).innerJoin(companies, and(
    eq(companies.id, opportunities.companyId), eq(companies.workspaceId, workspaceId)
  )).where(eq(opportunities.workspaceId, workspaceId)).orderBy(desc(opportunities.createdAt), opportunities.id);
}

async function resolvePosting(db: Pick<Database, "select">, workspaceId: string, record: ReturnType<typeof parseImport>[number]) {
  const findPostings = (identity: SQL, alternate?: SQL) => db.select({
    id: opportunities.id,
    dedupeKey: opportunities.dedupeKey,
    companyDomain: companies.canonicalDomain,
    companyName: companies.name,
    fields: {
      companyId: opportunities.companyId,
      title: opportunities.title,
      type: opportunities.type,
      canonicalUrl: opportunities.canonicalUrl,
      externalId: opportunities.externalId,
      postedAt: opportunities.postedAt,
      location: opportunities.location
    }
  }).from(opportunities).innerJoin(companies, and(
    eq(companies.id, opportunities.companyId), eq(companies.workspaceId, workspaceId)
  )).where(and(eq(opportunities.workspaceId, workspaceId), or(identity, alternate)));

  const findPostingsByUrl = async (url: string) => {
    const exactUrl = eq(opportunities.canonicalUrl, url);
    if (!getOpportunityReferralParameter(canonicalizeDomain(url))) return findPostings(exactUrl).limit(2);

    // Legacy referral tags can appear anywhere in the query. Compare full canonical URLs before counting matches.
    const queryPrefix = `${stripQueryAndFragment(url)}?`;
    const candidates = await findPostings(exactUrl, sql`starts_with(${opportunities.canonicalUrl}, ${queryPrefix})`);
    return candidates.filter(({ fields: { canonicalUrl } }) =>
      canonicalUrl === url || (canonicalUrl !== null && canonicalizeOpportunityUrl(canonicalUrl) === url));
  };

  const ambiguous = "The URL or external ID matches multiple postings. Resolve the conflicting records before importing.";
  const url = record.canonical_url;
  const [urlMatch, otherUrlMatch] = url ? await findPostingsByUrl(url) : [];
  if (otherUrlMatch) throw new InvalidOpportunityImport(ambiguous);

  const canonicalDomain = record.domain ?? urlMatch?.companyDomain ?? record.canonical_domain;
  let promotedCompanyName: string | undefined;
  if (url && urlMatch && urlMatch.companyDomain !== canonicalDomain) {
    const urlHost = canonicalizeDomain(url);
    // Only a domain matching the posting host can be promoted, including legacy shared ATS imports.
    const usesPostingHost = urlMatch.companyDomain === urlHost;
    const legacyBoard = usesPostingHost && isSharedJobBoard(urlHost);
    const employerParent = usesPostingHost && canonicalDomain.includes(".") && urlHost.endsWith(`.${canonicalDomain}`);
    if (!legacyBoard && !employerParent) {
      throw new InvalidOpportunityImport("This posting URL already belongs to a different employer domain.");
    }
    if (employerParent && urlMatch.companyName !== urlHost) promotedCompanyName = urlMatch.companyName;
  }

  const externalId = record.external_id ?? urlMatch?.fields.externalId;
  const candidateKey = computeOpportunityDedupeKey({
    canonicalDomain, externalAtsId: externalId, url, title: record.title, location: record.location
  });
  const [identityMatch, otherIdentityMatch] = await findPostings(eq(opportunities.dedupeKey, candidateKey),
    externalId ? and(eq(companies.canonicalDomain, canonicalDomain), eq(opportunities.externalId, externalId)) : undefined).limit(2);
  if (otherIdentityMatch || (urlMatch && identityMatch && urlMatch.id !== identityMatch.id)) {
    throw new InvalidOpportunityImport(ambiguous);
  }
  if (urlMatch?.fields.externalId && record.external_id && urlMatch.fields.externalId !== record.external_id) {
    throw new InvalidOpportunityImport("This posting URL already has a different external ID.");
  }
  if (identityMatch && !urlMatch) {
    // Historical keys hash ID, URL, or title/location without a prefix identifying which one was used.
    const previous = identityMatch.fields;
    if (identityMatch.companyDomain !== canonicalDomain || previous.externalId !== (record.external_id ?? null) ||
        (!externalId && previous.canonicalUrl && previous.canonicalUrl !== url) ||
        (!externalId && !url && normalizeName(previous.title) !== normalizeName(record.title ?? ""))) {
      throw new InvalidOpportunityImport("The posting key conflicts with an existing identity. Check the URL, employer domain and external ID.");
    }
  }
  const existing = urlMatch ?? identityMatch;
  const keepDedupeKey = existing && !record.external_id && existing.companyDomain === canonicalDomain &&
    (!urlMatch || urlMatch.fields.canonicalUrl === url);
  const dedupeKey = keepDedupeKey ? existing.dedupeKey : candidateKey;
  return { existing, canonicalDomain, dedupeKey, promotedCompanyName };
}

export async function importOpportunities({ workspaceId }: LocalActor, input: z.infer<typeof opportunityImportSchema>) {
  const records = parseImport(input);
  if (!records.length) throw new InvalidOpportunityImport("The CSV contains no opportunity rows.");
  if (records.length > 1000) throw new InvalidOpportunityImport("Import at most 1,000 opportunities per CSV.");

  return createDb().transaction(async (db) => {
    // A URL-only import and an ATS import can use different unique keys for the same posting.
    await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("no key update");

    const counts = { created: 0, updated: 0, unchanged: 0 };
    for (const record of records) {
      const url = record.canonical_url;
      const { existing, canonicalDomain, dedupeKey, promotedCompanyName } = await resolvePosting(db, workspaceId, record);
      const companyName = record.company ?? promotedCompanyName ?? canonicalDomain;
      const [companyChange] = await db.insert(companies).values({ workspaceId, canonicalDomain, name: companyName })
        .onConflictDoUpdate({
          target: [companies.workspaceId, companies.canonicalDomain],
          set: { name: companyName },
          setWhere: and(eq(companies.name, canonicalDomain), ne(companies.name, companyName))
        }).returning({ id: companies.id, name: companies.name });

      const company = companyChange ?? await db.query.companies.findFirst({
        where: (table, { eq, and }) => and(eq(table.canonicalDomain, canonicalDomain), eq(table.workspaceId, workspaceId)),
        columns: { id: true, name: true }
      });
      if (!company) throw new Error("Company could not be resolved");

      const previous = existing?.fields;
      const values = {
        companyId: company.id,
        title: record.title ?? previous?.title ?? url ?? canonicalDomain,
        type: record.type ?? previous?.type ?? "job" as const,
        canonicalUrl: url ?? previous?.canonicalUrl ?? null,
        externalId: record.external_id ?? previous?.externalId ?? null,
        postedAt: record.posted_at ?? previous?.postedAt ?? null,
        location: record.location ?? previous?.location ?? null
      };
      if (existing && !companyChange && existing.dedupeKey === dedupeKey && isDeepStrictEqual(values, previous)) {
        counts.unchanged++;
        continue;
      }
      const contentHash = computeOpportunityContentHash({
        ...values, canonicalDomain, company: company.name, url: values.canonicalUrl, externalAtsId: values.externalId
      });
      if (!existing) {
        await db.insert(opportunities).values({ workspaceId, dedupeKey, ...values, contentHash, source: record.source });
        counts.created++;
        continue;
      }

      await db.update(opportunities).set({
        companyId: company.id, dedupeKey, contentHash, source: record.source, lastChangeType: "updated",
        title: record.title, type: record.type, canonicalUrl: url, externalId: record.external_id,
        postedAt: record.posted_at, location: record.location
      }).where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, existing.id)));
      counts.updated++;
    }
    return counts;
  });
}
