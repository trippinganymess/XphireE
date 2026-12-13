import type { DossierFact, PersonDossier } from "@opportunity-os/db/schema";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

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
  return <li className="rounded-md border border-slate-200 p-2 text-sm">
    <p className="text-slate-900">{fact.claim}</p>
    <p className="mt-1 text-xs text-slate-600">
      {href ? <a href={href} target="_blank" rel="noreferrer" className="text-teal-700 underline">Source</a> : "Local source"}
      {" · "}{fact.provenance.replaceAll("_", " ")} · {Math.round(fact.confidence * 100)}% confidence
    </p>
    <details className="mt-1 text-xs text-slate-600">
      <summary className="cursor-pointer">Provenance</summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
        <dt>Evidence ID</dt><dd className="break-all">{fact.evidence_id}</dd>
        <dt>Retrieved</dt><dd><time dateTime={fact.retrieved_at}>{new Date(fact.retrieved_at).toLocaleDateString("en")}</time></dd>
        <dt>Expires</dt><dd><time dateTime={fact.expires_at}>{new Date(fact.expires_at).toLocaleDateString("en")}</time></dd>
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
    <CardHeader><CardTitle>Add contact research</CardTitle></CardHeader>
    <CardContent>
      <WorkspaceForm endpoint={`/api/opportunities/${opportunityId}/research`} button="Save dossier" reset
        fields={{ personId: "text", fullName: "text", title: "text", email: "text", emailVerified: "boolean", sourceUrl: "text", hook: "text",
          identityConfirmed: "boolean", publicEvidenceAttested: "boolean" }}>
        {candidate && <>
          <input type="hidden" name="personId" value={candidate.personId} />
          <p className="w-full rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
            Prefilled from people search. Verify the public source and replace the role summary with a specific professional hook.
          </p>
        </>}
        <div className="grid w-full gap-2 sm:grid-cols-2">
          <label className="text-xs font-medium text-slate-800">Contact name
            <Input name="fullName" required maxLength={160} defaultValue={candidate?.fullName ?? ""} className="mt-1" />
          </label>
          <label className="text-xs font-medium text-slate-800">Professional title
            <Input name="title" maxLength={180} defaultValue={candidate?.title ?? ""} className="mt-1" />
          </label>
          <label className="text-xs font-medium text-slate-800">Work email
            <Input name="email" type="email" maxLength={254} className="mt-1" />
          </label>
          <label className="text-xs font-medium text-slate-800">Evidence URL
            <Input name="sourceUrl" type="url" required maxLength={2048}
              defaultValue={candidate?.sourceUrl ?? ""} className="mt-1" />
          </label>
        </div>
        <label className="text-xs text-slate-700">
          <input name="emailVerified" type="checkbox" className="mr-2" />
          I verified this address belongs to this person.
        </label>
        <label className="w-full text-xs font-medium text-slate-800">Evidence-backed professional fact
          <textarea name="hook" required maxLength={250} rows={3} defaultValue={hook}
            className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm" />
        </label>
        <label className="text-xs text-slate-700">
          <input name="identityConfirmed" type="checkbox" required className="mr-2" />
          I confirmed this is the person I intend to contact about this opportunity.
        </label>
        <label className="text-xs text-slate-700">
          <input name="publicEvidenceAttested" type="checkbox" required className="mr-2" />
          I checked this fact against the public professional source.
        </label>
      </WorkspaceForm>
    </CardContent>
  </Card>;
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
    <CardHeader className="flex-row items-start justify-between gap-2">
      <div>
        <CardTitle>{dossier.identity.full_name}</CardTitle>
        <p className="mt-1 text-xs text-slate-600">
          {[dossier.current_role.title, dossier.current_role.company, `Dossier v${version}`].filter(Boolean).join(" · ")}
        </p>
      </div>
      <Badge variant={ready ? "active" : "degraded"}>{ready ? "Send gate ready" : "Send gate blocked"}</Badge>
    </CardHeader>
    <CardContent className="flex flex-col gap-3">
      <p className="text-xs text-slate-600">Completeness {dossier.completeness}%</p>
      {blockers.length > 0 && <ul className="list-inside list-disc text-sm text-slate-700">
        {[...new Set(blockers)].map((blocker) => <li key={blocker}>{blocker}</li>)}
      </ul>}
      {dossier.contact_points.length > 0 && <ul className="text-sm text-slate-800">
        {dossier.contact_points.map((contact) => <li key={contact.value}>{contact.value} <Badge>{contact.verification_status}</Badge></li>)}
      </ul>}
      {dossier.known.length > 0 && <div>
        <h3 className="mb-1 text-sm font-medium">Known</h3>
        <ul className="grid gap-2">{dossier.known.map((fact) => <EvidenceFact key={`${fact.evidence_id}:${fact.claim}`} fact={fact} />)}</ul>
      </div>}
      {dossier.inferred.length > 0 && <div>
        <h3 className="mb-1 text-sm font-medium">Inferred</h3>
        <ul className="grid gap-2">{dossier.inferred.map((fact) => <EvidenceFact key={`${fact.evidence_id}:${fact.claim}`} fact={fact} />)}</ul>
      </div>}
      {dossier.unknown.length > 0 && <div>
        <h3 className="mb-1 text-sm font-medium">Unknown</h3>
        <ul className="list-inside list-disc text-xs text-slate-600">
          {dossier.unknown.map(({ field, note }) => <li key={field}>{field.replaceAll("_", " ")} · {note}</li>)}
        </ul>
      </div>}
      {ready && <WorkspaceForm endpoint={`/api/opportunities/${opportunityId}/drafts`} button="Create draft" extra={{ dossierId: id }} />}
    </CardContent>
  </Card>;
}
