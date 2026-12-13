import type { discoveryRequestSchema } from "@opportunity-os/core";
import { z } from "zod";

type DiscoveryRequest = z.input<typeof discoveryRequestSchema>;
export type BoardProvider = NonNullable<DiscoveryRequest["board"]>["provider"];
export const boardProviders = ["greenhouse", "lever", "ashby", "workable"] as const satisfies readonly BoardProvider[];
export type DiscoveryEffort = NonNullable<DiscoveryRequest["effort"]>;

export const discoveryEffortOptions = [
  { value: "low", label: "Low", budget: "5 URLs · 1 query" },
  { value: "mid", label: "Mid", budget: "10 URLs · 1 query" },
  { value: "high", label: "High", budget: "25 URLs · 3 queries" },
  { value: "xhigh", label: "XHigh", budget: "50 URLs · 5 queries" },
  { value: "persistent", label: "Persistent", budget: "10 per round until goal" },
] as const satisfies readonly { value: DiscoveryEffort; label: string; budget: string }[];

interface DiscoverySubmission {
  body: string;
  idempotencyKey: string;
}

export function prepareSubmission(input: DiscoveryRequest, retry?: DiscoverySubmission): DiscoverySubmission {
  const body = JSON.stringify(input);
  return retry?.body === body ? retry : { body, idempotencyKey: crypto.randomUUID() };
}

const runIdentity = z.object({ id: z.string().min(1) });
const runDetails = runIdentity.extend({
  status: z.enum(["queued", "running", "completed", "failed"]),
  step: z.string(),
  sourcesScanned: z.number().int().nonnegative(),
  notices: z.array(z.string()),
  effort: z.enum(["low", "mid", "high", "xhigh", "persistent"]).default("mid"),
  goal: z.number().int().positive().nullable().default(null),
  round: z.number().int().positive().default(1),
  stopped: z.boolean().default(false),
  results: z.array(z.object({
    id: z.string(),
    title: z.string(),
    companyName: z.string(),
    canonicalUrl: z.string().nullable(),
    source: z.string(),
  })),
});
export type DiscoveryRun = z.infer<typeof runDetails>;

export class DiscoveryRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function requestRun<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = z.object({ error: z.string().trim().min(1) }).safeParse(body);
    throw new DiscoveryRequestError(
      error.success ? error.data.error : `Discovery request failed (${response.status}).`,
      response.status,
    );
  }
  const result = z.object({ run: schema }).safeParse(body);
  if (!result.success) throw new Error("The server returned an unreadable discovery run.");
  return result.data.run;
}

export function startDiscovery({ body, idempotencyKey }: DiscoverySubmission) {
  return requestRun("/api/discover", runIdentity, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body,
  });
}

export async function getDiscoveryRun(id: string, signal: AbortSignal) {
  const run = await requestRun(`/api/discover/${encodeURIComponent(id)}`, runDetails, { signal });
  if (run.id !== id) throw new Error("The server returned a different discovery run.");
  return run;
}

export async function stopDiscovery(id: string) {
  const run = await requestRun(`/api/discover/${encodeURIComponent(id)}`, runDetails, { method: "DELETE" });
  if (run.id !== id) throw new Error("The server returned a different discovery run.");
  return run;
}
