import { readInbox } from "@opportunity-os/core";
import Link from "next/link";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Inbox</h1>
        <p className="mt-1 text-sm text-slate-600">Record a reply to stop the sequence and cancel its follow-up reminders.</p>
      </header>
      {conversations.length === 0 && <Card><CardContent className="py-6 text-sm text-slate-600">
        Conversations appear here after delivery. <Link href="/pipeline" className="text-teal-700 underline">Open your pipeline</Link>
      </CardContent></Card>}
      {conversations.map((thread) => (
        <Card key={thread.threadId}>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>{thread.subject}</CardTitle>
              <p className="mt-1 text-xs text-slate-600">
                {thread.personName} · <Link className="text-teal-700 underline" href={`/opportunities/${thread.opportunityId}`}>{thread.opportunityTitle}</Link>
              </p>
            </div>
            <Badge variant={thread.provider === "mock" ? "mock" : "default"}>{thread.provider === "mock" ? "Mock delivery" : thread.provider}</Badge>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div>
              <h2 className="mb-2 text-sm font-medium text-slate-800">Recorded replies</h2>
              {replies.filter(({ threadId }) => threadId === thread.threadId).map((reply) => (
                <div key={reply.id} className="mb-2 flex items-center gap-2 text-xs text-slate-600">
                  <Badge>{classifications[reply.classification]}</Badge>
                  <time dateTime={reply.receivedAt.toISOString()}>{reply.receivedAt.toLocaleDateString("en", { dateStyle: "medium" })}</time>
                </div>
              ))}
              {!replies.some(({ threadId }) => threadId === thread.threadId) && <p className="text-sm text-slate-600">No replies recorded.</p>}
            </div>
            <WorkspaceForm endpoint={`/api/inbox/${thread.id}`} button="Record reply" fields={{ body: "text", classification: "text" }} reset>
              <label className="w-full text-sm font-medium text-slate-800">
                Reply text
                <textarea name="body" required maxLength={12_000} rows={4} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm" />
              </label>
              <label className="text-sm font-medium text-slate-800">
                Classification{" "}
                <select name="classification" className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
                  <option value="">Detect from reply</option>
                  {Object.entries(classifications).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                </select>
              </label>
            </WorkspaceForm>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
