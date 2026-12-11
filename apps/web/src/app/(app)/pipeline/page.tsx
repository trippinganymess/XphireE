import Link from "next/link";
import { Compass, Kanban, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const PIPELINE_STAGES = [
  "New",
  "Researching",
  "Ready",
  "Contacted",
  "Replied",
  "Meeting",
  "Won",
  "Dead",
] as const;

const TABLE_COLUMNS = [
  "Opportunity",
  "Company",
  "Type",
  "Tier",
  "Verdict",
  "Score",
  "Freshness",
  "Stage",
] as const;

const linkClassName =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50";

export default function PipelinePage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Kanban className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Pipeline
            </h1>
            <Badge variant="mock">Coming in Phase 5</Badge>
            <Badge variant="missing">Shell preview — no live data</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Toggleable Kanban + table board over every opportunity&apos;s
            pipeline stage. This preview shows the column structure only —
            cards load once the board is wired in Phase 5.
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

      <div className="flex items-center justify-between rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <span>
          No opportunities are loaded here yet. Cards will respect the
          deterministic <span className="font-mono">send_gate</span> — a
          blocked dossier can never be approved or sent from this board.
        </span>
        <Link href="/discover" className="shrink-0 font-semibold underline">
          Find opportunities
        </Link>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Board layout preview</CardTitle>
          <div className="flex gap-1.5" aria-label="View toggle preview">
            <Badge variant="active">Kanban</Badge>
            <Badge>Table</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {PIPELINE_STAGES.map((stage) => (
              <section
                key={stage}
                aria-label={`${stage} column preview`}
                className="flex w-56 shrink-0 flex-col rounded-md border border-slate-200 bg-slate-50"
              >
                <header className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
                  <h2 className="text-xs font-semibold tracking-tight text-slate-800">
                    {stage}
                  </h2>
                  <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                    —
                  </span>
                </header>
                <div className="flex flex-col gap-2 p-2">
                  <div className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-slate-300 bg-white px-3 py-3 text-center">
                    <p className="text-xs font-medium text-slate-500">
                      No cards in this column
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Live cards arrive in Phase 5
                    </p>
                  </div>
                </div>
              </section>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Table layout preview</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  {TABLE_COLUMNS.map((column) => (
                    <th
                      key={column}
                      scope="col"
                      className="px-3 py-2 font-semibold"
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td
                    colSpan={TABLE_COLUMNS.length}
                    className="px-3 py-8 text-center text-slate-500"
                  >
                    Table view is part of the Phase 5 board — no rows loaded.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
