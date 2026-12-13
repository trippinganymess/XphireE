"use client";

import type { TargetProfileInput } from "@opportunity-os/core";
import { RotateCcw, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type ScoringWeights = TargetProfileInput["scoring_weights_json"];

export const SCORING_WEIGHT_FIELDS = [
  {
    key: "role_fit",
    label: "Role & skill fit",
    shortLabel: "Role",
    hint: "Title, seniority, and embedding skill similarity.",
    barColor: "bg-primary"
  },
  {
    key: "company_fit",
    label: "Company fit",
    shortLabel: "Company",
    hint: "Stage, industry, headcount, and product alignment.",
    barColor: "bg-semantic-success"
  },
  {
    key: "seniority",
    label: "Seniority",
    shortLabel: "Seniority",
    hint: "Level match between the role and your profile.",
    barColor: "bg-timeline-read"
  },
  {
    key: "freshness",
    label: "Freshness",
    shortLabel: "Freshness",
    hint: "Decay curve applied to the posting date.",
    barColor: "bg-timeline-edit"
  },
  {
    key: "signal_strength",
    label: "Signal strength",
    shortLabel: "Signals",
    hint: "Funding, launch, hiring, and role-change signals.",
    barColor: "bg-timeline-done"
  },
  {
    key: "contactability",
    label: "Contactability",
    shortLabel: "Contact",
    hint: "Verified decision-maker email and warm paths.",
    barColor: "bg-timeline-grep"
  },
  {
    key: "feedback_affinity",
    label: "Feedback affinity",
    shortLabel: "Feedback",
    hint: "Boost or penalty from similar past feedback.",
    barColor: "bg-muted"
  }
] as const satisfies ReadonlyArray<{
  key: keyof ScoringWeights;
  label: string;
  shortLabel: string;
  hint: string;
  barColor: string;
}>;

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  role_fit: 30,
  company_fit: 15,
  seniority: 15,
  freshness: 15,
  signal_strength: 10,
  contactability: 10,
  feedback_affinity: 5
};

function roundWeight(value: number): number {
  return Math.round(value * 100) / 100;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function normalizeScoringWeights(
  value: Partial<ScoringWeights> | null | undefined
): ScoringWeights {
  return {
    role_fit: finiteOr(value?.role_fit, DEFAULT_SCORING_WEIGHTS.role_fit),
    company_fit: finiteOr(
      value?.company_fit,
      DEFAULT_SCORING_WEIGHTS.company_fit
    ),
    seniority: finiteOr(value?.seniority, DEFAULT_SCORING_WEIGHTS.seniority),
    freshness: finiteOr(value?.freshness, DEFAULT_SCORING_WEIGHTS.freshness),
    signal_strength: finiteOr(
      value?.signal_strength,
      DEFAULT_SCORING_WEIGHTS.signal_strength
    ),
    contactability: finiteOr(
      value?.contactability,
      DEFAULT_SCORING_WEIGHTS.contactability
    ),
    feedback_affinity: finiteOr(
      value?.feedback_affinity,
      DEFAULT_SCORING_WEIGHTS.feedback_affinity
    )
  };
}

export function scoringWeightsTotal(weights: ScoringWeights): number {
  const total = SCORING_WEIGHT_FIELDS.reduce(
    (sum, field) => sum + roundWeight(weights[field.key]),
    0
  );
  return roundWeight(total);
}

export function scoringWeightsValid(weights: ScoringWeights): boolean {
  return Math.abs(scoringWeightsTotal(weights) - 100) <= 1e-9;
}

export function toScoringWeightsPayload(
  weights: ScoringWeights
): ScoringWeights {
  return {
    role_fit: roundWeight(weights.role_fit),
    company_fit: roundWeight(weights.company_fit),
    seniority: roundWeight(weights.seniority),
    freshness: roundWeight(weights.freshness),
    signal_strength: roundWeight(weights.signal_strength),
    contactability: roundWeight(weights.contactability),
    feedback_affinity: roundWeight(weights.feedback_affinity)
  };
}

function rebalanceWeights(weights: ScoringWeights): ScoringWeights {
  const total = scoringWeightsTotal(weights);
  if (total <= 0) return { ...DEFAULT_SCORING_WEIGHTS };
  const keys = SCORING_WEIGHT_FIELDS.map((field) => field.key);
  const scaled = keys.map((key) =>
    Math.round(((weights[key] / total) * 100) * 10) / 10
  );
  const scaledSum = roundWeight(scaled.reduce((a, b) => a + b, 0));
  const diff = roundWeight(100 - scaledSum);
  let maxIndex = 0;
  for (let i = 1; i < scaled.length; i += 1) {
    if ((scaled[i] ?? 0) > (scaled[maxIndex] ?? 0)) {
      maxIndex = i;
    }
  }
  scaled[maxIndex] = roundWeight((scaled[maxIndex] ?? 0) + diff);
  return {
    role_fit: scaled[0] ?? 0,
    company_fit: scaled[1] ?? 0,
    seniority: scaled[2] ?? 0,
    freshness: scaled[3] ?? 0,
    signal_strength: scaled[4] ?? 0,
    contactability: scaled[5] ?? 0,
    feedback_affinity: scaled[6] ?? 0
  };
}

export function ScoringWeightBar({
  weights,
  compact = false
}: {
  weights: ScoringWeights;
  compact?: boolean;
}) {
  const total = scoringWeightsTotal(weights);
  const denominator = total > 100 ? total : 100;

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          "flex w-full overflow-hidden rounded-full border border-hairline bg-canvas-soft",
          compact ? "h-1.5" : "h-2.5"
        )}
        role="img"
        aria-label="Scoring weight distribution"
      >
        {SCORING_WEIGHT_FIELDS.map((field) => {
          const val = Math.max(0, weights[field.key]);
          if (val === 0) return null;
          const pct = (val / denominator) * 100;
          return (
            <div
              key={field.key}
              className={cn(field.barColor, "transition-all duration-150")}
              style={{ width: `${pct}%` }}
              title={`${field.label}: ${val}%`}
            />
          );
        })}
      </div>
      {compact ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted">
          {SCORING_WEIGHT_FIELDS.filter((f) => weights[f.key] > 0).map(
            (field) => (
              <span key={field.key} className="inline-flex items-center gap-1.5">
                <span
                  className={cn("h-2 w-2 rounded-full", field.barColor)}
                  aria-hidden
                />
                <span>{field.shortLabel}</span>
                <span className="font-mono text-code text-ink">
                  {weights[field.key]}%
                </span>
              </span>
            )
          )}
        </div>
      ) : null}
    </div>
  );
}

