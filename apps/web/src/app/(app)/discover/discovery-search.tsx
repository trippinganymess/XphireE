"use client";

import { searchEngines, searchEngineSchema, type SearchEngine } from "@opportunity-os/core/search-engines";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fetchProviderHealth, fetchTargetProfiles } from "../settings/api";
import {
  boardProviders, DiscoveryRequestError, discoveryEffortOptions, getDiscoveryRun, prepareSubmission,
  startDiscovery, stopDiscovery, type BoardProvider, type DiscoveryEffort,
} from "./discovery-api";
import { DiscoveryProgress, DiscoveryResults } from "./discovery-results";
import { formatSource } from "./opportunity-table";

const selectStyle = "h-10 w-full rounded-md border border-hairline-strong bg-surface-card px-3 text-body-sm text-ink transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none disabled:opacity-50";
const labelStyle = "text-caption font-medium text-body";
const hintStyle = "text-caption leading-relaxed text-muted";

const budgetDetails: Record<DiscoveryEffort, string> = {
  low: "Web budget: up to 5 URLs from 1 search query.",
  mid: "Web budget: up to 10 URLs from 1 search query.",
  high: "Web budget: up to 25 URLs from up to 3 search queries.",
  xhigh: "Web budget: up to 50 URLs from up to 5 search queries.",
  persistent: "Each round scans up to 10 URLs with 1 query. Rounds may wait between scans and use ongoing API credits.",
};

function RequestError({ error }: { error: Error }) {
  return (
    <p role="alert" className="text-body-sm text-semantic-error">
      {error.message}{" "}
      {error instanceof DiscoveryRequestError && error.status === 401 && (
        <Link href="/login" className="font-medium underline">Sign in</Link>
      )}
    </p>
  );
}

