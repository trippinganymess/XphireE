import { readSequenceReminders } from "@opportunity-os/core";
import { Send } from "lucide-react";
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
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2.5">
        <Send className="mt-0.5 h-5 w-5 text-primary" aria-hidden />
        <div>
          <h1 className="text-display-md text-ink">Sequences</h1>
          <p className="mt-1 max-w-2xl text-body-sm text-body">
            Review follow-up reminders on days 3, 7, and 14 after initial outreach.
          </p>
        </div>
      </header>
      {delivered.length === 0 && <Card><CardContent className="flex flex-wrap items-center gap-2 py-8 text-body-sm text-body">
        Follow-up reminders are available after delivery. <Link href="/pipeline" className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">Open your pipeline</Link>
      </CardContent></Card>}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {delivered.map((thread) => {
          const tasks = reminders.filter(({ threadId }) => threadId === thread.threadId);
          return (
            <Card key={thread.id} role="region" aria-label={`Sequence for ${thread.personName}`}>
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-caption-uppercase text-muted">Follow-up sequence</p>
                  <CardTitle className="mt-1 text-title-md">{thread.personName}</CardTitle>
                  <Link className="mt-1 inline-block text-caption text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary" href={`/opportunities/${thread.opportunityId}`}>{thread.opportunityTitle}</Link>
                </div>
                <Badge>{thread.sequenceStatus}</Badge>
              </CardHeader>
              <CardContent>
                {tasks.length > 0 && <ul className="divide-y divide-hairline-soft">
                  {tasks.map((task) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="text-body-sm text-ink">{task.note}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-caption text-muted">
                        <span className="text-caption-uppercase">Due</span>
                        <time className="font-mono text-code text-body" dateTime={task.dueAt.toISOString()}>
                          {task.dueAt.toLocaleDateString("en", { dateStyle: "medium" })}
                        </time>
                      </p>
                    </div>
                    {task.status === "pending" || task.status === "open" ? (
                      <WorkspaceForm endpoint={`/api/reminders/${task.id}`} button="Complete reminder" extra={{ action: "complete" }} />
                    ) : <Badge>{task.status}</Badge>}
                  </li>)}
                </ul>}
                {!tasks.length && thread.sequenceStatus !== "stopped" && thread.status === "sent" && (
                  <WorkspaceForm endpoint={`/api/reminders/${thread.id}`} button="Create follow-up reminders" extra={{ action: "create" }} />
                )}
                {!tasks.length && (thread.sequenceStatus === "stopped" || thread.status === "bounced") && <p className="text-body-sm text-body">Sequence stopped.</p>}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
