"use client";

import { searchEngineSchema, searchEngines, type SearchEngine } from "@opportunity-os/core/search-engines";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { Search, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const selectStyle =
  "h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:outline-teal-700 disabled:opacity-50";
const runIdentity = z.object({ id: z.string().min(1) });
const runDetails = runIdentity.extend({
  status: z.enum(["queued", "running", "completed", "failed"]),
  step: z.string(),
  sourcesScanned: z.number().int().nonnegative(),
  notices: z.array(z.string()),
  results: z.array(z.object({
    personId: z.string(),
    fullName: z.string(),
    title: z.string().nullable(),
    location: z.string().nullable(),
    sourceUrl: z.string(),
    confidence: z.number(),
    relevance: z.number(),
    socials: z.array(z.object({
      type: z.enum(["linkedin", "github", "x"]),
      url: z.string()
    }))
  }))
});
class PeopleSearchRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requestRun<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init });
  const body = await readJson(response);
  if (!response.ok) {
    const error = z.object({ error: z.string().trim().min(1) }).safeParse(body);
    throw new PeopleSearchRequestError(
      error.success ? error.data.error : `People search failed (${response.status}).`,
      response.status
    );
  }
  const parsed = z.object({ run: schema }).safeParse(body);
  if (!parsed.success) throw new Error("The server returned an unreadable people search.");
  return parsed.data.run;
}

function externalUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function RunError({ error }: { error: Error }) {
  return <p role="alert" className="text-xs text-rose-800">{error.message}</p>;
}

export function PeopleSearchPanel({
  opportunityId,
  initialRunId
}: {
  opportunityId: string;
  initialRunId?: string;
}) {
  const router = useRouter();
  const [engine, setEngine] = useState<SearchEngine>("exa");
  const [focus, setFocus] = useState("");
  const [runId, setRunId] = useState(initialRunId ?? null);
  const [lastSubmission, setLastSubmission] = useState<{ body: string; idempotencyKey: string } | null>(null);
  const start = useMutation({
    mutationFn: async ({ body, idempotencyKey }: { body: string; idempotencyKey: string }) => {
      const response = await fetch(`/api/opportunities/${opportunityId}/people-search`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body
      });
      const payload = await readJson(response);
      if (!response.ok) {
        const error = z.object({ error: z.string().trim().min(1) }).safeParse(payload);
        throw new PeopleSearchRequestError(
          error.success ? error.data.error : `People search failed (${response.status}).`,
          response.status
        );
      }
      const parsed = z.object({ run: runIdentity }).safeParse(payload);
      if (!parsed.success) throw new Error("The server returned an unreadable people search.");
      return parsed.data.run;
    }
  });
  const progress = useQuery({
    queryKey: ["people-search", runId],
    queryFn: runId
      ? ({ signal }) => requestRun(`/api/people-search/${encodeURIComponent(runId)}`, runDetails, { signal })
      : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      state.status !== "error" && (state.data?.status === "queued" || state.data?.status === "running")
        ? 1_000 : false
  });
  const run = progress.data;
  const completedId = run?.status === "completed" ? run.id : null;
  useEffect(() => {
    if (completedId) router.refresh();
  }, [completedId, router]);

  const searching = Boolean(runId) && !progress.isError &&
    (progress.isPending || run?.status === "queued" || run?.status === "running");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (start.isPending || searching) return;
    const body = JSON.stringify({ searchEngine: engine, focus: focus.trim() || undefined });
    const idempotencyKey = start.isError && lastSubmission?.body === body
      ? lastSubmission.idempotencyKey : crypto.randomUUID();
    setLastSubmission({ body, idempotencyKey });
    start.mutate({ body, idempotencyKey }, {
      onSuccess: ({ id }) => {
        setRunId(id);
        const url = new URL(window.location.href);
        url.searchParams.set("peopleRun", id);
        url.searchParams.delete("person");
        window.history.replaceState(null, "", url);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-4 w-4 text-teal-700" aria-hidden />
          Find people
        </CardTitle>
        <p className="text-xs text-slate-600">
          Scans public team, leadership, and about pages for people who can refer or hire. It never signs in to LinkedIn or another private source.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={handleSubmit} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
            Web search engine
            <select className={selectStyle} value={engine} disabled={searching}
              onChange={(event) => setEngine(event.target.value as SearchEngine)}
            >
              {searchEngineSchema.options.map((value) =>
                <option key={value} value={value}>{searchEngines[value].name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
            Focus <span className="font-normal text-slate-500">(optional)</span>
            <Input value={focus} maxLength={200} placeholder="engineering leadership, recruiter"
              onChange={(event) => setFocus(event.target.value)} />
          </label>
          <Button type="submit" disabled={searching || start.isPending}>
            <Search className="h-4 w-4" aria-hidden />
            {start.isPending ? "Starting…" : searching ? "Finding…" : "Find people"}
          </Button>
        </form>
        {start.isError && <RunError error={start.error} />}
        {runId && (progress.isError ? (
          <div className="flex flex-wrap items-center gap-2">
            <RunError error={progress.error} />
            <Button type="button" size="sm" variant="outline" onClick={() => void progress.refetch()}
              disabled={progress.isFetching}>Retry progress</Button>
          </div>
        ) : run ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <Badge variant={run.status === "completed" ? "active" : run.status === "failed" ? "degraded" : "mock"}>
                {run.status}
              </Badge>
              <span>{run.step}</span>
              <span className="text-xs text-slate-600">
                {run.sourcesScanned} {run.sourcesScanned === 1 ? "source" : "sources"} checked
              </span>
            </div>
            {run.notices.length > 0 && <ul className="list-inside list-disc rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {[...new Set(run.notices)].map((notice) => <li key={notice}>{notice}</li>)}
            </ul>}
            {run.results.length > 0 ? <ul className="divide-y divide-slate-100">
              {run.results.map((person) => {
                const source = externalUrl(person.sourceUrl);
                return <li key={person.personId} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-slate-900">{person.fullName}</p>
                      <p className="text-xs text-slate-600">
                        {[person.title, person.location].filter(Boolean).join(" · ") || "Role not captured"}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {Math.round(person.relevance * 100)}% role relevance · {Math.round(person.confidence * 100)}% extraction confidence
                      </p>
                    </div>
                    <Link className="text-sm text-teal-700 underline"
                      href={`/opportunities/${opportunityId}?person=${person.personId}&peopleRun=${run.id}`}>
                      Use in research
                    </Link>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-600">
                    {source && <a href={source} target="_blank" rel="noreferrer" className="text-teal-700 underline">Public source</a>}
                    {person.socials.map((social) => {
                      const href = externalUrl(social.url);
                      return href ? <a key={social.url} href={href} target="_blank" rel="noreferrer"
                        className="text-teal-700 underline">{social.type}</a> : null;
                    })}
                  </div>
                </li>;
              })}
            </ul> : run.status === "completed" ? (
              <p className="text-sm text-slate-600">
                No relevant people were found. Try a different search engine or a focus such as “recruiter” or “engineering leadership”.
              </p>
            ) : null}
          </>
        ) : <p role="status" className="text-sm text-slate-600">Loading people search progress…</p>)}
      </CardContent>
    </Card>
  );
}
