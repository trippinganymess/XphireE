"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Gauge, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Alert } from "./form-fields";

export interface OutreachLimitsValue {
  dailySendCap: number;
  dossierCompletenessThreshold: number;
}

const DAILY_CAP_PRESETS = [
  { label: "Pause (0)", value: 0 },
  { label: "10", value: 10 },
  { label: "15", value: 15 },
  { label: "25", value: 25 },
  { label: "50", value: 50 }
] as const;

const THRESHOLD_PRESETS = [
  { label: "50%", value: 50 },
  { label: "70%", value: 70 },
  { label: "85%", value: 85 },
  { label: "100%", value: 100 }
] as const;

function parseBoundedInt(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

export function OutreachLimitsSection({
  initialLimits,
  onLimitsChange
}: {
  initialLimits: OutreachLimitsValue;
  onLimitsChange?: (limits: OutreachLimitsValue) => void;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState<OutreachLimitsValue>(initialLimits);
  const [dailyCapInput, setDailyCapInput] = useState(
    String(initialLimits.dailySendCap)
  );
  const [thresholdInput, setThresholdInput] = useState(
    String(initialLimits.dossierCompletenessThreshold)
  );
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const parsedCap = parseBoundedInt(dailyCapInput, 0, 1000);
  const parsedThreshold = parseBoundedInt(thresholdInput, 0, 100);
  const isDirty =
    dailyCapInput.trim() !== String(saved.dailySendCap) ||
    thresholdInput.trim() !== String(saved.dossierCompletenessThreshold);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    if (parsedCap === null || parsedThreshold === null) {
      setNotice({
        kind: "error",
        message:
          "Enter whole numbers: 0–1000 for daily cap and 0–100% for dossier completeness."
      });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings/outreach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dailySendCap: String(parsedCap),
          dossierCompletenessThreshold: String(parsedThreshold)
        })
      });
      if (!response.ok) {
        const info = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(info.error || "Could not save outreach limits.");
      }

      const next: OutreachLimitsValue = {
        dailySendCap: parsedCap,
        dossierCompletenessThreshold: parsedThreshold
      };
      setSaved(next);
      setDailyCapInput(String(next.dailySendCap));
      setThresholdInput(String(next.dossierCompletenessThreshold));
      onLimitsChange?.(next);
      setNotice({
        kind: "success",
        message: "Outreach limits saved."
      });
      router.refresh();
    } catch (error) {
      setNotice({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save outreach limits."
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="outreach-limits" className="scroll-mt-6">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-canvas-soft text-primary">
              <Gauge className="h-4 w-4" aria-hidden />
            </div>
            <div>
              <CardTitle>Outreach limits</CardTitle>
              <p className="mt-1 text-caption text-muted">
                Workspace safety guardrails enforced by the send gate before any
                message is approved or delivered.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isDirty ? <Badge variant="missing">Unsaved changes</Badge> : null}
            <Badge variant={saved.dailySendCap === 0 ? "missing" : "active"}>
              {saved.dailySendCap === 0
                ? "Sends paused (0/day)"
                : `${saved.dailySendCap}/day cap`}
            </Badge>
            <Badge variant="default">
              {saved.dossierCompletenessThreshold}% min dossier
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {notice ? (
            <Alert variant={notice.kind}>{notice.message}</Alert>
          ) : null}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-2.5 rounded-lg border border-hairline bg-canvas-soft p-4">
                <div className="flex items-start justify-between gap-2">
                  <label
                    htmlFor="outreach-daily-cap"
                    className="text-caption font-medium text-ink"
                  >
                    Daily delivery cap
                  </label>
                  <span className="font-mono text-code text-muted">
                    emails / day
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <Input
                    id="outreach-daily-cap"
                    name="dailySendCap"
                    type="number"
                    min={0}
                    max={1000}
                    required
                    value={dailyCapInput}
                    onChange={(event) => {
                      setDailyCapInput(event.target.value);
                      setNotice(null);
                    }}
                    className="h-9 w-28 font-mono text-code"
                  />
                  <input
                    type="range"
                    aria-label="Daily delivery cap slider"
                    min={0}
                    max={100}
                    value={Math.min(100, parsedCap ?? saved.dailySendCap)}
                    onChange={(event) => {
                      setDailyCapInput(event.target.value);
                      setNotice(null);
                    }}
                    className="h-1.5 flex-1 cursor-pointer accent-primary"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DAILY_CAP_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => {
                        setDailyCapInput(String(preset.value));
                        setNotice(null);
                      }}
                      className={cn(
                        "cursor-pointer rounded-xs border px-2.5 py-1 text-caption font-medium transition-colors",
                        parsedCap === preset.value
                          ? "border-primary bg-surface-card text-ink"
                          : "border-hairline bg-surface-card text-muted hover:border-hairline-strong hover:text-ink"
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <p className="text-caption leading-relaxed text-muted">
                  {parsedCap === 0 ? (
                    <span className="inline-flex items-center gap-1 font-medium text-semantic-error">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Set to 0 — outbound deliveries are paused until raised.
                    </span>
                  ) : (
                    "Maximum outbound deliveries permitted per workspace each day (0–1000)."
                  )}
                </p>
              </div>

              <div className="flex flex-col gap-2.5 rounded-lg border border-hairline bg-canvas-soft p-4">
                <div className="flex items-start justify-between gap-2">
                  <label
                    htmlFor="outreach-dossier-threshold"
                    className="text-caption font-medium text-ink"
                  >
                    Minimum dossier completeness
                  </label>
                  <span className="font-mono text-code text-muted">%</span>
                </div>
                <div className="flex items-center gap-3">
                  <Input
                    id="outreach-dossier-threshold"
                    name="dossierCompletenessThreshold"
                    type="number"
                    min={0}
                    max={100}
                    required
                    value={thresholdInput}
                    onChange={(event) => {
                      setThresholdInput(event.target.value);
                      setNotice(null);
                    }}
                    className="h-9 w-28 font-mono text-code"
                  />
                  <input
                    type="range"
                    aria-label="Minimum dossier completeness slider"
                    min={0}
                    max={100}
                    value={
                      parsedThreshold ?? saved.dossierCompletenessThreshold
                    }
                    onChange={(event) => {
                      setThresholdInput(event.target.value);
                      setNotice(null);
                    }}
                    className="h-1.5 flex-1 cursor-pointer accent-primary"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {THRESHOLD_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => {
                        setThresholdInput(String(preset.value));
                        setNotice(null);
                      }}
                      className={cn(
                        "cursor-pointer rounded-xs border px-2.5 py-1 text-caption font-medium transition-colors",
                        parsedThreshold === preset.value
                          ? "border-primary bg-surface-card text-ink"
                          : "border-hairline bg-surface-card text-muted hover:border-hairline-strong hover:text-ink"
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <p className="text-caption leading-relaxed text-muted">
                  Drafting and send gate remain blocked until contact dossiers reach
                  this completeness score.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save outreach limits"}
              </Button>
              {isDirty ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setDailyCapInput(String(saved.dailySendCap));
                    setThresholdInput(
                      String(saved.dossierCompletenessThreshold)
                    );
                    setNotice(null);
                  }}
                >
                  Reset
                </Button>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
