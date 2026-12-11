import { createHash } from "node:crypto";

function canonicalHostname(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

export function parseHttpUrl(input: string): URL {
  if (!/^https?:\/\//i.test(input)) throw new TypeError("Expected an absolute HTTP or HTTPS URL");
  const url = new URL(input);
  if (!/[^.]/.test(canonicalHostname(url))) throw new TypeError("Expected a hostname");
  if (url.username || url.password) throw new TypeError("A URL must be free of embedded credentials");
  return url;
}

function parseWebsite(input: string): URL {
  const value = input.trim();
  if (value.startsWith("//")) return parseHttpUrl(`https:${value}`);
  if (/^[/\\?#]/.test(value)) throw new TypeError("Expected a hostname");
  const hasScheme = /^[a-z][\w+.-]*:/i.test(value);
  const hasPort = /^[^:/?#]+:\d+(?:[/?#]|$)/.test(value);
  return parseHttpUrl(hasScheme && !hasPort ? value : `https://${value}`);
}

export function canonicalizeDomain(input: string): string {
  return canonicalHostname(parseWebsite(input));
}

const sharedJobBoards: readonly { domain: string; referralParameter?: string }[] = [
  { domain: "ashbyhq.com" },
  { domain: "greenhouse.io", referralParameter: "gh_src" },
  { domain: "icims.com" },
  { domain: "indeed.com" },
  { domain: "jobvite.com" },
  { domain: "lever.co", referralParameter: "lever-source" },
  { domain: "linkedin.com" },
  { domain: "myworkdayjobs.com" },
  { domain: "smartrecruiters.com" },
  { domain: "workable.com" }
];

function findSharedJobBoard(domain: string) {
  return sharedJobBoards.find((board) => domain === board.domain || domain.endsWith(`.${board.domain}`));
}

export function isSharedJobBoard(domain: string): boolean {
  return findSharedJobBoard(domain) !== undefined;
}

export function getOpportunityReferralParameter(domain: string): string | undefined {
  return findSharedJobBoard(domain)?.referralParameter;
}

function isTrackingParameter(parameter: string, referralParameter?: string): boolean {
  const [key = ""] = new URLSearchParams(parameter).keys();
  return key.toLowerCase() === referralParameter || /^(?:utm_.*|gclid|fbclid|msclkid)$/i.test(key);
}

export function canonicalizeOpportunityUrl(input: string): string {
  const url = parseWebsite(input);
  const referralParameter = getOpportunityReferralParameter(canonicalHostname(url));
  // Pasted links can contain HTML-escaped query separators. Keep the original bytes and order of posting parameters.
  const query = url.search.slice(1).replace(/&amp;(?=[^&=#]+=)/gi, "&");
  url.search = query.split("&").filter((parameter) => !isTrackingParameter(parameter, referralParameter)).join("&");
  if (!/^#(?:[!/]|[^#]*=)/.test(url.hash)) {
    url.hash = "";
  }
  return url.href;
}

export function stripQueryAndFragment(url: string): string {
  return url.replace(/[?#].*$/s, "");
}

export function normalizeName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function extractCanonicalSocialHandle(input: string): string | undefined {
  try {
    const url = parseWebsite(input);
    const domain = canonicalHostname(url);
    const segments = url.pathname.slice(1).replace(/\/$/, "").split("/");
    const [first, second] = segments.map((segment) => decodeURIComponent(segment).toLowerCase());

    if (segments.length === 1 && first) {
      if (domain === "github.com" && /^[a-z0-9-]+$/.test(first)) {
        return `github.com/${first}`;
      }
      if ((domain === "x.com" || domain === "twitter.com") && /^[a-z0-9_]+$/.test(first)) {
        return `x.com/${first}`;
      }
    }

    const isLinkedIn = domain === "linkedin.com" || domain.endsWith(".linkedin.com");
    if (isLinkedIn && segments.length === 2 && first === "in" && second && /^[\p{L}\p{M}\p{N}_-]+$/u.test(second)) {
      return `linkedin.com/in/${second.normalize("NFC")}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export interface OpportunityDedupeInput {
  canonicalDomain: string;
  externalAtsId?: string | null;
  url?: string | null;
  title?: string | null;
  location?: string | null;
}

export function computeOpportunityDedupeKey(input: OpportunityDedupeInput): string {
  const { canonicalDomain, externalAtsId, url, title, location } = input;
  const identity = externalAtsId || (url && canonicalizeOpportunityUrl(url)) ||
    normalizeName(title ?? "") + normalizeName(location ?? "");
  return sha256(`${canonicalDomain}|${identity}`);
}

export function computeOpportunityContentHash(input: OpportunityDedupeInput & {
  company?: string | null;
  type?: string | null;
  postedAt?: Date | null;
}): string {
  return sha256(JSON.stringify({
    canonical_domain: input.canonicalDomain,
    canonical_url: input.url ?? undefined,
    external_id: input.externalAtsId ?? undefined,
    title: input.title ?? undefined,
    company: input.company ?? undefined,
    type: input.type ?? undefined,
    location: input.location ?? undefined,
    posted_at: input.postedAt ?? undefined
  }));
}

export interface PersonDedupeInput {
  verifiedEmail?: string | null;
  socialHandle?: string | null;
  normalizedName?: string | null;
  canonicalDomain?: string | null;
}

export function computePersonDedupeKey(input: PersonDedupeInput): string {
  const email = input.verifiedEmail?.trim().toLowerCase();
  if (email) {
    return sha256(`email|${email}`);
  }

  const social = input.socialHandle && extractCanonicalSocialHandle(input.socialHandle);
  if (social) {
    return sha256(`social|${social}`);
  }

  const name = normalizeName(input.normalizedName ?? "");
  if (!name || !input.canonicalDomain) {
    throw new TypeError("A person needs a verified email, social handle, or both a name and company domain");
  }
  return sha256(`name|${name}|${canonicalizeDomain(input.canonicalDomain)}`);
}
