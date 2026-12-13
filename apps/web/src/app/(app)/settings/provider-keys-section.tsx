"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  deleteProviderConfig,
  fetchProviderConfig,
  saveProviderConfig,
  type ProviderConfigSummary
} from "./api";
import { Alert } from "./form-fields";

type Category = ProviderConfigSummary["category"];

const CATEGORY_PILLS = [
  { value: "all", label: "All" },
  { value: "ai", label: "AI models" },
  { value: "search", label: "Web search & scraping" },
  { value: "enrichment", label: "Enrichment & email" },
  { value: "ats", label: "ATS boards" },
  { value: "mail", label: "Mail OAuth" }
] as const;

const CATEGORY_LABELS: Record<Category, string> = {
  ai: "AI models",
  search: "Web search & scraping",
  enrichment: "Enrichment & email",
  ats: "ATS boards",
  mail: "Mail OAuth"
};

interface Notice {
  kind: "success" | "error";
  text: string;
}

function fieldHint(provider: ProviderConfigSummary, index: number): string {
  const field = provider.fields[index];
  if (!field) return "";
  if (field.saved) {
    return "Saved in this workspace. Leave blank to keep the current value.";
  }
  if (field.hint) return field.hint;
  return "Not configured.";
}

export function ProviderKeysSection() {
  const [providers, setProviders] = useState<ProviderConfigSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [categoryFilter, setCategoryFilter] =
    useState<(typeof CATEGORY_PILLS)[number]["value"]>("all");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchProviderConfig();
      setProviders(data.providers);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load provider credentials."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateDraft(providerKey: string, fieldKey: string, value: string) {
    setDrafts((current) => ({
      ...current,
      [providerKey]: {
        ...(current[providerKey] ?? {}),
        [fieldKey]: value
      }
    }));
    setNotices((current) => {
      if (!current[providerKey]) return current;
      const next = { ...current };
      delete next[providerKey];
      return next;
    });
  }

  function setNotice(providerKey: string, notice: Notice) {
    setNotices((current) => ({ ...current, [providerKey]: notice }));
  }

  function clearDraft(providerKey: string) {
    setDrafts((current) => {
      const next = { ...current };
      delete next[providerKey];
      return next;
    });
  }

  function toggleSecret(providerKey: string, fieldKey: string) {
    const id = `${providerKey}:${fieldKey}`;
    setRevealed((current) => ({ ...current, [id]: !current[id] }));
  }

  async function handleSave(
    event: FormEvent<HTMLFormElement>,
    provider: ProviderConfigSummary
  ) {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(
      Object.entries(drafts[provider.key] ?? {})
        .map(([key, value]): [string, string] => [key, value.trim()])
        .filter(([, value]) => value.length > 0)
    );
    if (Object.keys(values).length === 0) {
      setNotice(provider.key, {
        kind: "error",
        text: "Enter at least one value before saving."
      });
      return;
    }

    setBusy(provider.key);
    setConfirming(null);
    try {
      const result = await saveProviderConfig(provider.key, values);
      setProviders(result.providers);
      clearDraft(provider.key);
      setNotice(provider.key, {
        kind: "success",
        text: `${provider.name} credentials saved.`
      });
      window.dispatchEvent(new Event("provider-config-changed"));
    } catch (error) {
      setNotice(provider.key, {
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not save the provider credentials."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove(provider: ProviderConfigSummary) {
    if (busy) return;
    if (confirming !== provider.key) {
      setConfirming(provider.key);
      return;
    }

    setBusy(provider.key);
    try {
      const result = await deleteProviderConfig(provider.key);
      setProviders(result.providers);
      clearDraft(provider.key);
      setConfirming(null);
      setNotice(provider.key, {
        kind: "success",
        text: `Saved ${provider.name} credentials removed.`
      });
      window.dispatchEvent(new Event("provider-config-changed"));
    } catch (error) {
      setNotice(provider.key, {
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not remove the provider credentials."
      });
    } finally {
      setBusy(null);
    }
  }

  const savedProviders = providers.filter((provider) => provider.saved);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleProviders = providers.filter((provider) => {
    if (categoryFilter !== "all" && provider.category !== categoryFilter) {
      return false;
    }
    if (!normalizedQuery) return true;
    const haystack = [
      provider.name,
      provider.description,
      ...provider.fields.map((field) => field.label)
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  return (
    <section id="provider-keys" className="flex flex-col gap-6">
      <div>
        <h2 className="text-title-md text-ink">Provider API keys</h2>
        <p className="mt-1 max-w-3xl text-body-sm text-muted">
          Keys saved here are encrypted at rest and scoped to this workspace.
          Existing secrets are never sent back to the browser.
        </p>
      </div>

      {loading ? (
        <Card>
          <CardContent>
            <p role="status" className="text-body-sm text-muted">
              Loading provider credentials…
            </p>
          </CardContent>
        </Card>
      ) : loadError ? (
        <Card>
          <CardContent className="flex flex-col gap-2">
            <Alert variant="error">{loadError}</Alert>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void load()}
              >
                Retry
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Your saved API keys</CardTitle>
            </CardHeader>
            <CardContent>
              {savedProviders.length === 0 ? (
                <p className="text-body-sm text-muted">
                  No API keys saved yet. Fill any provider card below to save a
                  workspace key.
                </p>
              ) : (
                <ul className="divide-y divide-hairline-soft">
                  {savedProviders.map((provider) => (
                    <li
                      key={provider.key}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <KeyRound
                          className="h-4 w-4 shrink-0 text-primary"
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="truncate text-body-sm font-medium text-ink">
                            {provider.name}
                          </p>
                          <p className="text-caption text-muted">
                            {CATEGORY_LABELS[provider.category]}
                          </p>
                        </div>
                      </div>
                      <Badge variant="active" className="shrink-0">
                        Saved
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h3 className="text-title-sm text-ink">
                Add or update API keys
              </h3>
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  type="search"
                  aria-label="Search providers"
                  placeholder="Search providers…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="h-9 pl-8 text-body-sm"
                />
              </div>
            </div>

            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Filter providers by category"
            >
              {CATEGORY_PILLS.map((pill) => {
                const active = categoryFilter === pill.value;
                return (
                  <button
                    key={pill.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryFilter(pill.value)}
                    className={cn(
                      "inline-flex cursor-pointer items-center rounded-full border px-3 py-1 text-caption font-medium transition-colors",
                      active
                        ? "border-ink bg-ink text-canvas"
                        : "border-hairline bg-surface-card text-body hover:border-hairline-strong hover:text-ink"
                    )}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            {visibleProviders.length === 0 ? (
              <p className="rounded-lg border border-dashed border-hairline-strong bg-canvas-soft px-4 py-8 text-center text-body-sm text-muted">
                No providers match your search.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {visibleProviders.map((provider) => {
                  const draft = drafts[provider.key] ?? {};
                  const notice = notices[provider.key];
                  return (
                    <Card key={provider.key} className="flex flex-col">
                      <CardHeader className="flex-row items-start justify-between gap-2">
                        <div className="min-w-0">
                          <CardTitle>{provider.name}</CardTitle>
                          <p className="mt-1 text-caption leading-relaxed text-muted">
                            {provider.description}
                          </p>
                        </div>
                        {provider.saved ? (
                          <Badge variant="active" className="shrink-0">
                            Saved
                          </Badge>
                        ) : null}
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col">
                        <form
                          onSubmit={(event) => void handleSave(event, provider)}
                          className="flex flex-1 flex-col gap-3"
                        >
                          <div className="flex flex-col gap-3">
                            {provider.fields.map((field, index) => {
                              const inputId = `provider-${provider.key}-${field.key}`;
                              const secret = field.kind === "secret";
                              const isRevealed = Boolean(
                                revealed[`${provider.key}:${field.key}`]
                              );
                              const inputType = secret
                                ? isRevealed
                                  ? "text"
                                  : "password"
                                : field.kind === "url"
                                  ? "url"
                                  : "text";
                              return (
                                <div
                                  key={field.key}
                                  className="flex flex-col gap-1"
                                >
                                  <label
                                    htmlFor={inputId}
                                    className="text-caption font-medium text-ink"
                                  >
                                    {field.label}
                                  </label>
                                  <div className="relative">
                                    <Input
                                      id={inputId}
                                      aria-label={`${provider.name} ${field.label}`}
                                      type={inputType}
                                      value={draft[field.key] ?? ""}
                                      onChange={(event) =>
                                        updateDraft(
                                          provider.key,
                                          field.key,
                                          event.target.value
                                        )
                                      }
                                      placeholder={
                                        secret
                                          ? field.saved
                                            ? "Saved — paste a new value to replace"
                                            : "Paste the key"
                                          : field.kind === "url"
                                            ? "https://…"
                                            : "Enter a value"
                                      }
                                      autoComplete="off"
                                      spellCheck={false}
                                      className={cn(
                                        "h-9 font-mono text-code",
                                        secret && "pr-10"
                                      )}
                                    />
                                    {secret ? (
                                      <button
                                        type="button"
                                        aria-label="Toggle secret visibility"
                                        onClick={() =>
                                          toggleSecret(provider.key, field.key)
                                        }
                                        className="absolute top-1/2 right-2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted hover:bg-canvas-soft hover:text-ink"
                                      >
                                        {isRevealed ? (
                                          <EyeOff
                                            className="h-3.5 w-3.5"
                                            aria-hidden
                                          />
                                        ) : (
                                          <Eye
                                            className="h-3.5 w-3.5"
                                            aria-hidden
                                          />
                                        )}
                                      </button>
                                    ) : null}
                                  </div>
                                  <p className="text-caption leading-relaxed text-muted">
                                    {fieldHint(provider, index)}
                                  </p>
                                </div>
                              );
                            })}
                          </div>

                          {provider.error ? (
                            <p className="text-caption text-semantic-error">
                              {provider.error}
                            </p>
                          ) : null}

                          {notice ? (
                            <p
                              role={notice.kind === "error" ? "alert" : "status"}
                              className={
                                notice.kind === "error"
                                  ? "text-caption text-semantic-error"
                                  : "text-caption text-semantic-success"
                              }
                            >
                              {notice.text}
                            </p>
                          ) : null}

                          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                            <Button
                              type="submit"
                              size="sm"
                              disabled={busy !== null}
                            >
                              {busy === provider.key
                                ? "Saving…"
                                : `Save ${provider.name}`}
                            </Button>
                            {provider.saved ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy !== null}
                                onClick={() => void handleRemove(provider)}
                              >
                                {confirming === provider.key
                                  ? "Confirm remove"
                                  : "Remove saved keys"}
                              </Button>
                            ) : null}
                          </div>
                        </form>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
