"use client";

import Link from "next/link";
import { type FormEvent } from "react";
import { Compass, FileUp, Link2, RefreshCw, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { asStringOrNull, importCount, readImportFields, useManualImport } from "@/lib/use-manual-import";
import { DiscoverySearch } from "./discovery-search";
import { OpportunityTable, type OpportunityListItem } from "./opportunity-table";

const linkClassName =
  "inline-flex h-10 items-center gap-1.5 rounded-md border border-hairline-strong bg-surface-card px-[17px] text-button text-ink transition-colors hover:bg-canvas-soft";
const labelClassName = "text-caption font-medium text-body";
const hintClassName = "text-caption leading-relaxed text-muted";
const countChipClassName =
  "inline-flex items-center rounded-full border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-code text-muted";

const feedbackClassName = (tone: "success" | "error") =>
  tone === "success"
    ? "rounded-md border border-semantic-success/30 bg-semantic-success/10 px-3 py-2 text-caption text-semantic-success"
    : "rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3 py-2 text-caption text-semantic-error";

function parseOpportunity(item: Record<string, unknown> & { id: string }): OpportunityListItem {
  return {
    id: item.id,
    title: asStringOrNull(item.title),
    canonicalUrl: asStringOrNull(item.canonicalUrl),
    source: asStringOrNull(item.source),
    companyName: asStringOrNull(item.companyName),
  };
}

function describeImport(payload: Record<string, unknown>): string {
  const { created, updated, unchanged } = payload;
  return `Import complete: ${importCount(created)} created, ${importCount(updated)} updated, ${importCount(unchanged)} unchanged.`;
}

export default function DiscoverPage() {
  const {
    items: opportunities, isLoadingList, listError, refreshList, submittingKind,
    singleFeedback: urlFeedback, setSingleFeedback: setUrlFeedback, submitSingle,
    csvFeedback, csvText, setCsvText, csvFileName, csvFileInputKey, handleCsvFileChange, handleCsvSubmit
  } = useManualImport({
    listUrl: "/api/opportunities",
    importUrl: "/api/opportunities/import",
    collection: "opportunities",
    parseItem: parseOpportunity,
    describeImport,
    csvKind: "csv",
    emptyCsvMessage: "Paste CSV text or choose a .csv file to import.",
    cache: "no-store"
  });

  async function handleUrlSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUrlFeedback(null);
    const form = event.currentTarget;
    const fields = readImportFields(form);
    if (!fields.url) {
      setUrlFeedback({ tone: "error", message: "Enter an opportunity URL to import." });
      return;
    }
    await submitSingle(form, { ...fields, kind: "url" });
  }

  const isSubmitting = submittingKind !== null;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Compass className="h-5 w-5 text-primary" aria-hidden />
            <h1 className="text-display-md text-ink">Discover</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-body-sm text-body">
            Search boards and the open web, then import postings by URL or CSV. Every saved
            opportunity keeps its source link for evidence.
          </p>
        </div>
        <Link href="/settings" className={linkClassName}>
          <Settings className="h-4 w-4" aria-hidden />
          Settings
        </Link>
      </header>

      <DiscoverySearch onCompleted={refreshList} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle id="url-import-heading" className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-primary" aria-hidden />
              Import by URL
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleUrlSubmit}
              noValidate
              aria-labelledby="url-import-heading"
              aria-busy={submittingKind === "single"}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor="opp-url" className={labelClassName}>
                  Opportunity URL <span aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <Input
                  id="opp-url"
                  name="url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={submittingKind === "single"}
                  placeholder="https://company.example/jobs/senior-designer"
                  aria-describedby="opp-url-hint"
                />
                <p id="opp-url-hint" className={hintClassName}>
                  Saves the posting link with tracking tags removed. The app makes no request to the link.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="opp-title" className={labelClassName}>
                    Title <span className="font-normal text-muted">(optional)</span>
                  </label>
                  <Input
                    id="opp-title"
                    name="title"
                    type="text"
                    autoComplete="off"
                    disabled={submittingKind === "single"}
                    placeholder="Senior Designer"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="opp-company" className={labelClassName}>
                    Company <span className="font-normal text-muted">(optional)</span>
                  </label>
                  <Input
                    id="opp-company"
                    name="company"
                    type="text"
                    autoComplete="organization"
                    disabled={submittingKind === "single"}
                    placeholder="Acme"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="opp-domain" className={labelClassName}>
                  Employer domain <span className="font-normal text-muted">(required for shared job boards)</span>
                </label>
                <Input
                  id="opp-domain"
                  name="domain"
                  placeholder="acme.example"
                  inputMode="url"
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={submittingKind === "single"}
                  aria-describedby="opp-domain-hint"
                />
                <p id="opp-domain-hint" className={hintClassName}>
                  For a Lever or Greenhouse posting, enter the domain of the hiring company’s own website.
                </p>
              </div>

              {urlFeedback !== null ? (
                <p
                  role={urlFeedback.tone === "error" ? "alert" : "status"}
                  className={feedbackClassName(urlFeedback.tone)}
                >
                  {urlFeedback.message}
                </p>
              ) : null}

              <div>
                <Button type="submit" disabled={isSubmitting}>
                  {submittingKind === "single" ? "Importing…" : "Import URL"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle id="csv-import-heading" className="flex items-center gap-2">
              <FileUp className="h-4 w-4 text-primary" aria-hidden />
              Import by CSV
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleCsvSubmit}
              noValidate
              aria-labelledby="csv-import-heading"
              aria-busy={submittingKind === "csv"}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor="opp-csv-file" className={labelClassName}>
                  CSV file <span className="font-normal text-muted">(optional)</span>
                </label>
                <Input
                  key={csvFileInputKey}
                  id="opp-csv-file"
                  name="csvFile"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={submittingKind === "csv"}
                  onChange={handleCsvFileChange}
                  aria-describedby="opp-csv-hint opp-csv-description-hint"
                />
                {csvFileName !== null ? (
                  <p className="font-mono text-code text-muted">Loaded: {csvFileName}</p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="opp-csv-text" className={labelClassName}>
                  CSV text <span aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <Textarea
                  id="opp-csv-text"
                  name="csvText"
                  required
                  disabled={submittingKind === "csv"}
                  value={csvText}
                  onChange={(event) => setCsvText(event.target.value)}
                  placeholder={"title,company,url\nSenior Designer,Acme,https://acme.example/jobs/42"}
                  className="min-h-48 font-mono text-code"
                  rows={8}
                  spellCheck={false}
                  aria-describedby="opp-csv-hint opp-csv-description-hint"
                />
                <p id="opp-csv-hint" className={hintClassName}>
                  Include a header row. Each posting needs a <span className="font-mono text-code">title</span> and
                  either a <span className="font-mono text-code">url</span> or a{" "}
                  <span className="font-mono text-code">domain</span>.
                  For shared job boards, include the employer’s website domain in the{" "}
                  <span className="font-mono text-code">domain</span> column.
                  Optional columns include <span className="font-mono text-code">company</span>,{" "}
                  <span className="font-mono text-code">type</span>,{" "}
                  <span className="font-mono text-code">location</span>,{" "}
                  <span className="font-mono text-code">external_id</span>, and{" "}
                  <span className="font-mono text-code">posted_at</span>.
                </p>
                <p id="opp-csv-description-hint" className={hintClassName}>
                  Leave <span className="font-mono text-code">description</span> cells empty. A raw job description
                  causes the whole CSV to be rejected.
                </p>
              </div>

              {csvFeedback !== null ? (
                <p
                  role={csvFeedback.tone === "error" ? "alert" : "status"}
                  className={feedbackClassName(csvFeedback.tone)}
                >
                  {csvFeedback.message}
                </p>
              ) : null}

              <div>
                <Button type="submit" disabled={isSubmitting}>
                  {submittingKind === "csv" ? "Importing…" : "Import CSV"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Saved opportunities</CardTitle>
            {!isLoadingList && listError === null ? (
              <span className={countChipClassName}>{opportunities.length} saved</span>
            ) : null}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refreshList}
            disabled={isLoadingList}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {isLoadingList ? "Refreshing…" : "Refresh"}
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {isLoadingList ? (
            <p role="status" className="px-5 py-12 text-center text-body-sm text-muted">
              Loading saved opportunities…
            </p>
          ) : listError !== null ? (
            <div className="flex flex-col items-center gap-3 px-5 py-12 text-center">
              <p role="alert" className="max-w-md text-body-sm text-semantic-error">
                {listError}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={refreshList}>
                Try again
              </Button>
            </div>
          ) : opportunities.length === 0 ? (
            <p className="px-5 py-12 text-center text-body-sm text-muted">
              No saved opportunities yet. Start a search or import a posting by URL or CSV.
            </p>
          ) : (
            <OpportunityTable label="Saved opportunities" opportunities={opportunities} showDetails />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
