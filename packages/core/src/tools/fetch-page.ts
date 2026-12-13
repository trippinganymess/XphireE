import { Readability } from "@mozilla/readability";
import { load } from "cheerio";
import { JSDOM, VirtualConsole } from "jsdom";
import { guardedPageFetch, MAX_BODY_BYTES, publicSourceUrl } from "../security/ssrf.ts";
import {
  quarantineJobPostingLd, quarantinePageLinks,
  type ExtractedJobPosting, type QuarantinedPageLink
} from "../security/quarantine.ts";
import { extractPdf } from "./parse-doc.ts";
import { cacheSnapshot, readFreshSnapshot, writeSnapshot, type Format, type Snapshot } from "./snapshot-store.ts";

export { writeSnapshot } from "./snapshot-store.ts";

function formatOf(body: Uint8Array, contentType: string): Format {
  const prefix = Buffer.from(body.subarray(0, 512)).toString("latin1").trimStart();
  if (prefix.startsWith("%PDF-") || contentType.startsWith("application/pdf")) return "pdf";
  if (/^(?:text\/html|application\/xhtml\+xml)\b/.test(contentType) || /^<(?:!doctype html|html|head|body|main|article|div)\b/i.test(prefix)) return "html";
  if (contentType.startsWith("text/") || contentType.startsWith("application/json") || (!contentType && !prefix.includes("\0"))) return "text";
  throw new Error("Unsupported source document type.");
}

function htmlText(html: string, url: string) {
  // No script execution, network resource loader, remote console or page-provided base URL is used.
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  try {
    const document = dom.window.document;
    const hasScripts = Boolean(document.querySelector("script"));
    const appRoot = Boolean(document.querySelector("#app, #root, #__next, [data-reactroot]"));
    document.querySelectorAll("script, style, template, noscript, nav, [hidden], [aria-hidden=true]").forEach((node) => node.remove());
    const headline = (document.querySelector("main h1, article h1") ?? document.querySelector("h1"))?.textContent?.replace(/\s+/g, " ").trim();
    // Readability drops the visible heading if it matches the document title and its
    // textContent joins adjacent paragraphs. Retain block boundaries from the selected DOM.
    const fallback = document.body.innerHTML;
    const article = new Readability(document, { maxElemsToParse: 60_000 }).parse();
    const $ = load(article?.content || fallback);
    $("br").replaceWith("\n");
    $("p, div, article, section, li, h1, h2, h3, h4, h5, h6, tr, dt, dd, blockquote, pre").prepend("\n").append("\n");
    $("td, th").append(" ");
    let text = $("body").text().replace(/[^\S\n]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim();
    if (headline && !text.split("\n").includes(headline)) text = [headline, text].filter(Boolean).join("\n");
    const needsRender = hasScripts && (!text || (appRoot && !headline && text.length < 30) ||
      (text.length < 300 && /(?:loading\b|enable javascript|javascript (?:is )?required)/i.test(text)));
    return { text, needsRender };
  } finally {
    dom.window.close();
  }
}

async function extract(body: Uint8Array, format: Format, charset: string, url: string) {
  if (format === "pdf") return { text: await extractPdf(body), needsRender: false, html: undefined };
  const text = new TextDecoder(charset).decode(body);
  return format === "html" ? { ...htmlText(text, url), html: text } : { text: text.trim(), needsRender: false, html: undefined };
}

interface FetchPageOptions {
  snapshotDir: string;
  keywords?: readonly string[];
  maxAgeMs?: number;
  renderPage?: (url: string, allowedDomains: string[]) => Promise<string>;
}

export type FetchedPage = Snapshot & {
  text: string;
  hasPostingMetadata: boolean;
  postings: ExtractedJobPosting[];
  links: QuarantinedPageLink[];
};

function groundedPage(html: string | undefined, url: string, keywords?: readonly string[]) {
  let hasPostingMetadata = false;
  if (!html) return { postings: [], links: [], hasPostingMetadata };
  const postings = quarantineJobPostingLd(html, url, { keywords, onPosting: () => { hasPostingMetadata = true; } });
  return { postings, links: quarantinePageLinks(html, url), hasPostingMetadata };
}

/**
 * The text is untrusted input to the quarantined extractor. Only provenance, bounded draft
 * fields and validated public links may leave that boundary.
 */
export async function fetchPage(input: string, { snapshotDir, maxAgeMs = 3_600_000, renderPage, keywords }: FetchPageOptions): Promise<FetchedPage> {
  const url = publicSourceUrl(input).href;
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) throw new Error("Invalid source freshness interval.");
  const cached = await readFreshSnapshot(snapshotDir, url, maxAgeMs);
  if (cached) {
    const { text, html } = await extract(cached.body, cached.format, cached.charset, cached.snapshot.sourceUrl);
    return { ...cached.snapshot, text, ...groundedPage(html, cached.snapshot.sourceUrl, keywords) };
  }

  const response = await guardedPageFetch(url);
  if (response.status < 200 || response.status >= 300) throw new Error(`Source returned HTTP ${response.status}.`);
  const source = publicSourceUrl(response.url);
  let body = response.body;
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  const format = formatOf(body, contentType);
  let charset = /charset=["']?([\w.:-]{1,40})/.exec(contentType)?.[1] ?? "utf-8";
  const parsed = await extract(body, format, charset, source.href);
  let text = parsed.text;
  let html = parsed.html;
  if (parsed.needsRender) {
    if (!renderPage) throw new Error("This source requires the isolated browser renderer.");
    const rendered = await renderPage(source.href, [source.hostname]);
    if (Buffer.byteLength(rendered) > MAX_BODY_BYTES) throw new Error("Rendered source exceeds the byte limit.");
    body = Buffer.from(rendered);
    charset = "utf-8";
    const extracted = htmlText(rendered, source.href);
    if (extracted.needsRender) throw new Error("The isolated browser returned an unrendered source.");
    text = extracted.text;
    html = rendered;
  }
  if (!text) throw new Error("Source has no extractable text.");
  const snapshot = await writeSnapshot(body, source.href, snapshotDir);
  await cacheSnapshot(snapshotDir, url, snapshot, format, charset);
  return { ...snapshot, text, ...groundedPage(html, source.href, keywords) };
}
