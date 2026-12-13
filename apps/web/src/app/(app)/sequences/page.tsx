import { readSequenceReminders } from "@opportunity-os/core";
import Link from "next/link";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspaceActor } from "@/lib/workspace";

export default async function SequencesPage() {
  const actor = await requireWorkspaceActor();
  const { outbound, reminders } = await readSequenceReminders(actor);
  const delivered = outbound.filter(({ status }) => status === "sent" || status === "bounced");
  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Sequences</h1>
        <p className="mt-1 text-sm text-slate-600">Review follow-up reminders on days 3, 7, and 14 after initial outreach.</p>
      </header>
      {delivered.length === 0 && <Card><CardContent className="py-6 text-sm text-slate-600">
        Follow-up reminders are available after delivery. <Link href="/pipeline" className="text-teal-700 underline">Open your pipeline</Link>
      </CardContent></Card>}
      {delivered.map((thread) => {
        const tasks = reminders.filter(({ threadId }) => threadId === thread.threadId);
        return (
          <Card key={thread.id} role="region" aria-label={`Sequence for ${thread.personName}`}>
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle>{thread.personName}</CardTitle>
                <Link className="text-sm text-teal-700 underline" href={`/opportunities/${thread.opportunityId}`}>{thread.opportunityTitle}</Link>
              </div>
              <Badge>{thread.sequenceStatus}</Badge>
            </CardHeader>
            <CardContent>
              {tasks.length > 0 && <ul className="divide-y divide-slate-100">
                {tasks.map((task) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <p>{task.note}</p>
                    <time className="text-xs text-slate-600" dateTime={task.dueAt.toISOString()}>
                      {task.dueAt.toLocaleDateString("en", { dateStyle: "medium" })}
                    </time>
                  </div>
                  {task.status === "pending" || task.status === "open" ? (
                    <WorkspaceForm endpoint={`/api/reminders/${task.id}`} button="Complete reminder" extra={{ action: "complete" }} />
                  ) : <Badge>{task.status}</Badge>}
                </li>)}
              </ul>}
              {!tasks.length && thread.sequenceStatus !== "stopped" && thread.status === "sent" && (
                <WorkspaceForm endpoint={`/api/reminders/${thread.id}`} button="Create follow-up reminders" extra={{ action: "create" }} />
              )}
              {!tasks.length && (thread.sequenceStatus === "stopped" || thread.status === "bounced") && <p className="text-sm text-slate-600">Sequence stopped.</p>}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
