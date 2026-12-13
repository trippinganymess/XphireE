import { useState } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { DiscoveryRun } from "./discovery-api";
import { formatSource, OpportunityTable } from "./opportunity-table";

const statusLabels = {
  queued: { label: "Queued", variant: "default" },
  running: { label: "Running", variant: "mock" },
  completed: { label: "Completed", variant: "active" },
  failed: { label: "Failed", variant: "degraded" },
} satisfies Record<DiscoveryRun["status"], { label: string; variant: BadgeProps["variant"] }>;

export function DiscoveryProgress({ run }: { run: DiscoveryRun }) {
  const status = statusLabels[run.status];
  return (
    <section aria-labelledby="progress-heading">
      <Card>
        <CardHeader><CardTitle id="progress-heading">Search progress</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div role={run.status === "failed" ? "alert" : "status"} aria-atomic="true" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <Badge variant={status.variant}>{status.label}</Badge>
            <span className="font-medium">{run.step}</span>
            <span className="text-xs text-slate-600">
              {run.sourcesScanned} {run.sourcesScanned === 1 ? "source" : "sources"} scanned
            </span>
          </div>
          {run.notices.length > 0 && (
            <section aria-labelledby="notices-heading" aria-live="polite" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <h3 id="notices-heading" className="font-semibold">Provider notices</h3>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {Array.from(new Set(run.notices), (notice) => <li key={notice}>{notice}</li>)}
              </ul>
            </section>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

export function DiscoveryResults({ run }: { run: DiscoveryRun }) {
  const [filter, setFilter] = useState("");
  const [source, setSource] = useState("");
  const term = filter.trim().toLowerCase();
  const results = run.results.filter((item) =>
    (!source || item.source === source) &&
    (item.title.toLowerCase().includes(term) || item.companyName.toLowerCase().includes(term)),
  );
  if (!run.results.length && run.status !== "completed") return null;

  return (
    <section aria-labelledby="results-heading">
      <Card>
        <CardHeader><CardTitle id="results-heading">Search results</CardTitle></CardHeader>
        {run.results.length === 0 ? (
          <CardContent><p role="status" className="text-sm text-slate-600">No opportunities found for this search.</p></CardContent>
        ) : (
          <>
            <CardContent className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                Filter by title or company
                <Input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                Filter by source
                <select
                  className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:outline-teal-700"
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                >
                  <option value="">All sources</option>
                  {Array.from(new Set(run.results.map((item) => item.source))).sort().map((name) => (
                    <option key={name} value={name}>{formatSource(name)}</option>
                  ))}
                </select>
              </label>
              <p role="status" className="pb-2 text-xs text-slate-600">
                {results.length} of {run.results.length} {run.results.length === 1 ? "result" : "results"}
              </p>
            </CardContent>
            {results.length > 0 ? (
              <OpportunityTable label="Search results" opportunities={results} />
            ) : (
              <p className="px-4 pb-4 text-sm text-slate-600">No results match these filters.</p>
            )}
          </>
        )}
      </Card>
    </section>
  );
}
