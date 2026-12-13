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
import { cn } from "@/lib/utils";

const selectStyle =
  "h-11 w-full rounded-md border border-hairline-strong bg-surface-card px-3 text-body-sm text-ink transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none disabled:opacity-50";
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
type RunStatus = z.infer<typeof runDetails>["status"];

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
  return <p role="alert" className="text-caption text-semantic-error">{error.message}</p>;
}

type TimelineTone = "thinking" | "read" | "grep" | "edit" | "done";

const timelineToneClass: Record<TimelineTone, string> = {
  thinking: "bg-timeline-thinking text-ink",
  read: "bg-timeline-read text-ink",
  grep: "bg-timeline-grep text-ink",
  edit: "bg-timeline-edit text-ink",
  done: "bg-timeline-done text-on-primary"
};

const searchStages: { label: string; tone: TimelineTone }[] = [
  { label: "Grep", tone: "grep" },
  { label: "Read", tone: "read" },
  { label: "Extract", tone: "edit" },
  { label: "Done", tone: "done" }
];

function reachedStage(status: RunStatus, step: string) {
  if (status === "completed") return searchStages.length;
  if (status === "queued") return 0;
  if (/processed|complete/i.test(step)) return 3;
  if (/checking|scan|reading/i.test(step)) return 2;
  return 1;
}

function SearchTimeline({ status, step }: { status: RunStatus; step: string }) {
  const reached = reachedStage(status, step);
  return <ol aria-label="People search progress" className="flex flex-wrap items-center gap-1.5">
    {searchStages.map((stage, index) => {
      const isReached = index < reached;
      const current = index === reached - 1 && status !== "completed" && status !== "failed";
      return <li key={stage.label}>
        <span
          className={cn(
            "inline-flex items-center rounded-full px-2.5 py-1 text-caption-uppercase uppercase",
            isReached
              ? timelineToneClass[stage.tone]
              : "border border-hairline bg-canvas-soft text-muted-soft",
            current && "ring-2 ring-ink/10"
          )}
        >
          {stage.label}
        </span>
      </li>;
    })}
  </ol>;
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
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" aria-hidden />
            Find people
          </CardTitle>
          <p className="mt-1 text-caption text-muted">
            Scans public team, leadership, and about pages for people who can refer or hire. It never signs in to LinkedIn or another private source.
          </p>
        </div>
        <Badge variant="mock">Public sources only</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-end">
          <label className="flex flex-col gap-1.5">
            <span className="text-caption-uppercase text-muted">Web search engine</span>
            <select className={selectStyle} value={engine} disabled={searching}
              onChange={(event) => setEngine(event.target.value as SearchEngine)}
            >
              {searchEngineSchema.options.map((value) =>
                <option key={value} value={value}>{searchEngines[value].name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption-uppercase text-muted">Focus <span className="font-normal normal-case tracking-normal text-muted-soft">(optional)</span></span>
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
            <SearchTimeline status={run.status} step={run.step} />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Badge variant={run.status === "completed" ? "active" : run.status === "failed" ? "degraded" : "mock"}>
                {run.status}
              </Badge>
              <span className="text-body-sm text-ink">{run.step}</span>
              <span className="text-caption text-body">
                <span className="font-mono text-code text-body">{run.sourcesScanned}</span>{" "}
                {run.sourcesScanned === 1 ? "source" : "sources"} checked
              </span>
            </div>
            {run.notices.length > 0 && <ul className="list-inside list-disc rounded-md border border-hairline bg-canvas-soft px-3 py-2 text-caption text-body">
              {[...new Set(run.notices)].map((notice) => <li key={notice}>{notice}</li>)}
            </ul>}
            {run.results.length > 0 ? <ul className="divide-y divide-hairline-soft">
              {run.results.map((person) => {
                const source = externalUrl(person.sourceUrl);
                return <li key={person.personId} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-title-sm text-ink">{person.fullName}</p>
                      <p className="mt-0.5 text-body-sm text-body">
                        {[person.title, person.location].filter(Boolean).join(" · ") || "Role not captured"}
                      </p>
                      <p className="mt-1 font-mono text-code text-muted">
                        {Math.round(person.relevance * 100)}% role relevance · {Math.round(person.confidence * 100)}% extraction confidence
                      </p>
                    </div>
                    <Link className="text-body-sm text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary"
                      href={`/opportunities/${opportunityId}?person=${person.personId}&peopleRun=${run.id}`}>
                      Use in research
                    </Link>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-caption">
                    {source && <a href={source} target="_blank" rel="noreferrer"
                      className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">Public source</a>}
                    {person.socials.map((social) => {
                      const href = externalUrl(social.url);
                      return href ? <a key={social.url} href={href} target="_blank" rel="noreferrer"
                        className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">{social.type}</a> : null;
                    })}
                  </div>
                </li>;
              })}
            </ul> : run.status === "completed" ? (
              <p className="text-body-sm text-body">
                No relevant people were found. Try a different search engine or a focus such as “recruiter” or “engineering leadership”.
              </p>
            ) : null}
          </>
        ) : <p role="status" className="text-body-sm text-body">Loading people search progress…</p>)}
      </CardContent>
    </Card>
  );
}
