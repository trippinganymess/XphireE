"use client";

import { searchEngines, searchEngineSchema, type SearchEngine } from "@opportunity-os/core/search-engines";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fetchProviderHealth, fetchTargetProfiles } from "../settings/api";
import {
  boardProviders, DiscoveryRequestError, getDiscoveryRun, prepareSubmission, startDiscovery,
  type BoardProvider,
} from "./discovery-api";
import { DiscoveryProgress, DiscoveryResults } from "./discovery-results";
import { formatSource } from "./opportunity-table";

const selectStyle = "h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:outline-teal-700 disabled:opacity-50";
const labelStyle = "text-xs font-medium text-slate-700";

function RequestError({ error }: { error: Error }) {
  return (
    <p role="alert" className="text-sm text-rose-800">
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
        <CardContent>
          <form role="search" aria-label="Find opportunities" onSubmit={handleSubmit} className="flex flex-col gap-3">
            <div className="space-y-1">
              <label htmlFor="discovery-query" className="text-sm font-semibold">Search opportunities</label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="discovery-query"
                  type="search"
                  name="query"
                  required={!hackerNews}
                  className="min-w-48 flex-1"
                  placeholder={hackerNews ? "Filter by role or keyword, or paste a hiring thread URL" :
                    "Remote product design roles at climate tech companies"}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <Button type="submit" disabled={!canSearch || start.isPending || searching}>
                  <Search className="h-4 w-4" aria-hidden />
                  {start.isPending ? "Starting…" : searching ? "Searching…" : "Search"}
                </Button>
              </div>
            </div>
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="discovery-engine" className={labelStyle}>Web search engine</label>
                <select id="discovery-engine" className={selectStyle} value={searchEngine} disabled={!usesWebSearch}
                  onChange={(event) => setSearchEngine(event.target.value as SearchEngine)}
                >
                  {searchEngineSchema.options.map((engine) => <option key={engine} value={engine}>{searchEngines[engine].name}</option>)}
                </select>
                {usesWebSearch && (searchEngine === "duckduckgo" || searchEngine === "searxng") && (
                  <p className="text-xs text-slate-600">No key needed. If blocked, we try the other keyless engine. SearXNG starts in Docker unless configured in Settings.</p>
                )}
                {usesWebSearch && selected?.status === "Missing Key" && (
                  <p className="text-xs text-amber-800">Configure {selected.name} in Settings before searching.</p>
                )}
                <Link href="/settings#provider-keys" className="text-[11px] font-medium text-teal-700 underline">
                  Manage search API keys
                </Link>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="discovery-profile" className={labelStyle}>Target profile (optional)</label>
                <select id="discovery-profile" name="targetProfileId" className={selectStyle} disabled={!profiles.isSuccess}>
                  <option value="">{profiles.isPending ? "Loading profiles…" : "No target profile"}</option>
                  {profiles.isSuccess && profiles.data.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="discovery-board" className={labelStyle}>Known ATS board (optional)</label>
                <select
                  id="discovery-board" className={selectStyle} value={provider} disabled={hackerNews}
                  onChange={(event) => setProvider(event.target.value as BoardProvider | "")}
                >
                  <option value="">No specific board</option>
                  {boardProviders.map((name) => <option key={name} value={name}>{formatSource(name)}</option>)}
                </select>
              </div>
            </div>
            {profiles.isError && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-xs text-rose-800">Could not load target profiles. {profiles.error.message}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void profiles.refetch()}>Retry profiles</Button>
              </div>
            )}
            <label className={`flex w-fit items-center gap-2 ${labelStyle}`}>
              <input type="checkbox" checked={hackerNews} onChange={(event) => setHackerNews(event.target.checked)} />
              Search Hacker News hiring threads
            </label>
            {provider && !hackerNews && (
              <div className="grid max-w-2xl gap-3 rounded-md bg-slate-50 p-3 sm:grid-cols-2">
                <label className={`flex flex-col gap-1 ${labelStyle}`}>
                  Board token
                  <Input name="token" required pattern={".*\\S.*"} placeholder="northwind" autoCapitalize="none" spellCheck={false} />
                </label>
                <label className={`flex flex-col gap-1 ${labelStyle}`}>
                  Employer domain
                  <Input name="domain" required pattern={".*\\S.*"} placeholder="northwind.com" autoCapitalize="none" spellCheck={false} />
                </label>
              </div>
            )}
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
        <p role="status" className="text-sm text-slate-600">Loading search progress…</p>
      ))}
    </>
  );
}
