import { createDb } from "@opportunity-os/db";
import { companies, opportunities } from "@opportunity-os/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { parseManualUrlImport, parseOpportunitiesCsv } from "./csv-import";
import { InvalidOpportunityImport, lockOpportunityWorkspace, reconcileOpportunity } from "./opportunity-reconciliation";

export { InvalidOpportunityImport } from "./opportunity-reconciliation";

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

export async function importOpportunities({ workspaceId }: LocalActor, input: z.infer<typeof opportunityImportSchema>) {
  const records = parseImport(input);
  if (!records.length) throw new InvalidOpportunityImport("The CSV contains no opportunity rows.");
  if (records.length > 1000) throw new InvalidOpportunityImport("Import at most 1,000 opportunities per CSV.");

  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, workspaceId);
    const counts = { created: 0, updated: 0, unchanged: 0 };
    for (const record of records) {
      const { change } = await reconcileOpportunity(db, workspaceId, record);
      counts[change]++;
    }
    return counts;
  });
}
