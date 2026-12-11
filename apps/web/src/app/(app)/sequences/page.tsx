import Link from "next/link";
import { Compass, Send, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const SEQUENCE_STEPS = [
  { day: "Day 0", label: "Initial outreach" },
  { day: "Day 3", label: "First follow-up" },
  { day: "Day 7", label: "Second follow-up" },
  { day: "Day 14", label: "Final break-up" },
] as const;

const TABLE_COLUMNS = [
  "Sequence",
  "Contact",
  "Current step",
  "Next run",
  "Status",
  "Variant",
] as const;

const GUARDRAILS = [
  "Daily cap",
  "Business hours only",
  "3–12 min jitter",
  "Weekend pause",
  "Compliance footer",
  "Auto-stop on every reply, bounce, or opt-out",
] as const;

const linkClassName =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50";

export default function SequencesPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Send className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Sequences
            </h1>
            <Badge variant="mock">Coming in Phase 5</Badge>
            <Badge variant="missing">Shell preview — no live data</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Multi-step outreach with Day 0 / 3 / 7 / 14 timings, caps,
            business-hours and jitter guardrails, and A/B variant stats. No
            sequences exist yet — this is the structural preview for Phase 5.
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
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Step timeline preview</CardTitle>
          <Badge>Day 0 / 3 / 7 / 14 cadence</Badge>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {SEQUENCE_STEPS.map((step, index) => (
              <li
                key={step.day}
                className="rounded-md border border-slate-200 bg-slate-50 px-3 py-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    {step.day}
                  </span>
                  <span className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-white text-[10px] font-medium text-slate-500">
                    {index + 1}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">{step.label}</p>
                <p className="mt-2 text-[11px] text-slate-400">
                  No message scheduled — Phase 5
                </p>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {GUARDRAILS.map((guardrail) => (
              <Badge key={guardrail}>{guardrail}</Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Sequences table preview</CardTitle>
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
                      No sequences loaded. Outbound sequences arrive in
                      Phase 5, after mail integration in Phase 4.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>A/B variant reply stats preview</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <div className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-xs">
              <span className="font-medium text-slate-800">Variant A</span>
              <Badge>Reply rate — no data</Badge>
            </div>
            <div className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-xs">
              <span className="font-medium text-slate-800">Variant B</span>
              <Badge>Reply rate — no data</Badge>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              Variant stats are computed only from real replies once the
              Phase 5 reply classifier is live — no placeholder numbers are
              shown here.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
