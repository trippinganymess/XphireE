"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { FileUp, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";

interface LinkedInContact {
  id: string;
  fullName: string | null;
  title: string | null;
  linkedinUrl: string | null;
}

interface ImportResult {
  imported: number;
  skipped: number;
}

type Feedback = { tone: "success" | "error"; message: string } | null;
type ImportKind = "profile" | "connections_csv";

interface ProfileFieldErrors {
  url?: string;
  fullName?: string;
}

const LIST_COLUMNS = ["Person", "Title", "LinkedIn profile"] as const;

const labelClassName = "text-caption font-medium text-body";
const hintClassName = "text-caption leading-relaxed text-muted";
const fieldErrorClassName = "text-caption text-semantic-error";

const feedbackClassName = (tone: "success" | "error") =>
  tone === "success"
    ? "rounded-md border border-semantic-success/30 bg-semantic-success/10 px-3 py-2 text-caption text-semantic-success"
    : "rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3 py-2 text-caption text-semantic-error";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readErrorMessage(payload: unknown, fallback: string): string {
  if (
    isRecord(payload) &&
    typeof payload.error === "string" &&
    payload.error.trim() !== ""
  ) {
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

function parseContacts(payload: unknown): LinkedInContact[] {
  if (!isRecord(payload) || !Array.isArray(payload.contacts)) {
    throw new Error("Unexpected response from the server while loading contacts.");
  }
  return payload.contacts
    .filter((item): item is Record<string, unknown> => isRecord(item) && typeof item.id === "string")
    .map((item) => ({
      id: item.id as string,
      fullName: asStringOrNull(item.fullName),
      title: asStringOrNull(item.title),
      linkedinUrl: asStringOrNull(item.linkedinUrl),
    }));
}

function parseImportResult(payload: unknown): ImportResult {
  if (!isRecord(payload)) {
    throw new Error("Unexpected response from the server after import.");
  }
  const count = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  return { imported: count(payload.imported), skipped: count(payload.skipped) };
}

function describeResult(result: ImportResult): string {
  return `Import complete: ${result.imported} imported, ${result.skipped} skipped.`;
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

function isValidProfileUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

async function postImport(body: Record<string, string>): Promise<ImportResult> {
  const response = await fetch("/api/contacts/linkedin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    throw new Error(
      readErrorMessage(payload, `Import failed (${response.status}). Please try again.`),
    );
  }
  return parseImportResult(payload);
}

export function LinkedInIntakeSection() {
  const [contacts, setContacts] = useState<LinkedInContact[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [profileUrl, setProfileUrl] = useState("");
  const [fullName, setFullName] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [profileFieldErrors, setProfileFieldErrors] = useState<ProfileFieldErrors>({});
  const [profileFeedback, setProfileFeedback] = useState<Feedback>(null);

  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvFeedback, setCsvFeedback] = useState<Feedback>(null);
  const [csvFileInputKey, setCsvFileInputKey] = useState(0);

  const [submittingKind, setSubmittingKind] = useState<ImportKind | null>(null);
  const listRequestRef = useRef<AbortController | null>(null);

  const loadContacts = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingList(true);
    setListError(null);
    try {
      const response = await fetch("/api/contacts/linkedin", {
        headers: { Accept: "application/json" },
        signal,
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(
          readErrorMessage(payload, `Could not load contacts (${response.status}).`),
        );
      }
      setContacts(parseContacts(payload));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setListError(
        error instanceof Error ? error.message : "Could not load contacts. Please try again.",
      );
    } finally {
      if (!signal?.aborted) setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    listRequestRef.current = controller;
    void loadContacts(controller.signal);
    return () => controller.abort();
  }, [loadContacts]);

  function refreshList() {
    listRequestRef.current?.abort();
    const controller = new AbortController();
    listRequestRef.current = controller;
    void loadContacts(controller.signal);
  }

  function clearProfileFieldError(field: keyof ProfileFieldErrors) {
    setProfileFieldErrors((current) => {
      if (current[field] === undefined) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileFeedback(null);

    const errors: ProfileFieldErrors = {};
    const trimmedUrl = profileUrl.trim();
    if (trimmedUrl === "") {
      errors.url = "Enter a LinkedIn profile URL.";
    } else if (!isValidProfileUrl(trimmedUrl)) {
      errors.url =
        "Enter a valid profile URL, for example https://www.linkedin.com/in/jane-doe.";
    }
    if (fullName.trim() === "") {
      errors.fullName = "Full name is required.";
    }
    setProfileFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const body: Record<string, string> = {
      kind: "profile",
      url: trimmedUrl,
      fullName: fullName.trim(),
    };
    if (title.trim() !== "") body.title = title.trim();
    if (notes.trim() !== "") body.text = notes.trim();

    setSubmittingKind("profile");
    try {
      const result = await postImport(body);
      setProfileFeedback({ tone: "success", message: describeResult(result) });
      setProfileUrl("");
      setFullName("");
      setTitle("");
      setNotes("");
      refreshList();
    } catch (error) {
      setProfileFeedback({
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
      setCsvFeedback({
        tone: "error",
        message: "Could not read that file. Paste the CSV text instead.",
      });
    }
  }

  async function handleCsvSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCsvFeedback(null);
    if (csvText.trim() === "") {
      setCsvFeedback({
        tone: "error",
        message: "Paste your Connections.csv text or choose the file to import.",
      });
      return;
    }

    setSubmittingKind("connections_csv");
    try {
      const result = await postImport({ kind: "connections_csv", csvText });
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
  const profileBusy = submittingKind === "profile";
  const csvBusy = submittingKind === "connections_csv";

  return (
    <section aria-labelledby="linkedin-intake-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="linkedin-intake-heading" className="text-title-md text-ink">
            LinkedIn intake
          </h2>
          <p className="mt-0.5 text-caption text-muted">
            Add one person by profile URL, or import an exported Connections.csv.
          </p>
        </div>
        <span className="rounded-full border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-code text-muted">
          manual · csv
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-primary" aria-hidden />
              Add by LinkedIn profile
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleProfileSubmit}
              noValidate
              aria-busy={profileBusy}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="linkedin-profile-url"
                  className={labelClassName}
                >
                  LinkedIn profile URL <span aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <Input
                  id="linkedin-profile-url"
                  name="url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={profileBusy}
                  value={profileUrl}
                  onChange={(event) => {
                    setProfileUrl(event.target.value);
                    clearProfileFieldError("url");
                  }}
                  placeholder="https://www.linkedin.com/in/jane-doe"
                  aria-invalid={profileFieldErrors.url !== undefined}
                  aria-describedby="linkedin-profile-url-hint linkedin-profile-url-error"
                />
                <p id="linkedin-profile-url-hint" className={hintClassName}>
                  Paste the person&apos;s profile URL yourself. No LinkedIn
                  access is used — nothing is fetched from LinkedIn.
                </p>
                {profileFieldErrors.url !== undefined ? (
                  <p id="linkedin-profile-url-error" role="alert" className={fieldErrorClassName}>
                    {profileFieldErrors.url}
                  </p>
                ) : null}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="linkedin-full-name"
                    className={labelClassName}
                  >
                    Full name <span aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <Input
                    id="linkedin-full-name"
                    name="fullName"
                    type="text"
                    autoComplete="name"
                    required
                    disabled={profileBusy}
                    value={fullName}
                    onChange={(event) => {
                      setFullName(event.target.value);
                      clearProfileFieldError("fullName");
                    }}
                    placeholder="Jane Doe"
                    aria-invalid={profileFieldErrors.fullName !== undefined}
                    aria-describedby="linkedin-full-name-error"
                  />
                  {profileFieldErrors.fullName !== undefined ? (
                    <p id="linkedin-full-name-error" role="alert" className={fieldErrorClassName}>
                      {profileFieldErrors.fullName}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="linkedin-title"
                    className={labelClassName}
                  >
                    Title <span className="font-normal text-muted">(optional)</span>
                  </label>
                  <Input
                    id="linkedin-title"
                    name="title"
                    type="text"
                    autoComplete="organization-title"
                    disabled={profileBusy}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Head of Product"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="linkedin-notes"
                  className={labelClassName}
                >
                  Notes <span className="font-normal text-muted">(optional)</span>
                </label>
                <Textarea
                  id="linkedin-notes"
                  name="text"
                  disabled={profileBusy}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="How you know them, context from a conversation…"
                  rows={3}
                />
              </div>

              {profileFeedback !== null ? (
                <p
                  role={profileFeedback.tone === "error" ? "alert" : "status"}
                  className={feedbackClassName(profileFeedback.tone)}
                >
                  {profileFeedback.message}
                </p>
              ) : null}

              <div>
                <Button type="submit" disabled={isSubmitting}>
                  {profileBusy ? "Importing…" : "Import profile"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileUp className="h-4 w-4 text-primary" aria-hidden />
              Import Connections.csv
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleCsvSubmit}
              noValidate
              aria-busy={csvBusy}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="linkedin-csv-file"
                  className={labelClassName}
                >
                  Connections.csv file{" "}
                  <span className="font-normal text-muted">(optional)</span>
                </label>
                <Input
                  key={csvFileInputKey}
                  id="linkedin-csv-file"
                  name="csvFile"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={csvBusy}
                  onChange={handleCsvFileChange}
                  aria-describedby="linkedin-csv-hint"
                />
                {csvFileName !== null ? (
                  <p className="font-mono text-code text-muted">Loaded: {csvFileName}</p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="linkedin-csv-text"
                  className={labelClassName}
                >
                  CSV text <span aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <Textarea
                  id="linkedin-csv-text"
                  name="csvText"
                  required
                  disabled={csvBusy}
                  value={csvText}
                  onChange={(event) => setCsvText(event.target.value)}
                  placeholder={
                    "First Name,Last Name,URL,Company,Position\nJane,Doe,https://www.linkedin.com/in/jane-doe,Acme,Head of Product"
                  }
                  className="min-h-40 font-mono text-code"
                  rows={6}
                  spellCheck={false}
                  aria-describedby="linkedin-csv-hint"
                />
                <p id="linkedin-csv-hint" className={hintClassName}>
                  Your LinkedIn Connections export (download it from LinkedIn —
                  no LinkedIn access is used here). Rows without a usable
                  LinkedIn profile URL are skipped.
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
                  {csvBusy ? "Importing…" : "Import connections"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Imported LinkedIn contacts</CardTitle>
            {!isLoadingList && listError === null ? (
              <span className="inline-flex items-center rounded-full border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-code text-muted">
                {contacts.length} imported
              </span>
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
              Loading imported contacts…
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
          ) : contacts.length === 0 ? (
            <p className="px-5 py-12 text-center text-body-sm text-muted">
              No LinkedIn contacts imported yet. Add a profile or import your
              Connections.csv above — what you add will appear here.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left">
                <thead className="bg-canvas-soft">
                  <tr className="border-y border-hairline">
                    {LIST_COLUMNS.map((column) => (
                      <th
                        key={column}
                        scope="col"
                        className="px-5 py-2.5 text-caption-uppercase uppercase text-muted"
                      >
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((contact) => {
                    const href = safeHttpUrl(contact.linkedinUrl);
                    return (
                      <tr
                        key={contact.id}
                        className="border-b border-hairline-soft align-top transition-colors last:border-0 hover:bg-canvas-soft"
                      >
                        <td className="px-5 py-3 text-title-sm text-ink">
                          {contact.fullName ?? "Unnamed contact"}
                        </td>
                        <td className="px-5 py-3 text-body-sm text-body">
                          {contact.title ?? "—"}
                        </td>
                        <td className="max-w-72 px-5 py-3">
                          {href !== null ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono text-code break-all text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary hover:decoration-primary"
                            >
                              {href}
                            </a>
                          ) : (
                            <span className="font-mono text-code text-muted-soft">—</span>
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
    </section>
  );
}
