import Link from "next/link";
import { Compass, FileSearch, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const RUN_COLUMNS = [
  "Run",
  "Workflow / step",
  "Agent",
  "Model",
  "Tokens in",
  "Tokens out",
  "Latency",
  "Cost",
  "Status",
  "Started",
] as const;

const PROVENANCE_FIELDS = [
  "claim",
  "source_url",
  "evidence_id",
  "retrieved_at",
  "confidence",
  "provenance",
  "expires_at",
] as const;

const linkClassName =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50";

export default function AuditPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <FileSearch className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Audit &amp; Sources
            </h1>
            <Badge variant="mock">Coming in Phase 3</Badge>
            <Badge variant="missing">Shell preview — no live data</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Searchable agent-run log (model, tokens, latency, cost, errors)
            and the stored evidence snapshot viewer. Every LLM call is
            logged to <span className="font-mono">agent_runs</span> — this
            preview is empty until agents run in Phase 3.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/discover" className={linkClassName}>
            <Compass className="h-3.5 w-3.5" aria-hidden />
            Discover
          </Link>
          <Link href="/settings" className={linkClassName}>
            <Settings className="h-3.5 w-3.5" aria-hidden />
            Settings
          </Link>
        </div>
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center gap-2">
          <div className="w-full max-w-sm">
            <Input
              type="search"
              disabled
              aria-label="Search agent runs (coming in Phase 3)"
              placeholder="Search agent runs — coming in Phase 3"
            />
          </div>
          <Badge>Search disabled in shell preview</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  {RUN_COLUMNS.map((column) => (
                    <th
                      key={column}
                      scope="col"
                      className="whitespace-nowrap px-3 py-2 font-semibold"
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td
                    colSpan={RUN_COLUMNS.length}
                    className="px-3 py-10 text-center text-slate-500"
                  >
                    No agent runs recorded yet. Runs appear here once
                    discovery and research agents execute in Phases 2–3.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Evidence snapshot viewer preview</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="rounded-md border border-dashed border-slate-300 px-3 py-8 text-center">
              <p className="text-xs font-medium text-slate-500">
                No snapshot selected
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Stored source snapshots render here for human audit in
                Phase 3
              </p>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              Raw scraped content is rendered only on this human audit path —
              it never enters privileged agent contexts.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Provenance — every fact, every claim</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              {PROVENANCE_FIELDS.map((field) => (
                <span
                  key={field}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-600"
                >
                  {field}
                </span>
              ))}
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              Dossier facts, score reasons, and email claims must reference
              real <span className="font-mono">evidence_id</span>s with all
              seven fields. Missing attributes belong in{" "}
              <span className="font-medium text-slate-800">unknown</span> —
              never invented.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
