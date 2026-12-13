"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  ProviderHealthCards,
  type ProviderHealthItem
} from "@/components/provider-health-cards";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { fetchProviderHealth } from "./api";
import { Alert } from "./form-fields";

export function ProviderHealthSection() {
  const [providers, setProviders] = useState<ProviderHealthItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    setError(null);
    try {
      const data = await fetchProviderHealth();
      setProviders(data.providers);
      setStatus("ready");
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not check provider health."
      );
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener("provider-config-changed", refresh);
    return () => window.removeEventListener("provider-config-changed", refresh);
  }, [load]);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-900">
            Provider health
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-slate-500">
            Configuration status for AI, ATS feeds, search, enrichment, and mail.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={status === "loading"}
        >
          <RefreshCw
            className={
              status === "loading" ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"
            }
            aria-hidden
          />
          {status === "loading" ? "Checking…" : "Refresh"}
        </Button>
      </div>

      {status === "error" ? (
        <Card>
          <CardContent className="flex flex-col gap-2">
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
          </CardContent>
        </Card>
      ) : status === "loading" ? (
        <Card>
          <CardContent>
            <p role="status" className="text-sm text-slate-500">
              Checking provider status…
            </p>
          </CardContent>
        </Card>
      ) : (
        <ProviderHealthCards providers={providers} />
      )}
    </section>
  );
}
