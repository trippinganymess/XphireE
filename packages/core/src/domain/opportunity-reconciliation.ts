import { isDeepStrictEqual } from "node:util";
import type { Database } from "@opportunity-os/db";
import { companies, opportunities, workspaces } from "@opportunity-os/db/schema";
import { and, eq, ne, or, sql, type SQL } from "drizzle-orm";
import {
  canonicalizeDomain, canonicalizeOpportunityUrl, computeOpportunityContentHash, computeOpportunityDedupeKey,
  getOpportunityReferralParameter, isSharedJobBoard, normalizeName, stripQueryAndFragment
} from "./entity-resolution";

export class InvalidOpportunityImport extends Error {}

export type ReconciliationTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface OpportunityRecord {
  domain?: string;
  canonical_domain: string;
  canonical_url?: string;
  title?: string;
  company?: string;
  location?: string;
  external_id?: string;
  posted_at?: Date;
  type?: typeof opportunities.$inferInsert.type;
  source: string;
}

export function lockOpportunityWorkspace(db: ReconciliationTx, workspaceId: string) {
  // An import may acquire an ATS identity after the same URL was collected without one.
  return db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("no key update");
}

async function resolvePosting(db: Pick<Database, "select">, workspaceId: string, record: OpportunityRecord) {
  const findPostings = (identity: SQL, alternate?: SQL) => db.select({
    id: opportunities.id,
    dedupeKey: opportunities.dedupeKey,
    contentHash: opportunities.contentHash,
    lastObservedAt: opportunities.lastObservedAt,
    sourceUpdatedAt: opportunities.sourceUpdatedAt,
    source: opportunities.source,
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

export async function reconcileOpportunity(
  db: ReconciliationTx, workspaceId: string, record: OpportunityRecord,
  observation?: { contentHash: string; retrievedAt: Date; updatedAt?: Date }
) {
  const url = record.canonical_url;
  const { existing, canonicalDomain, dedupeKey, promotedCompanyName } = await resolvePosting(db, workspaceId, record);
  const stale = existing && observation && ((existing.lastObservedAt && observation.retrievedAt < existing.lastObservedAt) ||
      (existing.source === record.source && existing.sourceUpdatedAt && observation.updatedAt &&
       observation.updatedAt < existing.sourceUpdatedAt));
  const suppliesIdentity = existing && (existing.dedupeKey !== dedupeKey || existing.companyDomain !== canonicalDomain ||
    (!existing.fields.externalId && record.external_id) || (!existing.fields.canonicalUrl && url));
  if (stale && !suppliesIdentity) {
    return { id: existing.id, companyName: existing.companyName, change: "unchanged" as const };
  }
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

  // An older snapshot may be the first to establish the ATS ID. Preserve newer posting content while linking its identity.
  if (stale) {
    await db.update(opportunities).set({ companyId: company.id, dedupeKey, lastChangeType: "updated",
      externalId: existing.fields.externalId ?? record.external_id, canonicalUrl: existing.fields.canonicalUrl ?? url })
      .where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, existing.id)));
    return { id: existing.id, companyName: company.name, change: "updated" as const };
  }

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
  const sameFields = existing && !companyChange && existing.dedupeKey === dedupeKey && isDeepStrictEqual(values, previous);
  const unchanged = sameFields && (!observation || existing.contentHash === observation.contentHash);
  if (existing && unchanged && !observation) {
    return { id: existing.id, companyName: company.name, change: "unchanged" as const };
  }

  const contentHash = observation?.contentHash ?? computeOpportunityContentHash({
    ...values, canonicalDomain, company: company.name, url: values.canonicalUrl, externalAtsId: values.externalId
  });
  const observed = observation && { lastObservedAt: observation.retrievedAt,
    sourceUpdatedAt: observation.updatedAt ?? (existing?.source === record.source ? existing.sourceUpdatedAt : null) };
  if (!existing) {
    const [posting] = await db.insert(opportunities).values({
      workspaceId, dedupeKey, ...values, ...observed, contentHash, source: record.source
    }).returning({ id: opportunities.id });
    if (!posting) throw new Error("The posting could not be created");
    return { id: posting.id, companyName: company.name, change: "created" as const };
  }

  const change = unchanged ? "unchanged" as const : "updated" as const;
  await db.update(opportunities).set({ ...values, ...observed, dedupeKey, contentHash, source: record.source, lastChangeType: change })
    .where(and(eq(opportunities.workspaceId, workspaceId), eq(opportunities.id, existing.id)));
  return { id: existing.id, companyName: company.name, change };
}
