import type { DossierFact, PersonDossier } from "@opportunity-os/db/schema";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";

export function externalSource(value?: string | null) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password
      ? parsed.href : null;
  } catch {
    return null;
  }
}

export function EvidenceFact({ fact }: { fact: DossierFact }) {
  const href = externalSource(fact.source_url);
  return <li className="rounded-md border border-hairline bg-canvas-soft px-3 py-2.5">
    <p className="text-body-sm text-ink">{fact.claim}</p>
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-body">
      {href ? <a href={href} target="_blank" rel="noreferrer" className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">Source</a> : "Local source"}
      <span aria-hidden className="text-hairline-strong">·</span>
      <span className="text-caption-uppercase text-muted">{fact.provenance.replaceAll("_", " ")}</span>
      <span aria-hidden className="text-hairline-strong">·</span>
      <span className="font-mono text-code">{Math.round(fact.confidence * 100)}% confidence</span>
    </p>
    <details className="mt-1.5">
      <summary className="cursor-pointer text-caption text-muted transition-colors hover:text-ink">Provenance</summary>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-caption">
        <dt className="text-muted">Evidence ID</dt>
        <dd className="break-all font-mono text-code text-ink">{fact.evidence_id}</dd>
        <dt className="text-muted">Retrieved</dt>
        <dd className="font-mono text-code text-body"><time dateTime={fact.retrieved_at}>{new Date(fact.retrieved_at).toLocaleDateString("en")}</time></dd>
        <dt className="text-muted">Expires</dt>
        <dd className="font-mono text-code text-body"><time dateTime={fact.expires_at}>{new Date(fact.expires_at).toLocaleDateString("en")}</time></dd>
      </dl>
    </details>
  </li>;
}

export function ResearchForm({ opportunityId, candidate }: {
  opportunityId: string;
  candidate?: { personId: string; fullName: string; title: string | null; sourceUrl: string } | null;
}) {
  const hook = candidate?.title
    ? `${candidate.fullName} is listed as ${candidate.title} in a public company source.`
    : "";
  return <Card>
    <CardHeader>
      <CardTitle>Add contact research</CardTitle>
      <p className="text-caption text-muted">Every fact needs a public source. Missing attributes stay in Unknown.</p>
    </CardHeader>
    <CardContent>
      <WorkspaceForm endpoint={`/api/opportunities/${opportunityId}/research`} button="Save dossier" reset
        fields={{ personId: "text", fullName: "text", title: "text", email: "text", emailVerified: "boolean", sourceUrl: "text", hook: "text",
          identityConfirmed: "boolean", publicEvidenceAttested: "boolean" }}>
        {candidate && <>
          <input type="hidden" name="personId" value={candidate.personId} />
          <p className="w-full rounded-md border border-hairline bg-canvas-soft px-3 py-2 text-caption text-ink">
            Prefilled from people search. Verify the public source and replace the role summary with a specific professional hook.
          </p>
        </>}
        <div className="grid w-full gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-caption-uppercase text-muted">Contact name</span>
            <Input name="fullName" required maxLength={160} defaultValue={candidate?.fullName ?? ""} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption-uppercase text-muted">Professional title</span>
            <Input name="title" maxLength={180} defaultValue={candidate?.title ?? ""} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption-uppercase text-muted">Work email</span>
            <Input name="email" type="email" maxLength={254} className="font-mono text-code" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption-uppercase text-muted">Evidence URL</span>
            <Input name="sourceUrl" type="url" required maxLength={2048}
              defaultValue={candidate?.sourceUrl ?? ""} className="font-mono text-code" />
          </label>
        </div>
        <label className="flex items-start gap-2 text-body-sm text-body">
          <input name="emailVerified" type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" />
          I verified this address belongs to this person.
        </label>
        <label className="flex w-full flex-col gap-1.5">
          <span className="text-caption-uppercase text-muted">Evidence-backed professional fact</span>
          <Textarea name="hook" required maxLength={250} rows={3} defaultValue={hook} />
        </label>
        <label className="flex items-start gap-2 text-body-sm text-body">
          <input name="identityConfirmed" type="checkbox" required className="mt-0.5 h-4 w-4 accent-primary" />
          I confirmed this is the person I intend to contact about this opportunity.
        </label>
        <label className="flex items-start gap-2 text-body-sm text-body">
          <input name="publicEvidenceAttested" type="checkbox" required className="mt-0.5 h-4 w-4 accent-primary" />
          I checked this fact against the public professional source.
        </label>
      </WorkspaceForm>
    </CardContent>
  </Card>;
}

const dossierStageTone = {
  grep: "bg-timeline-grep text-ink",
  read: "bg-timeline-read text-ink",
  done: "bg-timeline-done text-on-primary",
  idle: "border border-hairline bg-canvas-soft text-muted-soft"
} as const;

function DossierTimeline({ hasEvidence, ready }: { hasEvidence: boolean; ready: boolean }) {
  const stages = [
    { label: "Research", className: dossierStageTone.grep },
    { label: "Evidence", className: hasEvidence ? dossierStageTone.read : dossierStageTone.idle },
    { label: "Send gate", className: ready ? dossierStageTone.done : dossierStageTone.idle }
  ];
  return <ol aria-label="Dossier progress" className="flex flex-wrap items-center gap-1.5">
    {stages.map((stage) => <li key={stage.label}>
      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-caption-uppercase uppercase ${stage.className}`}>
        {stage.label}
      </span>
    </li>)}
  </ol>;
}

export function DossierPanel({ dossier, id, version, opportunityId, sendGate }: {
  dossier: PersonDossier;
  id: string;
  version: number;
  opportunityId: string;
  sendGate: { ready: boolean; blockers: string[] };
}) {
  const { ready, blockers } = sendGate;
  return <Card>
    <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-caption-uppercase text-muted">Contact dossier</p>
        <CardTitle className="mt-1 text-title-md">{dossier.identity.full_name}</CardTitle>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-caption text-body">
          <span>{[dossier.current_role.title, dossier.current_role.company].filter(Boolean).join(" · ")}</span>
          <span aria-hidden className="text-hairline-strong">·</span>
          <span className="font-mono text-code text-muted">v{version}</span>
        </p>
        <div className="mt-2">
          <DossierTimeline hasEvidence={dossier.known.length + dossier.inferred.length > 0} ready={ready} />
        </div>
      </div>
      <Badge variant={ready ? "active" : "degraded"}>{ready ? "Send gate ready" : "Send gate blocked"}</Badge>
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hairline bg-canvas-soft px-3 py-2">
        <span className="text-caption-uppercase text-muted">Completeness</span>
        <span className="font-mono text-code text-ink">{dossier.completeness}%</span>
      </div>
      {blockers.length > 0 && <ul className="list-inside list-disc text-body-sm text-body">
        {[...new Set(blockers)].map((blocker) => <li key={blocker}>{blocker}</li>)}
      </ul>}
      {dossier.contact_points.length > 0 && <ul className="grid gap-2">
        {dossier.contact_points.map((contact) => <li key={contact.value} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hairline bg-canvas-soft px-3 py-2">
          <span className="font-mono text-code text-ink">{contact.value}</span>
          <Badge>{contact.verification_status}</Badge>
        </li>)}
      </ul>}
      {dossier.known.length > 0 && <div>
        <h3 className="mb-2 flex items-center justify-between text-caption-uppercase text-muted">
          Known <span className="font-mono text-code">{dossier.known.length}</span>
        </h3>
        <ul className="grid gap-2">{dossier.known.map((fact) => <EvidenceFact key={`${fact.evidence_id}:${fact.claim}`} fact={fact} />)}</ul>
      </div>}
      {dossier.inferred.length > 0 && <div>
        <h3 className="mb-2 flex items-center justify-between text-caption-uppercase text-muted">
          Inferred <span className="font-mono text-code">{dossier.inferred.length}</span>
        </h3>
        <ul className="grid gap-2">{dossier.inferred.map((fact) => <EvidenceFact key={`${fact.evidence_id}:${fact.claim}`} fact={fact} />)}</ul>
      </div>}
      {dossier.unknown.length > 0 && <div>
        <h3 className="mb-2 flex items-center justify-between text-caption-uppercase text-muted">
          Unknown <span className="font-mono text-code">{dossier.unknown.length}</span>
        </h3>
        <ul className="grid gap-1.5">
          {dossier.unknown.map(({ field, note }) => <li key={field} className="flex flex-wrap items-baseline gap-x-2 text-caption text-body">
            <span className="font-mono text-code text-ink">{field.replaceAll("_", " ")}</span>
            <span aria-hidden className="text-hairline-strong">·</span>
            <span>{note}</span>
          </li>)}
        </ul>
      </div>}
      {ready && <div className="border-t border-hairline-soft pt-3">
        <WorkspaceForm endpoint={`/api/opportunities/${opportunityId}/drafts`} button="Create draft" extra={{ dossierId: id }} />
      </div>}
    </CardContent>
  </Card>;
}
