import {
  listOpportunityDrafts, listTargetProfiles, OpportunityResearchError, readOpportunityResearch, readOpportunityScore,
  readOpportunityWatch, readPersonResearchPrefill,
} from "@opportunity-os/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspaceActor } from "@/lib/workspace";
import { DraftPanel } from "./draft-panel";
import { PeopleSearchPanel } from "./people-search-panel";
import { DossierPanel, EvidenceFact, externalSource, ResearchForm } from "./research-panel";

export default async function OpportunityPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const query = await searchParams;
  const actor = await requireWorkspaceActor();
  const view = await readOpportunityResearch(actor, id.data).catch((error: unknown) => {
    if (error instanceof OpportunityResearchError && error.status === 404) notFound();
    throw error;
  });
  const [drafts, targets, score, watch] = await Promise.all([
    listOpportunityDrafts(actor, id.data), listTargetProfiles(actor), readOpportunityScore(actor, id.data),
    readOpportunityWatch(actor, id.data),
  ]);
  const selectedPerson = typeof query.person === "string" ? query.person : undefined;
  const peopleRunId = typeof query.peopleRun === "string" ? query.peopleRun : undefined;
  const candidate = selectedPerson
    ? await readPersonResearchPrefill(actor, id.data, selectedPerson, peopleRunId).catch(() => null)
    : null;
  const href = externalSource(view.opportunity.canonicalUrl);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/pipeline" className="text-sm text-teal-700 underline">Pipeline</Link>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-900">{view.opportunity.title}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {view.company.name} {href && <>· <a href={href} target="_blank" rel="noreferrer" className="text-teal-700 underline">Open listing</a></>}
          </p>
        </div>
        {href && <WorkspaceForm endpoint={`/api/opportunities/${id.data}/watch`}
          button={watch?.enabled ? "Stop watching" : "Watch listing"} extra={{ enabled: watch?.enabled ? "false" : "true" }} />}
      </header>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section aria-label="Research and dossier" className="grid gap-4">
          {view.dossier && <DossierPanel dossier={view.dossier.dossier} id={view.dossier.id} version={view.dossier.version}
            opportunityId={id.data} sendGate={view.sendGate} />}
          <PeopleSearchPanel opportunityId={id.data} initialRunId={peopleRunId} />
          <ResearchForm opportunityId={id.data} candidate={candidate} />
        </section>
        <section aria-label="Fit and outreach" className="grid gap-4">
          <Card>
            <CardHeader><CardTitle>Opportunity fit</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              {score && <div className="grid gap-2">
                <p className="text-sm text-slate-800">Fit score {Math.round(score.totalScore)}/100 · Evidence coverage {Math.round(score.confidence * 100)}%</p>
                {score.riskFlags.length > 0 && <ul className="list-inside list-disc text-sm text-slate-700">
                  {score.riskFlags.map((risk) => <li key={risk}>{risk}</li>)}
                </ul>}
                {score.reasons.length > 0 && <ul className="grid gap-2">
                  {score.reasons.map((reason) => <EvidenceFact key={reason.evidence_id} fact={reason} />)}
                </ul>}
              </div>}
              {targets.length > 0 ? (
                <WorkspaceForm endpoint={`/api/opportunities/${id.data}/score`} button="Score opportunity" fields={{ targetProfileId: "text" }}>
                  <label className="text-sm font-medium text-slate-800">
                    Target profile{" "}
                    <select className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm" name="targetProfileId" required>
                      {targets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
                    </select>
                  </label>
                </WorkspaceForm>
              ) : <Link href="/settings" className="text-sm text-teal-700 underline">Create a target profile to score this opportunity</Link>}
              <div className="flex flex-wrap gap-2">
                <WorkspaceForm endpoint={`/api/opportunities/${id.data}/feedback`} button="Interested" extra={{ action: "interested" }} />
                <WorkspaceForm endpoint={`/api/opportunities/${id.data}/feedback`} button="Poor fit" extra={{ action: "bad_fit" }} />
              </div>
            </CardContent>
          </Card>
          <div className="grid gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Outreach drafts <Badge variant="mock">Mock mail</Badge></h2>
            {drafts.map((draft) => <DraftPanel key={draft.id} draft={draft}
              sendGateReady={view.sendGate.ready && view.dossier?.id === draft.dossierId} />)}
            {!drafts.length && <p className="text-sm text-slate-600">Create a draft once the contact dossier passes its send gate.</p>}
          </div>
          {view.evidence.length > 0 && <Card>
            <CardHeader><CardTitle>Source evidence</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y divide-slate-100">
                {view.evidence.slice(0, 10).map((item) => {
                  const source = externalSource(item.sourceUrl);
                  return <li key={item.id} className="py-2 text-sm text-slate-800">
                    {source ? <a href={source} target="_blank" rel="noreferrer" className="text-teal-700 underline">{item.title}</a> : item.title}
                    <p className="mt-1 text-xs text-slate-600">{item.claimSummary}</p>
                  </li>;
                })}
              </ul>
            </CardContent>
          </Card>}
        </section>
      </div>
    </div>
  );
}
