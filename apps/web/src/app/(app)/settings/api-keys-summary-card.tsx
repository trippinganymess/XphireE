"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  fetchProviderConfig,
  type ProviderConfigSummary
} from "./api";
import { Alert } from "./form-fields";

const CATEGORY_LABELS: Record<ProviderConfigSummary["category"], string> = {
  ai: "AI",
  search: "Search",
  ats: "ATS",
  enrichment: "Enrichment",
  mail: "Email"
};

export function ApiKeysSummaryCard() {
  const [providers, setProviders] = useState<ProviderConfigSummary[] | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchProviderConfig();
      setProviders(data.providers);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load API key status."
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const savedProviders = (providers ?? []).filter(
    (provider) => provider.saved
  );

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-canvas-soft text-primary">
            <KeyRound className="h-4 w-4" aria-hidden />
          </div>
          <div>
            <CardTitle>API keys</CardTitle>
            <p className="mt-1 text-caption text-muted">
              Only API keys you have filled and saved for this workspace appear
              here.
            </p>
          </div>
        </div>
        <Link
          href="/settings/api-keys"
          className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-caption font-medium text-on-primary transition-colors hover:bg-primary-active focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Manage API keys
        </Link>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {error ? (
          <div className="flex flex-col gap-2">
            <Alert variant="error">{error}</Alert>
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
          </div>
        ) : providers === null ? (
          <p role="status" className="text-body-sm text-muted">
            Loading saved API keys…
          </p>
        ) : savedProviders.length === 0 ? (
          <p className="text-body-sm text-muted">
            No API keys saved yet. Open{" "}
            <Link
              href="/settings/api-keys"
              className="font-medium text-primary underline underline-offset-4"
            >
              API keys
            </Link>{" "}
            to add provider credentials.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {savedProviders.map((provider) => (
              <li
                key={provider.key}
                className="inline-flex items-center gap-2 rounded-full border border-hairline bg-canvas-soft py-1 pl-3 pr-2"
              >
                <span className="text-caption font-medium text-ink">
                  {provider.name}
                </span>
                <Badge variant="active">Saved</Badge>
                <Badge>{CATEGORY_LABELS[provider.category]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
