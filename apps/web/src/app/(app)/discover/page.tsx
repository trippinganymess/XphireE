"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { Compass, FileUp, Link2, RefreshCw, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { DiscoverySearch } from "./discovery-search";
import { OpportunityTable, type OpportunityListItem } from "./opportunity-table";

interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
}

type Feedback = { tone: "success" | "error"; message: string } | null;
type ImportKind = "url" | "csv";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload) && typeof payload.error === "string" && payload.error.trim() !== "") {
    return payload.error;
  }
  return fallback;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function parseOpportunities(payload: unknown): OpportunityListItem[] {
  if (!isRecord(payload) || !Array.isArray(payload.opportunities)) {
    throw new Error("Unexpected response from the server while loading opportunities.");
  }
  return payload.opportunities
    .filter((item): item is Record<string, unknown> => isRecord(item) && typeof item.id === "string")
    .map((item) => ({
      id: item.id as string,
      title: asStringOrNull(item.title),
      canonicalUrl: asStringOrNull(item.canonicalUrl),
      source: asStringOrNull(item.source),
      companyName: asStringOrNull(item.companyName),
    }));
}

function parseImportResult(payload: unknown): ImportResult {
  if (!isRecord(payload)) {
    throw new Error("Unexpected response from the server after import.");
  }
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return {
    created: count(payload.created),
    updated: count(payload.updated),
    unchanged: count(payload.unchanged),
  };
}

function describeResult(result: ImportResult): string {
  return `Import complete: ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged.`;
}

async function postImport(body: Record<string, string>): Promise<ImportResult> {
  const response = await fetch("/api/opportunities/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    throw new Error(readErrorMessage(payload, `Import failed (${response.status}). Please try again.`));
  }
  return parseImportResult(payload);
}

export default function DiscoverPage() {
  const [opportunities, setOpportunities] = useState<OpportunityListItem[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [domain, setDomain] = useState("");
  const [urlFeedback, setUrlFeedback] = useState<Feedback>(null);

  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvFeedback, setCsvFeedback] = useState<Feedback>(null);
  const [csvFileInputKey, setCsvFileInputKey] = useState(0);

  const [submittingKind, setSubmittingKind] = useState<ImportKind | null>(null);
  const listRequestRef = useRef<AbortController | null>(null);

  const refreshList = useCallback(async () => {
    listRequestRef.current?.abort();
    const controller = new AbortController();
    listRequestRef.current = controller;
    const { signal } = controller;
    setIsLoadingList(true);
    setListError(null);
    try {
      const response = await fetch("/api/opportunities", {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal,
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(
          readErrorMessage(payload, `Could not load opportunities (${response.status}).`),
        );
      }
      if (!signal.aborted) setOpportunities(parseOpportunities(payload));
    } catch (error) {
      if (signal.aborted) return;
      setListError(
        error instanceof Error ? error.message : "Could not load opportunities. Please try again.",
      );
    } finally {
      if (!signal.aborted) setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
    return () => listRequestRef.current?.abort();
  }, [refreshList]);

  async function handleUrlSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUrlFeedback(null);
    const trimmedUrl = url.trim();
    if (trimmedUrl === "") {
      setUrlFeedback({ tone: "error", message: "Enter an opportunity URL to import." });
      return;
    }
    const body: Record<string, string> = { kind: "url", url: trimmedUrl };
    if (title.trim() !== "") body.title = title.trim();
    if (company.trim() !== "") body.company = company.trim();
    if (domain.trim() !== "") body.domain = domain.trim();

    setSubmittingKind("url");
    try {
      const result = await postImport(body);
      setUrlFeedback({ tone: "success", message: describeResult(result) });
      setUrl("");
      setTitle("");
      setCompany("");
      setDomain("");
      refreshList();
    } catch (error) {
      setUrlFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "Import failed. Please try again.",
      });
    } finally {
      setSubmittingKind(null);
    }
  }

  async function handleCsvFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setCsvFeedback(null);
    try {
      setCsvText(await file.text());
      setCsvFileName(file.name);
    } catch {
      setCsvFileName(null);
      setCsvFeedback({ tone: "error", message: "Could not read that file. Paste the CSV text instead." });
    }
  }

  async function handleCsvSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCsvFeedback(null);
    if (csvText.trim() === "") {
      setCsvFeedback({
        tone: "error",
        message: "Paste CSV text or choose a .csv file to import.",
      });
      return;
    }

    setSubmittingKind("csv");
    try {
      const result = await postImport({ kind: "csv", csvText });
      setCsvFeedback({ tone: "success", message: describeResult(result) });
      setCsvText("");
      setCsvFileName(null);
      setCsvFileInputKey((key) => key + 1);
      refreshList();
    } catch (error) {
      setCsvFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "Import failed. Please try again.",
      });
    } finally {
      setSubmittingKind(null);
    }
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
              aria-busy={submittingKind === "url"}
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
                  disabled={submittingKind === "url"}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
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
                    disabled={submittingKind === "url"}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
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
                    disabled={submittingKind === "url"}
                    value={company}
                    onChange={(event) => setCompany(event.target.value)}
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
                  value={domain}
                  onChange={(event) => setDomain(event.target.value)}
                  disabled={submittingKind === "url"}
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
                  {submittingKind === "url" ? "Importing…" : "Import URL"}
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
