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

const selectClassName =
  "h-11 w-full rounded-md border border-hairline-strong bg-surface-card px-3 text-body-sm text-ink transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none";

function sourceHost(value?: string | null) {
  const href = externalSource(value);
  return href ? new URL(href).host : null;
}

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
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-caption text-muted">
            <Link href="/pipeline" className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">
              Pipeline
            </Link>
            <span aria-hidden className="text-hairline-strong">/</span>
            <span className="truncate">{view.company.name}</span>
          </nav>
          <h1 className="mt-2 max-w-3xl text-display-md text-ink">{view.opportunity.title}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-body">
            <span>{view.company.name}</span>
            {href && <>
              <span aria-hidden className="text-hairline-strong">·</span>
              <a href={href} target="_blank" rel="noreferrer" className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">
                Open listing
              </a>
              <span className="font-mono text-code text-muted">{sourceHost(view.opportunity.canonicalUrl)}</span>
            </>}
          </p>
        </div>
        {href && <div className="shrink-0"><WorkspaceForm endpoint={`/api/opportunities/${id.data}/watch`}
          button={watch?.enabled ? "Stop watching" : "Watch listing"} variant="secondary" extra={{ enabled: watch?.enabled ? "false" : "true" }} /></div>}
      </header>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        <section aria-label="Research and dossier" className="grid gap-4">
          {view.dossier && <DossierPanel dossier={view.dossier.dossier} id={view.dossier.id} version={view.dossier.version}
            opportunityId={id.data} sendGate={view.sendGate} />}
          <PeopleSearchPanel opportunityId={id.data} initialRunId={peopleRunId} />
          <ResearchForm opportunityId={id.data} candidate={candidate} />
        </section>

        <section aria-label="Fit and outreach" className="grid gap-4">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle>Opportunity fit</CardTitle>
              <Badge variant="mock">Deterministic score</Badge>
            </CardHeader>
            <CardContent className="grid gap-3">
              {score && <div className="grid gap-3">
                <div className="rounded-md border border-hairline bg-canvas-soft px-4 py-3">
                  <p className="text-caption-uppercase text-muted">Score</p>
                  <p className="mt-1 text-body-sm text-body">
                    Fit score{" "}
                    <span className="font-mono text-code text-ink">{Math.round(score.totalScore)}/100</span>
                    <span aria-hidden className="mx-2 text-hairline-strong">·</span>
                    Evidence coverage{" "}
                    <span className="font-mono text-code text-ink">{Math.round(score.confidence * 100)}%</span>
                  </p>
                </div>
                {score.riskFlags.length > 0 && <ul className="list-inside list-disc text-body-sm text-body">
                  {score.riskFlags.map((risk) => <li key={risk}>{risk}</li>)}
                </ul>}
                {score.reasons.length > 0 && <ul className="grid gap-2">
                  {score.reasons.map((reason) => <EvidenceFact key={reason.evidence_id} fact={reason} />)}
                </ul>}
              </div>}
              {targets.length > 0 ? (
                <WorkspaceForm endpoint={`/api/opportunities/${id.data}/score`} button="Score opportunity" variant="secondary" fields={{ targetProfileId: "text" }}>
                  <label className="flex w-full flex-col gap-1.5">
                    <span className="text-caption-uppercase text-muted">Target profile</span>
                    <select className={selectClassName} name="targetProfileId" required>
                      {targets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
                    </select>
                  </label>
                </WorkspaceForm>
              ) : <Link href="/settings" className="text-body-sm text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">
                Create a target profile to score this opportunity
              </Link>}
              <div className="flex flex-wrap gap-2 border-t border-hairline-soft pt-3">
                <WorkspaceForm endpoint={`/api/opportunities/${id.data}/feedback`} button="Interested" extra={{ action: "interested" }} />
                <WorkspaceForm endpoint={`/api/opportunities/${id.data}/feedback`} button="Poor fit" variant="secondary" extra={{ action: "bad_fit" }} />
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-title-md text-ink">Outreach drafts</h2>
              <Badge variant="mock">Mock mail</Badge>
            </div>
            {drafts.map((draft) => <DraftPanel key={draft.id} draft={draft}
              sendGateReady={view.sendGate.ready && view.dossier?.id === draft.dossierId} />)}
            {!drafts.length && <Card><CardContent className="py-6 text-body-sm text-body">
              Create a draft once the contact dossier passes its send gate.
            </CardContent></Card>}
          </div>

          {view.evidence.length > 0 && <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle>Source evidence</CardTitle>
              <span className="font-mono text-code text-muted">{view.evidence.length} records</span>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-hairline-soft">
                {view.evidence.slice(0, 10).map((item) => {
                  const source = externalSource(item.sourceUrl);
                  const host = sourceHost(item.sourceUrl);
                  return <li key={item.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="text-body-sm font-medium text-ink">
                        {source ? <a href={source} target="_blank" rel="noreferrer" className="underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary">{item.title}</a> : item.title}
                      </span>
                      {host && <span className="font-mono text-code text-muted">{host}</span>}
                    </div>
                    <p className="text-caption text-body">{item.claimSummary}</p>
                    <span className="w-fit font-mono text-code text-muted" title={item.id}>{item.id.slice(0, 8)}</span>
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
