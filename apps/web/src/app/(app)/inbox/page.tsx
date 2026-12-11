import Link from "next/link";
import { Compass, Inbox, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const CLASSIFICATIONS = [
  "positive",
  "referral",
  "not_now",
  "not_interested",
  "ooo",
  "bounce",
  "unsubscribe",
  "unknown",
] as const;

const THREAD_COLUMNS = ["Thread", "Contact", "Classification", "Sequence", "Updated"] as const;

const linkClassName =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50";

export default function InboxPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Inbox className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Inbox
            </h1>
            <Badge variant="mock">Coming in Phase 5</Badge>
            <Badge variant="missing">Shell preview — no live data</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Synced reply threads with AI classification, automatic sequence
            stop on every reply, and follow-up tasks. No mailbox is connected
            in this shell — the two-pane layout below is a structural
            preview for Phase 5.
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

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Threads preview</CardTitle>
            <Badge>Mailbox not connected</Badge>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    {THREAD_COLUMNS.map((column) => (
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
                      colSpan={THREAD_COLUMNS.length}
                      className="px-3 py-10 text-center text-slate-500"
                    >
                      No threads synced. Inbound mail arrives with the
                      Phase 4 mail integration; classification lands in
                      Phase 5.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Reading pane preview</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="rounded-md border border-dashed border-slate-300 px-3 py-6 text-center">
                <p className="text-xs font-medium text-slate-500">
                  No thread selected
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Subject, classification, and next-step draft appear here in
                  Phase 5
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-800">
                  Auto-stopped sequence
                </span>
                <Badge>Not applicable — no replies yet</Badge>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Reply classifications</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {CLASSIFICATIONS.map((classification) => (
                  <span
                    key={classification}
                    className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600"
                  >
                    {classification}
                  </span>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Any inbound reply, bounce, or opt-out immediately cancels
                active sequence steps and creates a follow-up task.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Follow-up tasks preview</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="rounded-md border border-dashed border-slate-300 px-3 py-4 text-center text-xs text-slate-500">
                No follow-up tasks — tasks are created from real replies in
                Phase 5
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
