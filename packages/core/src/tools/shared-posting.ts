import { createHash } from "node:crypto";
import { z } from "zod";
import { fastExtractionRoute } from "../ai/client";
import { canonicalizeOpportunityUrl } from "../domain/entity-resolution";
import { InvalidExtraction, quarantineOpportunity, quarantineSharedPosting } from "../security/quarantine";
import { guardedPageFetch, MAX_BODY_BYTES } from "../security/ssrf";
import { candidateSchema, candidatesSchema, postingUrlSchema, runTool, type ToolContract } from "./contract";
import type { DiscoveryCandidate, SourceContext } from "./discovery-sources";
import { writeSnapshot } from "./snapshot-store";

const tokenPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/;
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;

export type SharedPostingSource = {
  provider: "greenhouse" | "lever" | "ashby" | "workable";
  token: string;
  postingId: string;
  url: URL;
};

/**
 * Recognize the public posting URL formats of shared ATS providers. Tenant and posting identity
 * come only from the URL itself, never from page text or a guessed employer domain.
 */
export function sharedPostingSource(input: string | URL): SharedPostingSource | undefined {
  let url: URL;
  try {
    url = typeof input === "string" ? new URL(input) : new URL(input.href);
  } catch {
    return;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const [tenant, second, third] = path;
  if (!tenant) return;
  const parsed = (provider: SharedPostingSource["provider"], postingId: string | undefined): SharedPostingSource | undefined => {
    return postingId && idPattern.test(postingId) ? { provider, token: tenant, postingId, url } : undefined;
  };

  switch (host) {
    case "boards.greenhouse.io":
    case "job-boards.greenhouse.io":
    case "boards.eu.greenhouse.io":
    case "job-boards.eu.greenhouse.io": {
      if (path.length === 2 && path[0] === "embed" && path[1] === "job_app") {
        const token = url.searchParams.get("for");
        const postingId = url.searchParams.get("token");
        return token && tokenPattern.test(token) && postingId && idPattern.test(postingId)
          ? { provider: "greenhouse", token, postingId, url } : undefined;
      }
      if (!tokenPattern.test(tenant)) return;
      if (second === "jobs" && path.length === 3) return parsed("greenhouse", third);
      return;
    }
    case "jobs.lever.co":
    case "jobs.eu.lever.co":
      if (!tokenPattern.test(tenant)) return;
      if (path.length === 2 || (path.length === 3 && third === "apply")) return parsed("lever", second);
      return;
    case "jobs.ashbyhq.com":
      if (!tokenPattern.test(tenant)) return;
      if (path.length === 2 || (path.length === 3 && third === "application")) return parsed("ashby", second);
      return;
    case "apply.workable.com":
      if (!tokenPattern.test(tenant)) return;
      if (second === "j" && path.length === 3) return parsed("workable", third);
      return;
  }
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workable\.com$/.test(host)) {
    return path.length === 2 && path[0] === "j" ? parsed("workable", path[1]) : undefined;
  }
}

const sharedPostingTool: ToolContract<string, z.infer<typeof candidatesSchema>, SourceContext> = {
  name: "discover_shared_posting",
  input: postingUrlSchema,
  output: candidatesSchema,
  async run(value, context) {
    const requested = new URL(value);
    if (requested.hash) {
      return { candidates: [], notice: "This posting uses a fragment route. Use its ATS board to verify the individual opening." };
    }
    const before = sharedPostingSource(requested);
    if (!before) {
      return { candidates: [], notice: "This is not a supported shared job board posting URL." };
    }

    const response = await guardedPageFetch(requested.href);
    if (response.status < 200 || response.status >= 300) throw new Error(`Source returned HTTP ${response.status}.`);
    const final = new URL(response.url);
    const after = sharedPostingSource(final);
    if (!after || after.provider !== before.provider || after.token !== before.token || after.postingId !== before.postingId) {
      return { candidates: [], notice: "The posting redirected to a different opening or source." };
    }

    let bytes = response.body;
    const html = new TextDecoder().decode(bytes);
    let extraction = quarantineSharedPosting(html, final.href, after.provider);
    if (!extraction && context.renderPage) {
      const rendered = await context.renderPage(final.href, [final.hostname]);
      if (Buffer.byteLength(rendered) <= MAX_BODY_BYTES) {
        const renderedBytes = Buffer.from(rendered);
        const renderedExtraction = quarantineSharedPosting(rendered, final.href, after.provider);
        if (renderedExtraction) {
          bytes = renderedBytes;
          extraction = renderedExtraction;
        }
      }
    }
    if (!extraction) {
      if (!context.renderPage && /id=["'](?:app|root|__next)["']/i.test(html)) {
        return { candidates: [], notice: "This posting requires the isolated browser renderer." };
      }
      return {
        candidates: [],
        notice: "The posting did not publish a verified employer domain. Configure the employer's board or open the employer's own posting."
      };
    }

    const evidence = await writeSnapshot(bytes, final.href, context.config.DATA_SNAPSHOT_DIR);
    const route = fastExtractionRoute(context);
    let fields;
    try {
      fields = await quarantineOpportunity({
        kind: "posting", title: extraction.title, location: extraction.location, description: extraction.description
      }, route.select, context.keywords);
    } catch (error) {
      if (!(error instanceof InvalidExtraction)) throw error;
      fields = null;
    }
    if (!fields) {
      return {
        candidates: [],
        notice: [route.notice, "The posting did not identify a single validated opening."].filter(Boolean).join(" ")
      };
    }

    const contentHash = createHash("sha256").update(JSON.stringify({
      title: fields.title, location: fields.location, description: extraction.description,
      domain: extraction.domain, postedAt: extraction.postedAt
    })).digest("hex");
    const candidate = candidateSchema.safeParse({
      ...fields,
      company: extraction.company,
      domain: extraction.domain,
      url: canonicalizeOpportunityUrl(final.href),
      externalId: extraction.externalId ?? after.postingId,
      postedAt: extraction.postedAt,
      source: after.provider,
      evidence,
      contentHash
    });
    if (!candidate.success) {
      return { candidates: [], notice: "The posting metadata did not pass candidate validation." };
    }
    return { candidates: [candidate.data], notice: route.notice };
  }
};

export function discoverSharedPosting(url: string, context: SourceContext): Promise<{
  candidates: DiscoveryCandidate[];
  notice?: string;
}> {
  return runTool(sharedPostingTool, url, context);
}
