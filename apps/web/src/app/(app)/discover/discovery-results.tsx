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

const filterLabelClassName = "text-caption-uppercase uppercase text-muted";
const selectClassName =
  "h-10 rounded-md border border-hairline-strong bg-surface-card px-3 text-body-sm text-ink transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none";

export function DiscoveryProgress({ run }: { run: DiscoveryRun }) {
  const status = statusLabels[run.status];
  return (
    <section aria-labelledby="progress-heading">
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle id="progress-heading">Search progress</CardTitle>
          <Badge variant={status.variant}>{status.label}</Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          <div
            role={run.status === "failed" ? "alert" : "status"}
            aria-atomic="true"
            className="flex flex-wrap items-center gap-x-4 gap-y-2"
          >
            <span className="text-title-sm text-ink">{run.step}</span>
            <span className="font-mono text-code text-body">
              {run.sourcesScanned} {run.sourcesScanned === 1 ? "source" : "sources"} scanned
            </span>
          </div>
          {run.notices.length > 0 && (
            <section
              aria-labelledby="notices-heading"
              aria-live="polite"
              className="rounded-md border border-hairline bg-canvas-soft px-4 py-3 text-body-sm text-body"
            >
              <h3 id="notices-heading" className="text-caption-uppercase uppercase text-muted">
                Provider notices
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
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
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle id="results-heading">Search results</CardTitle>
          {run.results.length > 0 ? (
            <span className="font-mono text-code text-muted">
              {run.results.length} {run.results.length === 1 ? "row" : "rows"}
            </span>
          ) : null}
        </CardHeader>
        {run.results.length === 0 ? (
          <CardContent>
            <p role="status" className="text-body-sm text-body">
              No opportunities found for this search.
            </p>
          </CardContent>
        ) : (
          <>
            <CardContent className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <label className="flex w-full max-w-xs flex-col gap-1.5">
                <span className={filterLabelClassName}>Filter by title or company</span>
                <Input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={filterLabelClassName}>Filter by source</span>
                <select
                  className={selectClassName}
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                >
                  <option value="">All sources</option>
                  {Array.from(new Set(run.results.map((item) => item.source))).sort().map((name) => (
                    <option key={name} value={name}>{formatSource(name)}</option>
                  ))}
                </select>
              </label>
              <p role="status" className="pb-2.5 font-mono text-code text-muted">
                {results.length} of {run.results.length} {run.results.length === 1 ? "result" : "results"}
              </p>
            </CardContent>
            {results.length > 0 ? (
              <OpportunityTable label="Search results" opportunities={results} />
            ) : (
              <p className="px-5 pb-5 text-body-sm text-body">No results match these filters.</p>
            )}
          </>
        )}
      </Card>
    </section>
  );
}
