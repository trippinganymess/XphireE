"use client";

import { searchEngines, searchEngineSchema, type SearchEngine } from "@opportunity-os/core/search-engines";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fetchProviderHealth, fetchTargetProfiles } from "../settings/api";
import {
  boardProviders, DiscoveryRequestError, getDiscoveryRun, prepareSubmission, startDiscovery,
  type BoardProvider,
} from "./discovery-api";
import { DiscoveryProgress, DiscoveryResults } from "./discovery-results";
import { formatSource } from "./opportunity-table";

const selectStyle = "h-10 w-full rounded-md border border-hairline-strong bg-surface-card px-3 text-body-sm text-ink transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none disabled:opacity-50";
const labelStyle = "text-caption font-medium text-body";
const hintStyle = "text-caption leading-relaxed text-muted";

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
  const [provider, setProvider] = useState<BoardProvider | "">("");
  const [hackerNews, setHackerNews] = useState(false);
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
  const progress = useQuery({
    queryKey: ["discovery-run", runId],
    queryFn: runId ? ({ signal }) => getDiscoveryRun(runId, signal) : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      state.status !== "error" && (state.data?.status === "queued" || state.data?.status === "running")
        ? 1000 : false,
  });
  const run = progress.data;
  const completedId = run?.status === "completed" ? run.id : null;
  useEffect(() => {
    if (completedId) onCompleted();
  }, [completedId, onCompleted]);

  const searching = Boolean(runId) && !progress.isError &&
    (progress.isPending || run?.status === "queued" || run?.status === "running");
  const canSearch = Boolean(query.trim()) || hackerNews;
  const usesWebSearch = !hackerNews && !provider && !/https?:\/\/[^\s<>'"]+/i.test(query);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (start.isPending || searching || !canSearch) return;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const submission = prepareSubmission({
      query: query.trim(),
      searchEngine: usesWebSearch ? searchEngine : undefined,
      targetProfileId: field("targetProfileId") || undefined,
      board: provider && !hackerNews ? { provider, token: field("token"), domain: field("domain") } : undefined,
      source: hackerNews ? "hacker_news" : undefined,
    }, start.isError ? start.variables : undefined);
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
                <Link href="/settings#provider-keys" className="w-fit text-caption font-medium text-ink underline decoration-hairline-strong underline-offset-4 hover:text-primary">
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
          <DiscoveryProgress run={run} />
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
