import { z } from "zod";
import { canonicalizeDomain, isSharedJobBoard } from "../domain/entity-resolution";
import { searchEngineSchema } from "../providers/search-engines";

const departmentTerms: Record<string, readonly string[]> = {
  engineering: ["engineer", "engineering", "developer", "software", "backend", "frontend", "fullstack", "platform",
    "infrastructure", "devops", "sre", "security", "architect", "technical"],
  design: ["design", "designer", "ux", "ui", "creative"],
  product: ["product", "pm", "roadmap"],
  data: ["data", "analytics", "machine", "learning", "scientist", "research"],
  sales: ["sales", "account", "revenue", "business", "development"],
  marketing: ["marketing", "growth", "brand", "content", "communications"],
  operations: ["operations", "ops", "program", "project", "customer", "support"],
  finance: ["finance", "financial", "accounting", "legal", "compliance"],
  people: ["people", "talent", "recruit", "hiring", "human", "resources"],
};

export const peopleSearchRequestSchema = z.strictObject({
  searchEngine: searchEngineSchema.optional(),
  focus: z.string().trim().max(200).optional()
});
export type PeopleSearchRequest = z.infer<typeof peopleSearchRequestSchema>;

export const peopleSearchCriteriaSchema = z.strictObject({
  searchEngine: searchEngineSchema,
  focus: z.string().max(200).optional(),
  opportunityTitle: z.string().min(1).max(500),
  companyName: z.string().min(1).max(300),
  companyDomain: z.string().min(1).max(253)
});
export type PeopleSearchCriteria = z.infer<typeof peopleSearchCriteriaSchema>;

export const peopleSearchSourceSchema = z.strictObject({
  url: z.string().url().max(8192)
});
export const peopleSearchSourcesSchema = z.array(peopleSearchSourceSchema).max(12);
export type PeopleSearchSource = z.infer<typeof peopleSearchSourceSchema>;

export function peopleDepartment(opportunityTitle: string, focus?: string) {
  const words = new Set(([opportunityTitle, focus ?? ""].join(" ").toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? []));
  const matches = Object.entries(departmentTerms)
    .filter(([, terms]) => terms.some((term) => words.has(term)))
    .map(([department]) => department);
  return matches[0] ?? "engineering";
}

function cleanRole(opportunityTitle: string) {
  const role = opportunityTitle
    .replace(/\b(?:senior|staff|principal|lead|junior|jr|sr|entry[- ]level|mid[- ]level)\b/gi, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return role || opportunityTitle;
}

export function peopleSearchQueries(criteria: PeopleSearchCriteria) {
  const department = peopleDepartment(criteria.opportunityTitle, criteria.focus);
  const role = cleanRole(criteria.opportunityTitle);
  const company = criteria.companyName.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();
  return [
    `site:${criteria.companyDomain} (team OR people OR leadership OR about)`,
    `"${company}" (${role} OR "${department}" OR recruiter OR talent)`,
    `site:${criteria.companyDomain} (${department} OR recruiter OR "hiring manager" OR founder)`
  ];
}

export function directPeopleSourceUrls(domain: string) {
  let canonical: string;
  try {
    canonical = canonicalizeDomain(domain);
  } catch {
    return [];
  }
  if (isSharedJobBoard(canonical)) return [];
  return ["/team", "/about", "/people", "/leadership", "/company", "/"]
    .map((path) => `https://${canonical}${path}`);
}

function pagePriority(url: string) {
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (/\/team(?:\/|$)/.test(path)) return 0;
    if (/\/about(?:\/|$)/.test(path)) return 1;
    if (/\/people(?:\/|$)/.test(path)) return 2;
    if (/\/leadership(?:\/|$)/.test(path)) return 3;
    if (/\/company|\/culture/.test(path)) return 4;
    if (path === "/") return 6;
    return 5;
  } catch {
    return 7;
  }
}

export function plannedPeopleSources(criteria: PeopleSearchCriteria, discovered: readonly string[]) {
  const domain = canonicalizeDomain(criteria.companyDomain);
  const urls = new Set(directPeopleSourceUrls(domain));
  for (const value of discovered) {
    try {
      const url = new URL(value);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue;
      const host = canonicalizeDomain(url.href);
      if (host !== domain && !host.endsWith(`.${domain}`)) continue;
      if (isSharedJobBoard(host)) continue;
      url.hash = "";
      urls.add(url.href);
    } catch {
      // Search adapters validate URLs; this also protects a future adapter.
    }
  }
  return peopleSearchSourcesSchema.parse([...urls]
    .sort((left, right) => pagePriority(left) - pagePriority(right) || left.localeCompare(right))
    .slice(0, 10)
    .map((url) => ({ url })));
}
