import type { OpportunityDraftView } from "@opportunity-os/core";
import Link from "next/link";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EvidenceFact } from "./research-panel";

export function DraftPanel({ draft, sendGateReady }: {
  draft: OpportunityDraftView;
  sendGateReady: boolean;
}) {
  return <Card>
    <CardHeader className="flex-row items-start justify-between gap-2">
      <div>
        <CardTitle>{draft.subject}</CardTitle>
        {draft.recipientEmail && <p className="mt-1 text-xs text-slate-600">To {draft.recipientEmail}</p>}
      </div>
      <Badge>{draft.status.replaceAll("_", " ")}</Badge>
    </CardHeader>
    <CardContent className="grid gap-3">
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{draft.bodyText}</p>
      {draft.claims.length > 0 && <details>
        <summary className="cursor-pointer text-sm text-teal-700">Draft claim evidence</summary>
        <ul className="mt-2 grid gap-2">{draft.claims.map((claim) => <EvidenceFact key={claim.evidence_id} fact={claim} />)}</ul>
      </details>}
      {draft.status === "draft" && sendGateReady && (
        <WorkspaceForm endpoint={`/api/drafts/${draft.id}/approve`} button="Approve draft" extra={{ draftVersion: draft.draftVersion }} />
      )}
      {draft.status === "approved" && sendGateReady && (
        <WorkspaceForm endpoint={`/api/drafts/${draft.id}/deliver`} button="Deliver with mock mail" />
      )}
      {(draft.status === "sent" || draft.status === "bounced") && (
        <div className="flex flex-wrap gap-3 text-sm">
          <Link className="text-teal-700 underline" href="/inbox">Open inbox</Link>
          <Link className="text-teal-700 underline" href="/sequences">Manage follow-ups</Link>
        </div>
      )}
    </CardContent>
  </Card>;
}
