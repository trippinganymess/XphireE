import { readWorkspaceActivity } from "@opportunity-os/core";
import { FileSearch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { requireWorkspaceActor } from "@/lib/workspace";

function Timestamp({ date }: { date: Date }) {
  return <time dateTime={date.toISOString()} className="whitespace-nowrap font-mono text-code text-muted">
    {date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}
  </time>;
}

function statusTone(status: string) {
  if (status === "succeeded" || status === "completed") return "bg-timeline-done text-on-primary";
  if (status === "failed") return "bg-timeline-edit text-ink";
  if (status === "invalid_output") return "bg-timeline-thinking text-ink";
  return "bg-timeline-read text-ink";
}

function RunStatusPill({ status }: { status: string }) {
  return <span className={cn(
    "inline-flex items-center rounded-full px-2.5 py-1 text-caption-uppercase uppercase",
    statusTone(status)
  )}>{status}</span>;
}

export default async function AuditPage() {
  const { activity, runs } = await readWorkspaceActivity(await requireWorkspaceActor());
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2.5">
        <FileSearch className="mt-0.5 h-5 w-5 text-primary" aria-hidden />
        <div>
          <h1 className="text-display-md text-ink">Audit</h1>
          <p className="mt-1 max-w-2xl text-body-sm text-body">
            Workspace activity plus every agent run with its model, latency, and token usage.
          </p>
        </div>
      </header>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Workspace activity</CardTitle>
            <span className="font-mono text-code text-muted">{activity.length} entries</span>
          </CardHeader>
          <CardContent>
            {activity.length ? <ul className="divide-y divide-hairline-soft">
              {activity.map((entry) => <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-mono text-code text-ink">{entry.action}</span>
                  <Badge>{entry.entityType.replaceAll("_", " ")}</Badge>
                  <span className="text-caption-uppercase text-muted">{entry.actorType}</span>
                </div>
                <Timestamp date={entry.createdAt} />
              </li>)}
            </ul> : <p className="text-body-sm text-body">Workspace activity will appear here as you use the app.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Agent runs</CardTitle>
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Agent run status legend">
              {[
                { label: "Succeeded", className: "bg-timeline-done text-on-primary" },
                { label: "Invalid output", className: "bg-timeline-thinking text-ink" },
                { label: "Failed", className: "bg-timeline-edit text-ink" }
              ].map((item) => <span key={item.label} className={cn(
                "inline-flex items-center rounded-full px-2.5 py-1 text-caption-uppercase uppercase",
                item.className
              )}>{item.label}</span>)}
            </div>
          </CardHeader>
          <CardContent>
            {runs.length ? <ul className="grid gap-2.5">
              {runs.map((run) => <li key={run.id} className="rounded-md border border-hairline bg-canvas-soft px-3.5 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-title-sm text-ink">{run.step}</span>
                    <RunStatusPill status={run.status} />
                  </div>
                  <Timestamp date={run.startedAt} />
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-code text-body">
                  <span>{run.role}</span>
                  <span aria-hidden className="text-hairline-strong">·</span>
                  <span>{run.model}</span>
                  <span aria-hidden className="text-hairline-strong">·</span>
                  <span>{run.promptVersion}</span>
                  {run.latencyMs !== null && <>
                    <span aria-hidden className="text-hairline-strong">·</span>
                    <span>{run.latencyMs} ms</span>
                  </>}
                  {run.tokensIn !== null && run.tokensOut !== null && <>
                    <span aria-hidden className="text-hairline-strong">·</span>
                    <span>{run.tokensIn} input / {run.tokensOut} output tokens</span>
                  </>}
                </p>
              </li>)}
            </ul> : <p className="text-body-sm text-body">No agent runs have been recorded.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
