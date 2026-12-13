import { isIP } from "node:net";
import { z } from "zod";
import { canonicalizeDomain, canonicalizeOpportunityUrl, isSharedJobBoard, parseHttpUrl } from "../domain/entity-resolution";
import { guardedFetch, publicSourceUrl, type FetchResult } from "../security/ssrf";

export interface ToolContract<Input, Output, Context> {
  name: string;
  input: z.ZodType<Input>;
  output: z.ZodType<Output>;
  run(input: Input, context: Context): Promise<Output>;
}

type RunContext = { workspaceId: string; runId: string; maxAgeMs?: number };
// A source run owns its in-memory results, including their authorization and extraction settings.
// Durable page freshness and immutable, content-addressed blobs are handled by the snapshot store.
const runCaches = new WeakMap<RunContext, Map<string, { at: number; data: unknown }>>();

export async function runTool<I, O, C extends RunContext>(tool: ToolContract<I, O, C>, input: I, context: C): Promise<O> {
  const request = tool.input.safeParse(input);
  if (!request.success) throw new Error(`Invalid input for ${tool.name}.`);
  const maxAge = context.maxAgeMs ?? 60_000;
  if (!Number.isFinite(maxAge) || maxAge < 0) throw new Error("Invalid source freshness interval.");
  const key = JSON.stringify([context.workspaceId, context.runId, tool.name, request.data]);
  const cache = runCaches.get(context) ?? new Map<string, { at: number; data: unknown }>();
  const cached = cache.get(key);
  if (cached) {
    const age = Date.now() - cached.at;
    if (age >= 0 && age < maxAge) return tool.output.parse(cached.data);
  }
  const result = tool.output.safeParse(await tool.run(request.data, context));
  if (!result.success) throw new Error(`Invalid result from ${tool.name}.`);
  if (maxAge > 0) {
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), data: structuredClone(result.data) });
    runCaches.set(context, cache);
  }
  return result.data;
}

const checkedUrl = z.string().trim().max(4096).transform((value, ctx) => {
  try {
    const original = parseHttpUrl(value);
    const network = publicSourceUrl(original.href);
    // Validate credentials before discarding tracking or anchors. HTML-encoded separators
    // and fragment queries can both become active parameters in a displayed application link.
    if (/&amp;/i.test(network.search)) publicSourceUrl(canonicalizeOpportunityUrl(network.href));
    for (const part of original.hash.slice(1).split("?")) {
      if (!part.includes("=")) continue;
      const parameters = new URL("/", network.origin);
      parameters.search = part.replace(/&amp;/gi, "&");
      publicSourceUrl(parameters.href);
    }
    network.hash = original.hash;
    return network;
  } catch {
    ctx.addIssue({ code: "custom", message: "Expected an absolute HTTP(S) URL without credentials." });
    return z.NEVER;
  }
});

export const postingUrlSchema = checkedUrl.transform((url) => canonicalizeOpportunityUrl(url.href));
export function publicPostingUrl(value: string): string | undefined {
  return postingUrlSchema.safeParse(value).data;
}

const networkUrlSchema = checkedUrl.transform((url) => {
  url.hash = "";
  return url.href;
});

const employerDomain = z.string().trim().min(1).max(253).transform((value, ctx) => {
  try {
    const host = publicSourceUrl(`https://${canonicalizeDomain(value)}`).hostname;
    const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
    if (!isIP(host) && host.split(".").every((part) => dnsLabel.test(part)) && !isSharedJobBoard(host)) return host;
  } catch { /* Invalid domain. */ }
  ctx.addIssue({ code: "custom", message: "Expected an employer domain." });
  return z.NEVER;
});

export const boardSchema = z.strictObject({
  provider: z.enum(["greenhouse", "lever", "ashby", "workable"]),
  token: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/),
  domain: employerDomain,
  company: z.string().trim().min(1).max(300).optional()
});

export const provenanceSchema = z.strictObject({
  sourceUrl: networkUrlSchema,
  retrievedAt: z.iso.datetime({ offset: true }),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  snapshotPath: z.string().min(1)
});

export const candidateSchema = z.strictObject({
  title: z.string().min(1).max(240),
  company: z.string().min(1).max(300).optional(),
  domain: employerDomain,
  url: postingUrlSchema,
  externalId: z.string().min(1).max(200).optional(),
  location: z.string().min(1).max(200).optional(),
  postedAt: z.iso.datetime({ offset: true }).optional(),
  updatedAt: z.iso.datetime({ offset: true }).optional(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  source: z.string().min(1),
  summary: z.string().min(1).max(750),
  evidence: provenanceSchema
});
export const candidatesSchema = z.strictObject({
  candidates: z.array(candidateSchema),
  notice: z.string().optional()
});

/** SDKs use the same socket-pinned, robots-aware transport as the public source tools. */
export function providerFetch(origin: string, snapshot?: (result: FetchResult) => Promise<void>): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== origin || request.method !== "POST") {
      throw new Error("Unexpected provider API endpoint.");
    }
    request.signal.throwIfAborted();
    // The transport supplies its own user agent, framing, and compression headers.
    const allowed = /^(?:accept|content-type|authorization|x-api-key|x-goog-api-key|anthropic-version|anthropic-beta|openai-organization|openai-project)$/;
    const headers = Object.fromEntries([...request.headers].filter(([key]) => allowed.test(key)));
    const result = await guardedFetch(request.url, { method: "POST", headers, body: await request.text() });
    if (new URL(result.url).origin !== origin) throw new Error("Unexpected provider API redirect.");
    if (snapshot && result.status >= 200 && result.status < 300) await snapshot(result);
    return new Response(result.body.length ? Buffer.from(result.body) : null, {
      status: result.status, headers: result.headers
    });
  };
}

export function parseSourceJson(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Error("The source returned invalid JSON."); }
}
