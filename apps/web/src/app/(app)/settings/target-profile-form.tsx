"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { TargetProfileInput } from "@opportunity-os/core";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  createTargetProfile,
  fetchTargetProfiles,
  updateTargetProfile,
  type TargetProfileRecord
} from "./api";
import { Alert, TagListField, TextField } from "./form-fields";
import {
  DEFAULT_SCORING_WEIGHTS,
  ScoringWeightsField,
  normalizeScoringWeights,
  scoringWeightsValid,
  toScoringWeightsPayload,
  type ScoringWeights
} from "./scoring-weights-field";

interface TargetFormState {
  label: string;
  role_titles: string[];
  alternate_titles: string[];
  seniority: string[];
  industries: string[];
  company_stages: string[];
  locations: string[];
  remote_policy: string;
  must_have_keywords: string[];
  exclusion_keywords: string[];
  posted_within_days: string;
  scoring_weights: ScoringWeights;
}

type FieldErrors = {
  label?: string;
  posted_within_days?: string;
  scoring_weights?: string;
};

function blankTarget(): TargetFormState {
  return {
    label: "",
    role_titles: [],
    alternate_titles: [],
    seniority: [],
    industries: [],
    company_stages: [],
    locations: [],
    remote_policy: "",
    must_have_keywords: [],
    exclusion_keywords: [],
    posted_within_days: "",
    scoring_weights: { ...DEFAULT_SCORING_WEIGHTS }
  };
}

function toTargetForm(target: TargetProfileRecord): TargetFormState {
  return {
    label: target.label,
    role_titles: target.role_titles ?? [],
    alternate_titles: target.alternate_titles ?? [],
    seniority: target.seniority ?? [],
    industries: target.industries ?? [],
    company_stages: target.company_stages ?? [],
    locations: target.locations ?? [],
    remote_policy: target.remote_policy ?? "",
    must_have_keywords: target.must_have_keywords ?? [],
    exclusion_keywords: target.exclusion_keywords ?? [],
    posted_within_days:
      target.posted_within_days === null ||
      target.posted_within_days === undefined
        ? ""
        : String(target.posted_within_days),
    scoring_weights: normalizeScoringWeights(target.scoring_weights_json)
  };
}

function cleanList(values: string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function validate(form: TargetFormState): FieldErrors {
  const errors: FieldErrors = {};
  if (form.label.trim().length === 0) {
    errors.label = "A label is required.";
  }

  const posted = form.posted_within_days.trim();
  if (posted.length > 0) {
    const parsed = Number(posted);
    if (!Number.isInteger(parsed) || parsed < 0) {
      errors.posted_within_days = "Use a whole number of days (0 or more).";
    }
  }

  if (!scoringWeightsValid(form.scoring_weights)) {
    errors.scoring_weights = "Scoring weights must add up to 100%.";
  }

  return errors;
}

function toPayload(form: TargetFormState): TargetProfileInput {
  const posted = form.posted_within_days.trim();
  return {
    label: form.label.trim(),
    role_titles: cleanList(form.role_titles),
    alternate_titles: cleanList(form.alternate_titles),
    seniority: cleanList(form.seniority),
    industries: cleanList(form.industries),
    company_stages: cleanList(form.company_stages),
    locations: cleanList(form.locations),
    remote_policy:
      form.remote_policy.trim().length > 0 ? form.remote_policy.trim() : null,
    must_have_keywords: cleanList(form.must_have_keywords),
    exclusion_keywords: cleanList(form.exclusion_keywords),
    posted_within_days: posted.length > 0 ? Number(posted) : null,
    scoring_weights_json: toScoringWeightsPayload(form.scoring_weights)
  };
}

function BackToSettingsLink() {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        router.push("/settings");
        router.refresh();
      }}
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
      Back to settings
    </Button>
  );
}

