import { readWorkspaceActivity } from "@opportunity-os/core";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspaceActor } from "@/lib/workspace";

function Timestamp({ date }: { date: Date }) {
  return <time dateTime={date.toISOString()} className="whitespace-nowrap text-xs text-slate-600">
    {date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}
  </time>;
}

export default async function AuditPage() {
  const { activity, runs } = await readWorkspaceActivity(await requireWorkspaceActor());
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">Audit</h1>
      <Card>
        <CardHeader><CardTitle>Workspace activity</CardTitle></CardHeader>
        <CardContent>
          {activity.length ? <ul className="divide-y divide-slate-100">
            {activity.map((entry) => <li key={entry.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-800">{entry.action}</span>
                <Badge>{entry.entityType.replaceAll("_", " ")}</Badge>
                <span className="text-xs text-slate-600">{entry.actorType}</span>
              </div>
              <Timestamp date={entry.createdAt} />
            </li>)}
          </ul> : <p className="text-sm text-slate-600">Workspace activity will appear here as you use the app.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Agent runs</CardTitle></CardHeader>
        <CardContent>
          {runs.length ? <ul className="divide-y divide-slate-100">
            {runs.map((run) => <li key={run.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
              <div>
                <p className="font-medium text-slate-800">{run.step} <Badge>{run.status}</Badge></p>
                <p className="mt-1 text-xs text-slate-600">
                  {run.role} · {run.model} · {run.promptVersion}
                  {run.latencyMs !== null && ` · ${run.latencyMs} ms`}
                  {run.tokensIn !== null && run.tokensOut !== null && ` · ${run.tokensIn} input / ${run.tokensOut} output tokens`}
                </p>
              </div>
              <Timestamp date={run.startedAt} />
            </li>)}
          </ul> : <p className="text-sm text-slate-600">No agent runs have been recorded.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