export function ScoringWeightsField({
  idPrefix,
  value,
  onChange
}: {
  idPrefix: string;
  value: ScoringWeights;
  onChange: (weights: ScoringWeights) => void;
}) {
  const total = scoringWeightsTotal(value);
  const valid = scoringWeightsValid(value);
  const difference = roundWeight(100 - total);
  const feedback = valid
    ? "Total: 100% — ready to save."
    : difference > 0
      ? `Total: ${total}% — add ${difference}% to reach 100%.`
      : `Total: ${total}% — remove ${Math.abs(difference)}% to reach 100%.`;

  return (
    <fieldset className="flex flex-col gap-3.5 rounded-lg border border-hairline bg-canvas-soft p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <legend className="text-title-sm text-ink">Scoring weights</legend>
          <p className="text-caption text-muted">
            All seven deterministic features must add up to 100%.
          </p>
        </div>
        <span
          className={cn(
            "rounded-full border px-2.5 py-0.5 font-mono text-code font-medium",
            valid
              ? "border-semantic-success/30 bg-semantic-success/10 text-semantic-success"
              : "border-hairline-strong bg-surface-card text-ink"
          )}
        >
          {total}% / 100%
        </span>
      </div>

      <ScoringWeightBar weights={value} />

      <div className="grid gap-3 sm:grid-cols-2">
        {SCORING_WEIGHT_FIELDS.map((field) => (
          <div
            key={field.key}
            className="flex items-start justify-between gap-3 rounded-md border border-hairline bg-surface-card px-3.5 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <label
                htmlFor={`${idPrefix}-${field.key}`}
                className="flex items-center gap-2 text-caption font-medium text-ink"
              >
                <span
                  className={cn("h-2 w-2 shrink-0 rounded-full", field.barColor)}
                  aria-hidden
                />
                <span>{field.label}</span>
              </label>
              <p className="mt-0.5 text-caption leading-snug text-muted">
                {field.hint}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Input
                id={`${idPrefix}-${field.key}`}
                type="number"
                min={0}
                max={100}
                step="any"
                inputMode="decimal"
                className="h-9 w-20 text-right font-mono text-code"
                value={Number.isFinite(value[field.key]) ? value[field.key] : 0}
                aria-invalid={valid ? undefined : true}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  const next = Number.isFinite(parsed)
                    ? Math.min(100, Math.max(0, parsed))
                    : 0;
                  onChange({ ...value, [field.key]: next });
                }}
              />
              <span className="font-mono text-code text-muted">%</span>
            </div>
          </div>
        ))}
      </div>

      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 rounded-md border px-3.5 py-2.5 text-caption font-medium",
          valid
            ? "border-semantic-success/30 bg-semantic-success/10 text-semantic-success"
            : "border-hairline-strong bg-surface-card text-ink"
        )}
      >
        <span>{feedback}</span>
        <div className="flex flex-wrap items-center gap-2">
          {!valid && total > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onChange(rebalanceWeights(value))}
            >
              <Scale className="h-3.5 w-3.5" aria-hidden />
              Balance to 100%
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange({ ...DEFAULT_SCORING_WEIGHTS })}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Reset weights
          </Button>
        </div>
      </div>
    </fieldset>
  );
}