export function TargetProfileForm({
  mode,
  targetId
}: {
  mode: "create" | "edit";
  targetId?: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState<TargetFormState | null>(() =>
    mode === "create" ? blankTarget() : null
  );
  const [loading, setLoading] = useState(mode === "edit");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    if (mode !== "edit") {
      return;
    }
    if (!targetId) {
      setLoading(false);
      setNotFound(true);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setNotFound(false);
    try {
      const data = await fetchTargetProfiles();
      const target = data.profiles.find((profile) => profile.id === targetId);
      if (!target) {
        setForm(null);
        setNotFound(true);
        return;
      }
      setForm(toTargetForm(target));
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load the target profile."
      );
    } finally {
      setLoading(false);
    }
  }, [mode, targetId]);

  useEffect(() => {
    void load();
  }, [load]);

  function leaveToList() {
    router.push("/settings");
    router.refresh();
  }

  function updateForm(patch: Partial<TargetFormState>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setStatus(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || saving) {
      return;
    }

    const errors = validate(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setStatus({
        kind: "error",
        message: "Fix the highlighted fields before saving."
      });
      return;
    }

    setSaving(true);
    setStatus(null);
    try {
      const payload = toPayload(form);
      if (mode === "create") {
        await createTargetProfile(payload);
      } else if (targetId) {
        await updateTargetProfile(targetId, payload);
      }
      leaveToList();
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save the target profile."
      });
      setSaving(false);
    }
  }

  if (mode === "edit" && loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-8 text-body-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading target profile…
        </CardContent>
      </Card>
    );
  }

  if (mode === "edit" && loadError) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-6">
          <Alert variant="error">{loadError}</Alert>
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={() => void load()}>
              Retry
            </Button>
            <BackToSettingsLink />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (mode === "edit" && (notFound || !form)) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-6">
          <div>
            <p className="text-title-sm text-ink">Target profile not found</p>
            <p className="mt-1 text-caption text-muted">
              It may have been deleted. Go back to settings to pick another
              target.
            </p>
          </div>
          <BackToSettingsLink />
        </CardContent>
      </Card>
    );
  }

  if (!form) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>
            {mode === "create" ? "Target details" : "Edit target profile"}
          </CardTitle>
          <p className="mt-1 text-caption text-muted">
            Titles, industries, locations, exclusions, and scoring weights used
            to score opportunities.
          </p>
        </div>
        <Badge variant="tierA">
          {mode === "create" ? "Draft" : "Editing"}
        </Badge>
      </CardHeader>

      <CardContent>
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-5"
          noValidate
        >
          {status ? <Alert variant={status.kind}>{status.message}</Alert> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="target-label"
              label="Label"
              required
              aria-required="true"
              value={form.label}
              error={fieldErrors.label}
              onChange={(event) => {
                updateForm({ label: event.target.value });
                setFieldErrors((current) => ({ ...current, label: undefined }));
              }}
              placeholder="Remote design systems roles"
            />
            <TextField
              id="target-remote-policy"
              label="Remote policy"
              value={form.remote_policy}
              onChange={(event) =>
                updateForm({ remote_policy: event.target.value })
              }
              placeholder="remote"
              hint="Free text, for example remote, hybrid, or on-site."
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <TagListField
              id="target-role-titles"
              label="Role titles"
              values={form.role_titles}
              onChange={(role_titles) => updateForm({ role_titles })}
              placeholder="Design Systems Engineer"
            />
            <TagListField
              id="target-alternate-titles"
              label="Alternate titles"
              values={form.alternate_titles}
              onChange={(alternate_titles) => updateForm({ alternate_titles })}
              placeholder="UI Platform Engineer"
            />
            <TagListField
              id="target-seniority"
              label="Seniority"
              values={form.seniority}
              onChange={(seniority) => updateForm({ seniority })}
              placeholder="Senior"
            />
            <TagListField
              id="target-industries"
              label="Industries"
              values={form.industries}
              onChange={(industries) => updateForm({ industries })}
              placeholder="Developer tools"
            />
            <TagListField
              id="target-company-stages"
              label="Company stages"
              values={form.company_stages}
              onChange={(company_stages) => updateForm({ company_stages })}
              placeholder="Series A"
            />
            <TagListField
              id="target-locations"
              label="Locations"
              values={form.locations}
              onChange={(locations) => updateForm({ locations })}
              placeholder="Remote"
            />
            <TagListField
              id="target-must-have"
              label="Must-have keywords"
              values={form.must_have_keywords}
              tone="positive"
              onChange={(must_have_keywords) =>
                updateForm({ must_have_keywords })
              }
              placeholder="accessibility"
            />
            <TagListField
              id="target-exclusions"
              label="Exclusion keywords"
              values={form.exclusion_keywords}
              tone="negative"
              onChange={(exclusion_keywords) =>
                updateForm({ exclusion_keywords })
              }
              placeholder="unpaid"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="target-posted-within-days"
              label="Posted within (days)"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              className="font-mono text-code"
              value={form.posted_within_days}
              error={fieldErrors.posted_within_days}
              onChange={(event) => {
                updateForm({ posted_within_days: event.target.value });
                setFieldErrors((current) => ({
                  ...current,
                  posted_within_days: undefined
                }));
              }}
              placeholder="30"
              hint="Leave empty to accept any posting age."
            />
          </div>

          <ScoringWeightsField
            idPrefix="target-weights"
            value={form.scoring_weights}
            onChange={(scoring_weights) => {
              updateForm({ scoring_weights });
              setFieldErrors((current) => ({
                ...current,
                scoring_weights: undefined
              }));
            }}
          />

          {fieldErrors.scoring_weights ? (
            <p role="alert" className="text-caption font-medium text-semantic-error">
              {fieldErrors.scoring_weights}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-hairline-soft pt-4">
            <Button type="submit" disabled={saving}>
              {saving
                ? "Saving…"
                : mode === "create"
                  ? "Create target"
                  : "Save changes"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={leaveToList}
            >
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
