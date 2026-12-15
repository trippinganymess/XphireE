"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

type ImportFeedback = { tone: "success" | "error"; message: string } | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function importCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function readImportFields(form: HTMLFormElement): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [key, value] of new FormData(form)) {
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (text) fields[key] = text;
  }
  return fields;
}

async function readImportResponse(response: Response, fallback: string): Promise<unknown> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(isRecord(payload) ? asStringOrNull(payload.error) ?? fallback : fallback);
  }
  return payload;
}

interface ManualImportOptions<Item> {
  listUrl: string;
  importUrl?: string;
  collection: "opportunities" | "contacts";
  parseItem: (row: Record<string, unknown> & { id: string }) => Item;
  describeImport: (payload: Record<string, unknown>) => string;
  csvKind: string;
  emptyCsvMessage: string;
  cache?: RequestCache;
}

export function useManualImport<Item>({
  listUrl, importUrl = listUrl, collection, parseItem, describeImport, csvKind, emptyCsvMessage, cache
}: ManualImportOptions<Item>) {
  const [items, setItems] = useState<Item[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const listRequest = useRef<AbortController | null>(null);

  const [singleFeedback, setSingleFeedback] = useState<ImportFeedback>(null);
  const [csvFeedback, setCsvFeedback] = useState<ImportFeedback>(null);
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvFileInputKey, setCsvFileInputKey] = useState(0);
  const [submittingKind, setSubmittingKind] = useState<"single" | "csv" | null>(null);

  const refreshList = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const { signal } = controller;
    setIsLoadingList(true);
    setListError(null);
    try {
      const response = await fetch(listUrl, { headers: { Accept: "application/json" }, cache, signal });
      const payload = await readImportResponse(response, `Could not load ${collection} (${response.status}).`);
      if (signal.aborted) return;
      const rows = isRecord(payload) ? payload[collection] : undefined;
      if (!Array.isArray(rows)) {
        throw new Error(`Unexpected response from the server while loading ${collection}.`);
      }
      setItems(rows.filter((row): row is Record<string, unknown> & { id: string } =>
        isRecord(row) && typeof row.id === "string").map(parseItem));
    } catch (error) {
      if (signal.aborted) return;
      setListError(error instanceof Error ? error.message : `Could not load ${collection}. Please try again.`);
    } finally {
      if (!signal.aborted) setIsLoadingList(false);
    }
  }, [cache, collection, listUrl, parseItem]);

  useEffect(() => {
    void refreshList();
    return () => listRequest.current?.abort();
  }, [refreshList]);

  async function submit(kind: "single" | "csv", body: Record<string, string>, reset: () => void) {
    const setFeedback = kind === "single" ? setSingleFeedback : setCsvFeedback;
    setSubmittingKind(kind);
    try {
      const response = await fetch(importUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const payload = await readImportResponse(response, `Import failed (${response.status}). Please try again.`);
      if (!isRecord(payload)) throw new Error("Unexpected response from the server after import.");
      setFeedback({ tone: "success", message: describeImport(payload) });
      reset();
      void refreshList();
    } catch (error) {
      setFeedback({ tone: "error", message: error instanceof Error ? error.message : "Import failed. Please try again." });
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
      setCsvFeedback({ tone: "error", message: emptyCsvMessage });
      return;
    }
    await submit("csv", { kind: csvKind, csvText }, () => {
      setCsvText("");
      setCsvFileName(null);
      setCsvFileInputKey((key) => key + 1);
    });
  }

  return {
    items, isLoadingList, listError, refreshList, submittingKind, singleFeedback, setSingleFeedback,
    csvFeedback, csvText, setCsvText, csvFileName, csvFileInputKey, handleCsvFileChange, handleCsvSubmit,
    submitSingle: (form: HTMLFormElement, body: Record<string, string>) => submit("single", body, () => form.reset())
  };
}
