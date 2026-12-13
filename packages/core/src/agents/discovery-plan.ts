import { z } from "zod";
import { searchEngineSchema } from "../providers/search-engines";
import { boardSchema, publicPostingUrl } from "../tools/contract";
import type { DiscoveryCandidate } from "../tools/discovery-sources";
import { hackerNewsItemId } from "../tools/hacker-news";

export { boardSchema, publicPostingUrl };

const urlInGoal = /https?:\/\/[^\s<>'"]+/gi;
const stripPunctuation = (url: string) => url.replace(/[.,;:!?)\]]+$/, "");

export const discoveryRequestSchema = z.strictObject({
  query: z.string().trim().max(1500).refine((query) =>
    (query.match(urlInGoal) ?? []).every((url) => publicPostingUrl(stripPunctuation(url))),
  "Use public HTTP(S) source URLs without credentials."),
  targetProfileId: z.uuid().optional(),
  searchEngine: searchEngineSchema.optional(),
  board: boardSchema.optional(),
  source: z.literal("hacker_news").optional()
}).refine(({ query, source }) => query.length > 0 || source === "hacker_news", {
  path: ["query"], message: "Enter a search query or source URL."
});
export type DiscoveryRequest = z.infer<typeof discoveryRequestSchema>;

export const profileCriteria = z.object({
  roleTitles: z.array(z.string()),
  alternateTitles: z.array(z.string()),
  seniority: z.array(z.string()),
  industries: z.array(z.string()),
  companyStages: z.array(z.string()),
  locations: z.array(z.string()),
  remotePolicy: z.string().nullable(),
  mustHaveKeywords: z.array(z.string()),
  exclusionKeywords: z.array(z.string()),
  postedWithinDays: z.number().int().nonnegative().nullable()
});
type ProfileCriteria = z.infer<typeof profileCriteria>;

export const criteriaSchema = z.object({
  goal: z.string(),
  profile: profileCriteria.nullable(),
  boards: z.array(boardSchema),
  searchWeb: z.boolean(),
  searchEngine: searchEngineSchema.optional()
});
export type DiscoveryCriteria = z.infer<typeof criteriaSchema>;
export const sourcesSchema = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("board"), board: boardSchema }),
  z.object({ kind: z.literal("page"), url: z.string() }),
  z.object({ kind: z.literal("hacker_news"), id: z.int().positive().optional() })
]));
export type DiscoverySource = z.infer<typeof sourcesSchema>[number];

export function createDiscoveryPlan(request: DiscoveryRequest, profile: ProfileCriteria | null, known: NonNullable<DiscoveryRequest["board"]>[]) {
  const urls = [...new Set((request.query.match(urlInGoal) ?? []).map((url) => publicPostingUrl(stripPunctuation(url))))];
  const goal = request.query.replace(urlInGoal, " ").trim();
  const boards = request.board ? [request.board, ...known.filter((board) =>
    board?.provider !== request.board?.provider || board?.token !== request.board?.token)] : known;
  const hackerNews = request.source === "hacker_news";
  const criteria = criteriaSchema.parse({
    goal, profile, boards, searchWeb: !hackerNews && !request.board && urls.length === 0,
    searchEngine: request.searchEngine
  });
  const toScan = request.board ? [request.board] : urls.length || hackerNews ? [] : criteria.boards;
  const linkedSources = urls.filter((url): url is string => !!url).map(discoverySourceForUrl);
  const sources = sourcesSchema.parse([
    ...toScan.map((board) => ({ kind: "board", board })),
    ...linkedSources,
    ...(hackerNews && !linkedSources.some((source) => source.kind === "hacker_news") ? [{ kind: "hacker_news" }] : [])
  ]);
  return { criteria, sources };
}

export function discoverySourceForUrl(url: string): DiscoverySource {
  const id = hackerNewsItemId(url);
  return id === undefined ? { kind: "page", url } : { kind: "hacker_news", id };
}

export function buildSearchQuery({ goal, profile }: DiscoveryCriteria): string {
  if (!profile) return goal;
  const alternatives = (items: string[]) => items.map((item) => '"' + item + '"').join(" OR ");
  return [
    goal, alternatives([...profile.roleTitles, ...profile.alternateTitles]), alternatives(profile.locations),
    profile.remotePolicy, alternatives(profile.seniority), ...profile.mustHaveKeywords,
    alternatives(profile.industries), alternatives(profile.companyStages), ...profile.exclusionKeywords.map((word) => '-"' + word + '"')
  ].filter(Boolean).join(" ");
}

