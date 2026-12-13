"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  deleteProviderConfig,
  fetchProviderConfig,
  saveProviderConfig,
  type ProviderConfigStatus,
  type ProviderConfigSummary
} from "./api";
import { Alert } from "./form-fields";

const CATEGORY_ORDER = ["search", "ai", "ats"] as const;

const CATEGORY_LABELS: Record<(typeof CATEGORY_ORDER)[number], string> = {
  search: "Web search",
  ai: "AI models",
  ats: "ATS boards"
};

type BadgeVariant = NonNullable<BadgeProps["variant"]>;

const STATUS_VARIANT: Record<ProviderConfigStatus, BadgeVariant> = {
  Saved: "active",
  Docker: "default",
  Environment: "mock",
  Partial: "missing",
  Missing: "default",
  Error: "degraded"
};

interface Notice {
  kind: "success" | "error";
  text: string;
}

function sourceHelp(provider: ProviderConfigSummary, fieldIndex: number): string {
  const field = provider.fields[fieldIndex];
  if (!field) return "";
  if (field.source === "workspace") {
    return "Saved in this workspace. Leave blank to keep the current value.";
  }
  if (field.source === "environment") {
    return "Using the server environment fallback. Saving a value here overrides it.";
  }
  return field.hint ?? "Not configured.";
}

export function ProviderKeysSection() {
  const [providers, setProviders] = useState<ProviderConfigSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notices, setNotices] = useState<Record<string, Notice>>({});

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
        text: `${provider.name} credentials saved. New discovery runs will use them.`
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
        text: `Saved ${provider.name} credentials removed. The server environment fallback applies if configured.`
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

  const groups = CATEGORY_ORDER.map((category) => ({
    category,
    items: providers.filter((provider) => provider.category === category)
  })).filter((group) => group.items.length > 0);

  return (
    <section id="provider-keys" className="flex flex-col gap-3">
      <div>
        <h2 className="text-title-md text-ink">
          Provider API keys
        </h2>
        <p className="mt-1 max-w-3xl text-body-sm leading-relaxed text-muted">
          Keys saved here are encrypted at rest and scoped to this workspace.
          Saved values override server environment fallbacks, and existing
          secrets are never sent back to the browser.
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
        groups.map(({ category, items }) => (
          <div key={category} className="flex flex-col gap-2">
            <h3 className="text-caption-uppercase text-muted">
              {CATEGORY_LABELS[category]}
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {items.map((provider) => {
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
                      <Badge
                        variant={STATUS_VARIANT[provider.status]}
                        className="shrink-0"
                      >
                        {provider.status}
                      </Badge>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col">
                      <form
                        onSubmit={(event) => void handleSave(event, provider)}
                        className="flex flex-1 flex-col gap-3"
                      >
                        <div className="flex flex-col gap-2">
                          {provider.fields.map((field, index) => {
                            const inputId = `provider-${provider.key}-${field.key}`;
                            return (
                              <div key={field.key} className="flex flex-col gap-1">
                                <label
                                  htmlFor={inputId}
                                  className="text-caption font-medium text-ink"
                                >
                                  {field.label}
                                </label>
                                <Input
                                  id={inputId}
                                  aria-label={`${provider.name} ${field.label}`}
                                  type={
                                    field.kind === "secret"
                                      ? "password"
                                      : field.kind === "url"
                                        ? "url"
                                        : "text"
                                  }
                                  value={draft[field.key] ?? ""}
                                  onChange={(event) =>
                                    updateDraft(
                                      provider.key,
                                      field.key,
                                      event.target.value
                                    )
                                  }
                                  placeholder={
                                    field.kind === "secret"
                                      ? "Paste the key"
                                      : field.kind === "url"
                                        ? "https://…"
                                        : "Enter a value"
                                  }
                                  autoComplete="off"
                                  spellCheck={false}
                                  className="font-mono text-code"
                                />
                                <p className="text-caption leading-relaxed text-muted">
                                  {sourceHelp(provider, index)}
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
                                : "text-caption font-medium text-semantic-success"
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
          </div>
        ))
      )}
    </section>
  );
}
