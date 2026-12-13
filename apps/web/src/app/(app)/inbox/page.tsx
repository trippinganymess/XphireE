import { readInbox } from "@opportunity-os/core";
import { Inbox } from "lucide-react";
import Link from "next/link";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { requireWorkspaceActor } from "@/lib/workspace";

const classifications = {
  positive: "Positive",
  referral: "Referral",
  not_now: "Not now",
  not_interested: "Not interested",
  ooo: "Out of office",
  bounce: "Bounce",
  unsubscribe: "Unsubscribe",
  unknown: "Unknown",
};

const selectClassName =
  "h-11 w-full rounded-md border border-hairline-strong bg-surface-card px-3 text-body-sm text-ink transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none";

export default async function InboxPage() {
  const actor = await requireWorkspaceActor();
  const { outbound, replies } = await readInbox(actor);
  const seenThreads = new Set<string>();
  const conversations = outbound.filter(({ threadId }) => {
    if (seenThreads.has(threadId)) return false;
    seenThreads.add(threadId);
    return true;
  });
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2.5">
        <Inbox className="mt-0.5 h-5 w-5 text-primary" aria-hidden />
        <div>
          <h1 className="text-display-md text-ink">Inbox</h1>
          <p className="mt-1 max-w-2xl text-body-sm text-body">
            Record a reply to stop the sequence and cancel its follow-up reminders.
          </p>
        </div>
      </header>
      {conversations.length === 0 && <Card><CardContent className="flex flex-wrap items-center gap-2 py-8 text-body-sm text-body">
        Conversations appear here after delivery. <Link href="/pipeline" className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">Open your pipeline</Link>
      </CardContent></Card>}
      <div className="grid gap-4">
        {conversations.map((thread) => (
          <Card key={thread.threadId}>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <CardTitle className="text-title-md">{thread.subject}</CardTitle>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-body">
                  <span>{thread.personName}</span>
                  <span aria-hidden className="text-hairline-strong">·</span>
                  <Link className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary" href={`/opportunities/${thread.opportunityId}`}>{thread.opportunityTitle}</Link>
                </p>
              </div>
              <Badge variant={thread.provider === "mock" ? "mock" : "default"}>{thread.provider === "mock" ? "Mock delivery" : thread.provider}</Badge>
            </CardHeader>
            <CardContent className="grid gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
              <div className="rounded-md border border-hairline bg-canvas-soft p-3.5">
                <h2 className="mb-2 text-caption-uppercase text-muted">Recorded replies</h2>
                <div className="grid gap-2">
                  {replies.filter(({ threadId }) => threadId === thread.threadId).map((reply) => (
                    <div key={reply.id} className="flex flex-wrap items-center gap-2">
                      <Badge>{classifications[reply.classification]}</Badge>
                      <time className="font-mono text-code text-body" dateTime={reply.receivedAt.toISOString()}>{reply.receivedAt.toLocaleDateString("en", { dateStyle: "medium" })}</time>
                    </div>
                  ))}
                </div>
                {!replies.some(({ threadId }) => threadId === thread.threadId) && <p className="text-body-sm text-body">No replies recorded.</p>}
              </div>
              <WorkspaceForm endpoint={`/api/inbox/${thread.id}`} button="Record reply" fields={{ body: "text", classification: "text" }} reset>
                <label className="flex w-full flex-col gap-1.5">
                  <span className="text-caption-uppercase text-muted">Reply text</span>
                  <Textarea name="body" required maxLength={12_000} rows={4} />
                </label>
                <label className="flex w-full flex-col gap-1.5">
                  <span className="text-caption-uppercase text-muted">Classification</span>
                  <select name="classification" className={selectClassName}>
                    <option value="">Detect from reply</option>
                    {Object.entries(classifications).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                  </select>
                </label>
              </WorkspaceForm>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