// Preserve the topic before filtering out generic words like "open" and "source".
const openSource = /\bopen[\s-]*source\b/i;
const openSourceSpellings = ["open source", "open-source", "opensource"];

export function postingSearchQuery(query: string) {
  if (/\bapply (?:now|for this job)\b/i.test(query)) return query;
  const focused = query.replace(/"[^"]*"|\bopen[\s-]*source\b/gi, (term) =>
    term.startsWith('"') ? term : '"open source"');
  return focused + ' "apply for this job"';
}

const goalFillers = new Set(("a an all any are as at be board boards browse by career careers check companies company current currently " +
  "discover find for from fulltime get hiring i in is job jobs listings list looking me my new now of on open opening openings " +
  "opportunities opportunity please position positions public recent roles role scan search seeking show source sources " +
  "that the these this to us vacancies vacancy want where which with work working would like").split(" "));
const termAliases: Record<string, string> = {
  engineers: "engineer", engineering: "engineer", developers: "developer", designers: "designer", design: "designer",
  managers: "manager", researchers: "researcher", remoteonly: "remote", sr: "senior", jr: "junior"
};
export function discoveryKeywords({ goal, profile }: DiscoveryCriteria) {
  const terms = goal.match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) ?? [];
  return [...new Set([...(profile?.exclusionKeywords ?? []), ...(profile?.mustHaveKeywords ?? []),
    ...(openSource.test(goal) ? openSourceSpellings : []),
    ...terms.filter((term) => !goalFillers.has(term.toLowerCase()) && !/^(?:or|and)$/i.test(term)),
    ...(profile?.roleTitles ?? []), ...(profile?.alternateTitles ?? []), ...(profile?.seniority ?? []),
    ...(profile?.locations ?? []), ...(profile?.industries ?? []), ...(profile?.companyStages ?? []),
    ...(profile?.remotePolicy ? [profile.remotePolicy] : [])])];
}
function words(text: string) {
  const value = text.normalize("NFKC").toLowerCase().replace(/\bopen[\s-]+source\b/g, "opensource")
    .replace(/\b(front|back)[- ]end\b/g, "$1end")
    .replace(/\bfull[- ]stack\b/g, "fullstack").replace(/\bon[- ]site\b/g, "onsite");
  return (value.match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) ?? []).map((word) => termAliases[word] ?? word);
}
function includesTerms(haystack: Set<string>, text: string) {
  const terms = words(text);
  return terms.length > 0 && terms.every((term) => haystack.has(term));
}
function matchesAny(haystack: Set<string>, options: string[]) {
  return !options.length || options.some((option) => includesTerms(haystack, option));
}

export function matchesDiscoveryGoal(candidate: DiscoveryCandidate, { goal, profile, searchWeb }: DiscoveryCriteria, asOf: Date) {
  // A general application invites résumés without advertising a specific vacancy.
  if (searchWeb && /^(?:(?:general|open|spontaneous|unsolicited) applications?|talent (?:pool|community|network))$/i.test(candidate.title.trim())) return false;
  const title = new Set(words(candidate.title));
  const text = new Set(words([candidate.title, candidate.location, candidate.company, candidate.domain,
    candidate.summary, candidate.source].filter(Boolean).join(" ")));
  const clauses = goal.split(/\bor\b/i).map((clause) => words(clause).filter((word) => !goalFillers.has(word) && word !== "and"));
  if (!clauses.some((terms) => terms.every((term) => text.has(term)))) return false;
  if (!profile) return true;

  const { remotePolicy, postedWithinDays } = profile;
  const remote = remotePolicy && words(remotePolicy).find((term) => ["remote", "hybrid", "onsite"].includes(term));
  const location = new Set(words(candidate.location ?? ""));
  return matchesAny(title, [...profile.roleTitles, ...profile.alternateTitles]) &&
    matchesAny(text, profile.seniority) && matchesAny(location, profile.locations) &&
    (!remote || text.has(remote)) && profile.mustHaveKeywords.every((word) => includesTerms(text, word)) &&
    !profile.exclusionKeywords.some((word) => includesTerms(text, word)) &&
    (postedWithinDays === null || (candidate.postedAt !== undefined &&
      Date.parse(candidate.postedAt) >= asOf.getTime() - postedWithinDays * 86_400_000));
}