export function DiscoverySearch({ onCompleted }: { onCompleted: () => void }) {
  const runId = useSearchParams().get("run");
  const [query, setQuery] = useState("");
  const [searchEngine, setSearchEngine] = useState<SearchEngine>("duckduckgo");
  const [effort, setEffort] = useState<DiscoveryEffort>("mid");
  const [goal, setGoal] = useState("20");
  const [provider, setProvider] = useState<BoardProvider | "">("");
  const [hackerNews, setHackerNews] = useState(false);
  const queryClient = useQueryClient();
  const health = useQuery({ queryKey: ["providers", "health"], queryFn: fetchProviderHealth, retry: false });
  const selected = health.data?.providers.find((item) => item.key === searchEngine);
  const profiles = useQuery({
    queryKey: ["discover", "target-profiles"],
    queryFn: fetchTargetProfiles,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const start = useMutation({ mutationFn: startDiscovery });
  const stop = useMutation({
    mutationFn: stopDiscovery,
    onSuccess: async (updated) => {
      await queryClient.cancelQueries({ queryKey: ["discovery-run", updated.id] });
      queryClient.setQueryData(["discovery-run", updated.id], updated);
    },
  });
  const progress = useQuery({
    queryKey: ["discovery-run", runId],
    queryFn: runId ? ({ signal }) => getDiscoveryRun(runId, signal) : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      state.status !== "error" && (state.data?.status === "queued" || state.data?.status === "running")
        ? (state.data.status === "queued" && state.data.round > 1 ? 15_000 : 1000) : false,
  });
  const run = progress.data;
  const completedId = run?.status === "completed" ? run.id : null;
  useEffect(() => {
    if (completedId) onCompleted();
  }, [completedId, onCompleted]);

  const searching = Boolean(runId) && !progress.isError &&
    (progress.isPending || run?.status === "queued" || run?.status === "running");
  const usesWebSearch = !hackerNews && !provider && !/https?:\/\/[^\s<>'"]+/i.test(query);
  const goalNumber = Number(goal);
  const goalValid = Number.isInteger(goalNumber) && goalNumber >= 1 && goalNumber <= 1000;
  const canSearch = (Boolean(query.trim()) || hackerNews) &&
    (!usesWebSearch || effort !== "persistent" || goalValid);
  const busy = start.isPending || searching;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (start.isPending || searching || !canSearch) return;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const submission = prepareSubmission({
      query: query.trim(),
      ...(usesWebSearch ? {
        searchEngine,
        ...(effort === "mid" ? {} : { effort }),
        ...(effort === "persistent" ? { goal: goalNumber } : {}),
      } : {}),
      ...(field("targetProfileId") ? { targetProfileId: field("targetProfileId") } : {}),
      ...(provider && !hackerNews
        ? { board: { provider, token: field("token"), domain: field("domain") } }
        : {}),
      ...(hackerNews ? { source: "hacker_news" as const } : {}),
    }, start.isError ? start.variables : undefined);
    stop.reset();
    start.mutate(submission, {
      onSuccess: ({ id }) => {
        const url = new URL(window.location.href);
        url.searchParams.set("run", id);
        window.history.replaceState(null, "", url);
      },
    });
  }

  return (
    <>
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Find opportunities</CardTitle>
            <p className="mt-0.5 text-caption text-muted">
              Search public boards or the open web. Every result stays linked to its source.
            </p>
          </div>
          <span className="rounded-full border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-code text-muted">
            SSRF-guarded
          </span>
        </CardHeader>
        <CardContent>
          <form role="search" aria-label="Find opportunities" onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="discovery-query" className={labelStyle}>Search opportunities</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="discovery-query"
                  type="search"
                  name="query"
                  required={!hackerNews}
                  className="h-11 min-w-0 flex-1"
                  placeholder={hackerNews ? "Filter by role or keyword, or paste a hiring thread URL" :
                    "Remote product design roles at climate tech companies"}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <Button
                  type="submit"
                  className="h-11 px-6"
                  disabled={!canSearch || start.isPending || searching}
                >
                  <Search className="h-4 w-4" aria-hidden />
                  {start.isPending ? "Starting…" : searching ? "Searching…" : "Search"}
                </Button>
              </div>
            </div>

            {usesWebSearch && (
              <fieldset className="space-y-3 rounded-md border border-hairline bg-canvas-soft p-4">
                <legend className="px-1 text-caption-uppercase uppercase text-muted">Search effort</legend>
                <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-5">
                  {discoveryEffortOptions.map((option) => {
                    const active = effort === option.value;
                    return (
                      <label
                        key={option.value}
                        className={`relative flex cursor-pointer flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary rounded-md border px-3 py-2 transition-colors ${
                          active
                            ? "border-primary bg-surface-card ring-1 ring-primary"
                            : "border-hairline bg-surface-card hover:border-hairline-strong"
                        } ${busy ? "cursor-not-allowed opacity-60" : ""}`}
                      >
                        <input
                          type="radio"
                          name="effort"
                          value={option.value}
                          checked={active}
                          disabled={busy}
                          aria-label={option.label}
                          onChange={() => setEffort(option.value)}
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                        />
                        <span className="text-body-sm font-semibold text-ink">{option.label}</span>
                        <span className="text-caption leading-snug text-muted">{option.budget}</span>
                      </label>
                    );
                  })}
                </div>
                <p className={hintStyle}>{budgetDetails[effort]}</p>
                {effort === "persistent" && (
                  <div className="flex flex-col gap-3 rounded-md border border-primary/25 bg-surface-card p-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <label htmlFor="discovery-goal" className="text-caption font-semibold text-ink">
                        Result goal
                      </label>
                      <p id="discovery-goal-hint" className={`max-w-xl ${hintStyle}`}>
                        Keep searching in batches until this many unique opportunities are saved, or stop the search.
                        Use a whole number from 1 to 1,000.
                      </p>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Input
                        id="discovery-goal"
                        name="goal"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={1000}
                        step={1}
                        required
                        value={goal}
                        disabled={busy}
                        aria-describedby="discovery-goal-hint"
                        aria-invalid={!goalValid}
                        onChange={(event) => setGoal(event.target.value)}
                        className="h-10 w-28"
                      />
                      {!goalValid && (
                        <p className="text-caption font-medium text-semantic-error">Enter a whole number from 1 to 1,000.</p>
                      )}
                    </div>
                  </div>
                )}
              </fieldset>
            )}

            <div className="grid gap-4 rounded-md border border-hairline bg-canvas-soft p-4 md:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="discovery-engine" className={labelStyle}>Web search engine</label>
                <select id="discovery-engine" className={selectStyle} value={searchEngine} disabled={!usesWebSearch}
                  onChange={(event) => setSearchEngine(event.target.value as SearchEngine)}
                >
                  {searchEngineSchema.options.map((engine) => <option key={engine} value={engine}>{searchEngines[engine].name}</option>)}
                </select>
                {usesWebSearch && (searchEngine === "duckduckgo" || searchEngine === "searxng") && (
                  <p className={hintStyle}>No key needed. If blocked, we try the other keyless engine. SearXNG starts in Docker unless configured in Settings.</p>
                )}
                {usesWebSearch && selected?.status === "Missing Key" && (
                  <p className="text-caption text-ink">Configure {selected.name} in Settings before searching.</p>
                )}
                <Link href="/settings/api-keys" className="w-fit text-caption font-medium text-ink underline decoration-hairline-strong underline-offset-4 hover:text-primary">
                  Manage search API keys
                </Link>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="discovery-profile" className={labelStyle}>Target profile (optional)</label>
                <select id="discovery-profile" name="targetProfileId" className={selectStyle} disabled={!profiles.isSuccess}>
                  <option value="">{profiles.isPending ? "Loading profiles…" : "No target profile"}</option>
                  {profiles.isSuccess && profiles.data.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="discovery-board" className={labelStyle}>Known ATS board (optional)</label>
                <select
                  id="discovery-board" className={selectStyle} value={provider} disabled={hackerNews}
                  onChange={(event) => setProvider(event.target.value as BoardProvider | "")}
                >
                  <option value="">No specific board</option>
                  {boardProviders.map((name) => <option key={name} value={name}>{formatSource(name)}</option>)}
                </select>
              </div>

              {provider && !hackerNews && (
                <div className="grid gap-4 rounded-md border border-hairline bg-surface-card p-4 md:col-span-3 md:grid-cols-2">
                  <label className={`flex flex-col gap-1.5 ${labelStyle}`}>
                    Board token
                    <Input name="token" required pattern={".*\\S.*"} placeholder="northwind" autoCapitalize="none" spellCheck={false} />
                  </label>
                  <label className={`flex flex-col gap-1.5 ${labelStyle}`}>
                    Employer domain
                    <Input name="domain" required pattern={".*\\S.*"} placeholder="northwind.com" autoCapitalize="none" spellCheck={false} />
                  </label>
                </div>
              )}
            </div>

            {profiles.isError && (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-semantic-error/25 bg-semantic-error/5 px-4 py-3">
                <p role="alert" className="text-caption text-semantic-error">
                  Could not load target profiles. {profiles.error.message}
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => void profiles.refetch()}>
                  Retry profiles
                </Button>
              </div>
            )}

            <label className="flex w-fit cursor-pointer items-center gap-2 text-body-sm text-body">
              <input
                type="checkbox"
                className="h-4 w-4 rounded-xs border-hairline-strong accent-primary"
                checked={hackerNews}
                onChange={(event) => setHackerNews(event.target.checked)}
              />
              Search Hacker News hiring threads
            </label>

            {start.isError && <RequestError error={start.error} />}
          </form>
        </CardContent>
      </Card>
      {runId && (progress.isError ? (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3">
            <RequestError error={progress.error} />
            <Button type="button" size="sm" variant="outline" onClick={() => void progress.refetch()} disabled={progress.isFetching}>
              Retry progress
            </Button>
          </CardContent>
        </Card>
      ) : run ? (
        <>
          <DiscoveryProgress
            run={run}
            onStop={() => stop.mutate(run.id)}
            stopping={stop.isPending}
            stopError={stop.isError ? stop.error : null}
          />
          <DiscoveryResults key={run.id} run={run} />
        </>
      ) : (
        <p role="status" className="rounded-md border border-hairline bg-canvas-soft px-4 py-3 font-mono text-code text-muted">
          Loading search progress…
        </p>
      ))}
    </>
  );
}
