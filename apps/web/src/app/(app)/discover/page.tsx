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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";

interface OpportunityListItem {
  id: string;
  title: string | null;
  canonicalUrl: string | null;
  source: string | null;
  companyName: string | null;
}

interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
}

type Feedback = { tone: "success" | "error"; message: string } | null;
type ImportKind = "url" | "csv";

const LIST_COLUMNS = ["Title", "Company", "Source", "URL"] as const;

const linkClassName =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50";

const feedbackClassName = (tone: "success" | "error") =>
  tone === "success"
    ? "rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
    : "rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800";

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

function formatSource(source: string | null): string {
  if (source === null) return "—";
  if (source === "manual_url") return "Manual URL";
  if (source === "csv_import") return "CSV import";
  return source.replace(/_/g, " ");
}

function safeHttpUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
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

  const loadOpportunities = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingList(true);
    setListError(null);
    try {
      const response = await fetch("/api/opportunities", {
        headers: { Accept: "application/json" },
        signal,
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(
          readErrorMessage(payload, `Could not load opportunities (${response.status}).`),
        );
      }
      setOpportunities(parseOpportunities(payload));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setListError(
        error instanceof Error ? error.message : "Could not load opportunities. Please try again.",
      );
    } finally {
      if (!signal?.aborted) setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    listRequestRef.current = controller;
    void loadOpportunities(controller.signal);
    return () => controller.abort();
  }, [loadOpportunities]);

  function refreshList() {
    listRequestRef.current?.abort();
    const controller = new AbortController();
    listRequestRef.current = controller;
    void loadOpportunities(controller.signal);
  }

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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Discover</h1>
            <Badge variant="active">Manual import — Phase 1</Badge>
            <Badge variant="mock">Automatic discovery in Phase 2</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Add opportunities yourself by URL or CSV. Automatic discovery over
            ATS boards and web search arrives in Phase 2 — until then, this page
            never fetches the URLs you paste; it only saves them for later
            phases.
          </p>
        </div>
        <Link href="/settings" className={linkClassName}>
          <Settings className="h-3.5 w-3.5" aria-hidden />
          Settings
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle id="url-import-heading" className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-teal-700" aria-hidden />
              Import by URL
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleUrlSubmit}
              noValidate
              aria-labelledby="url-import-heading"
              aria-busy={submittingKind === "url"}
              className="flex flex-col gap-3"
            >
              <div className="flex flex-col gap-1">
                <label htmlFor="opp-url" className="text-xs font-medium text-slate-700">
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
                <p id="opp-url-hint" className="text-[11px] leading-relaxed text-slate-500">
                  Saves the posting link with tracking tags removed. The app makes no request to the link.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="opp-title" className="text-xs font-medium text-slate-700">
                    Title <span className="font-normal text-slate-500">(optional)</span>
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
                <div className="flex flex-col gap-1">
                  <label htmlFor="opp-company" className="text-xs font-medium text-slate-700">
                    Company <span className="font-normal text-slate-500">(optional)</span>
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

              <div className="flex flex-col gap-1">
                <label htmlFor="opp-domain" className="text-xs font-medium text-slate-700">
                  Employer domain <span className="font-normal text-slate-500">(required for shared job boards)</span>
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
                <p id="opp-domain-hint" className="text-[11px] text-slate-500">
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
              <FileUp className="h-4 w-4 text-teal-700" aria-hidden />
              Import by CSV
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleCsvSubmit}
              noValidate
              aria-labelledby="csv-import-heading"
              aria-busy={submittingKind === "csv"}
              className="flex flex-col gap-3"
            >
              <div className="flex flex-col gap-1">
                <label htmlFor="opp-csv-file" className="text-xs font-medium text-slate-700">
                  CSV file <span className="font-normal text-slate-500">(optional)</span>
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
                  <p className="text-[11px] text-slate-500">Loaded: {csvFileName}</p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="opp-csv-text" className="text-xs font-medium text-slate-700">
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
                  className="font-mono text-xs"
                  rows={8}
                  spellCheck={false}
                  aria-describedby="opp-csv-hint opp-csv-description-hint"
                />
                <p id="opp-csv-hint" className="text-[11px] leading-relaxed text-slate-500">
                  Include a header row. Each posting needs a <span className="font-mono">title</span> and
                  either a <span className="font-mono">url</span> or a <span className="font-mono">domain</span>.
                  For shared job boards, include the employer’s website domain in the <span className="font-mono">domain</span> column.
                  Optional columns include <span className="font-mono">company</span>,{" "}
                  <span className="font-mono">type</span>,{" "}
                  <span className="font-mono">location</span>,{" "}
                  <span className="font-mono">external_id</span>, and{" "}
                  <span className="font-mono">posted_at</span>.
                </p>
                <p id="opp-csv-description-hint" className="text-[11px] leading-relaxed text-slate-500">
                  Leave <span className="font-mono">description</span> cells empty. A raw job description
                  causes the whole CSV to be rejected until Phase 2 quarantine is available.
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
            <CardTitle>Imported opportunities</CardTitle>
            {!isLoadingList && listError === null ? (
              <Badge>{opportunities.length} imported</Badge>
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
            <p role="status" className="px-4 py-10 text-center text-sm text-slate-500">
              Loading imported opportunities…
            </p>
          ) : listError !== null ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <p role="alert" className="max-w-md text-sm text-rose-700">
                {listError}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={refreshList}>
                Try again
              </Button>
            </div>
          ) : opportunities.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-slate-500">
              No opportunities imported yet. Import a URL or paste CSV above —
              what you add will appear here.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    {LIST_COLUMNS.map((column) => (
                      <th key={column} scope="col" className="px-3 py-2 font-semibold">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {opportunities.map((opportunity) => {
                    const href = safeHttpUrl(opportunity.canonicalUrl);
                    return (
                      <tr key={opportunity.id} className="border-b border-slate-100 align-top">
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {opportunity.title ?? "Untitled opportunity"}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{opportunity.companyName ?? "—"}</td>
                        <td className="px-3 py-2 text-slate-700">{formatSource(opportunity.source)}</td>
                        <td className="max-w-64 break-all px-3 py-2">
                          {href !== null ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="text-teal-700 underline hover:text-teal-800"
                            >
                              {href}
                            </a>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <p className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-600">
        Automatic discovery — searching ATS boards and the web, then extracting
        and de-duplicating postings for you — is Phase 2. In Phase 1, import is
        manual only, and re-importing the same posting reports as updated or
        unchanged rather than creating a duplicate.
      </p>
    </div>
  );
}
