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
    <CardHeader className="flex-row items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-caption-uppercase text-muted">Outreach draft</p>
        <CardTitle className="mt-1 text-title-md">{draft.subject}</CardTitle>
        {draft.recipientEmail && <p className="mt-1 font-mono text-code text-body">To {draft.recipientEmail}</p>}
      </div>
      <Badge>{draft.status.replaceAll("_", " ")}</Badge>
    </CardHeader>
    <CardContent className="grid gap-3">
      <div className="rounded-md border border-hairline bg-canvas-soft px-4 py-3">
        <p className="whitespace-pre-wrap text-body-sm leading-relaxed text-ink">{draft.bodyText}</p>
      </div>
      {draft.claims.length > 0 && <details>
        <summary className="cursor-pointer text-body-sm text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">
          Draft claim evidence
        </summary>
        <ul className="mt-2 grid gap-2">{draft.claims.map((claim) => <EvidenceFact key={claim.evidence_id} fact={claim} />)}</ul>
      </details>}
      {draft.status === "draft" && sendGateReady && (
        <WorkspaceForm endpoint={`/api/drafts/${draft.id}/approve`} button="Approve draft" extra={{ draftVersion: draft.draftVersion }} />
      )}
      {draft.status === "approved" && sendGateReady && (
        <WorkspaceForm endpoint={`/api/drafts/${draft.id}/deliver`} button="Deliver with mock mail" />
      )}
      {(draft.status === "sent" || draft.status === "bounced") && (
        <div className="flex flex-wrap gap-4 border-t border-hairline-soft pt-3 text-body-sm">
          <Link className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary" href="/inbox">Open inbox</Link>
          <Link className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary" href="/sequences">Manage follow-ups</Link>
        </div>
      )}
    </CardContent>
  </Card>;
}
