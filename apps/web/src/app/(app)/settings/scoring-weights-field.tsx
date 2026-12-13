"use client";

import type { TargetProfileInput } from "@opportunity-os/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type ScoringWeights = TargetProfileInput["scoring_weights_json"];

export const SCORING_WEIGHT_FIELDS = [
  {
    key: "role_fit",
    label: "Role & skill fit",
    hint: "Title, seniority, and embedding skill similarity."
  },
  {
    key: "company_fit",
    label: "Company fit",
    hint: "Stage, industry, headcount, and product alignment."
  },
  {
    key: "seniority",
    label: "Seniority",
    hint: "Level match between the role and your profile."
  },
  {
    key: "freshness",
    label: "Freshness",
    hint: "Decay curve applied to the posting date."
  },
  {
    key: "signal_strength",
    label: "Signal strength",
    hint: "Funding, launch, hiring, and role-change signals."
  },
  {
    key: "contactability",
    label: "Contactability",
    hint: "Verified decision-maker email and warm paths."
  },
  {
    key: "feedback_affinity",
    label: "Feedback affinity",
    hint: "Boost or penalty from similar past feedback."
  }
] as const satisfies ReadonlyArray<{
  key: keyof ScoringWeights;
  label: string;
  hint: string;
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
      ? `Total: ${total}% — add ${difference} to reach 100%.`
      : `Total: ${total}% — remove ${Math.abs(difference)} to reach 100%.`;

  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-hairline bg-canvas-soft p-4">
      <legend className="px-1 text-caption-uppercase uppercase text-muted">
        Scoring weights
      </legend>
      <p className="text-caption text-muted">
        All seven deterministic features must add up to 100%.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        {SCORING_WEIGHT_FIELDS.map((field) => (
          <div key={field.key} className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-${field.key}`}
              className="text-caption font-medium text-ink"
            >
              {field.label}
            </label>
            <div className="flex items-center gap-2">
              <Input
                id={`${idPrefix}-${field.key}`}
                type="number"
                min={0}
                max={100}
                step="any"
                inputMode="decimal"
                className="w-24 font-mono text-code"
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
            <p className="text-caption text-muted-soft">{field.hint}</p>
          </div>
        ))}
      </div>

      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-body-sm font-medium",
          valid
            ? "bg-semantic-success/10 text-semantic-success"
            : "bg-surface-strong text-ink"
        )}
      >
        <span>{feedback}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange({ ...DEFAULT_SCORING_WEIGHTS })}
        >
          Reset weights
        </Button>
      </div>
    </fieldset>
  );
}
