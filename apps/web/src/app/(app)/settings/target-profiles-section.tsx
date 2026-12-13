"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { TargetProfileInput } from "@opportunity-os/core";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  createTargetProfile,
  deleteTargetProfile,
  fetchTargetProfiles,
  updateTargetProfile,
  type TargetProfileRecord
} from "./api";
import { Alert, ListField, TextField } from "./form-fields";
import {
  DEFAULT_SCORING_WEIGHTS,
  ScoringWeightsField,
  normalizeScoringWeights,
  scoringWeightsTotal,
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

type EditingState =
  | { mode: "create" }
  | { mode: "edit"; id: string }
  | null;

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
      errors.posted_within_days =
        "Use a whole number of days (0 or more).";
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

function SummaryChips({
  label,
  values
}: {
  label: string;
  values: string[] | undefined;
}) {
  if (!values || values.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-caption-uppercase text-muted">
        {label}
      </span>
      {values.map((value, index) => (
        <Badge key={`${value}-${index}`}>{value}</Badge>
      ))}
    </div>
  );
}

export function TargetProfilesSection() {
  const [targets, setTargets] = useState<TargetProfileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingState>(null);
  const [form, setForm] = useState<TargetFormState>(blankTarget);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchTargetProfiles();
      setTargets(data.profiles);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load target profiles."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateForm(patch: Partial<TargetFormState>) {
    setForm((current) => ({ ...current, ...patch }));
    setStatus(null);
  }

  function openCreate() {
    setEditing({ mode: "create" });
    setForm(blankTarget());
    setFieldErrors({});
    setStatus(null);
    setConfirmDeleteId(null);
  }

  function openEdit(target: TargetProfileRecord) {
    setEditing({ mode: "edit", id: target.id });
    setForm(toTargetForm(target));
    setFieldErrors({});
    setStatus(null);
    setConfirmDeleteId(null);
  }

  function closeEditor() {
    setEditing(null);
    setForm(blankTarget());
    setFieldErrors({});
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing === null) {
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
      if (editing.mode === "create") {
        const result = await createTargetProfile(payload);
        setTargets((current) => [...current, result.profile]);
        setStatus({
          kind: "success",
          message: `Created “${result.profile.label}”.`
        });
      } else {
        const result = await updateTargetProfile(editing.id, payload);
        setTargets((current) =>
          current.map((target) =>
            target.id === result.profile.id ? result.profile : target
          )
        );
        setStatus({
          kind: "success",
          message: `Saved “${result.profile.label}”.`
        });
      }
      closeEditor();
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save the target profile."
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    setStatus(null);
    try {
      await deleteTargetProfile(id);
      setTargets((current) => current.filter((target) => target.id !== id));
      setConfirmDeleteId(null);
      if (editing?.mode === "edit" && editing.id === id) {
        closeEditor();
      }
      setStatus({ kind: "success", message: "Target profile deleted." });
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not delete the target profile."
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Target profiles</CardTitle>
          <p className="mt-1 text-body-sm text-muted">
            Each target defines the titles, industries, locations, exclusions,
            and scoring weights used to score opportunities.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={openCreate}
          disabled={editing?.mode === "create"}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          New target
        </Button>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {status ? <Alert variant={status.kind}>{status.message}</Alert> : null}

        {editing ? (
          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-4 rounded-md border border-hairline-strong bg-canvas-soft p-4"
            noValidate
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-title-sm text-ink">
                {editing.mode === "create"
                  ? "New target profile"
                  : "Edit target profile"}
              </h3>
              <Badge variant="tierA">
                {editing.mode === "create" ? "Draft" : "Editing"}
              </Badge>
            </div>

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
                  setFieldErrors((current) => ({
                    ...current,
                    label: undefined
                  }));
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
              <ListField
                id="target-role-titles"
                label="Role titles"
                values={form.role_titles}
                onChange={(role_titles) => updateForm({ role_titles })}
                placeholder="Design Systems Engineer"
              />
              <ListField
                id="target-alternate-titles"
                label="Alternate titles"
                values={form.alternate_titles}
                onChange={(alternate_titles) =>
                  updateForm({ alternate_titles })
                }
                placeholder="UI Platform Engineer"
              />
              <ListField
                id="target-seniority"
                label="Seniority"
                values={form.seniority}
                onChange={(seniority) => updateForm({ seniority })}
                placeholder="Senior"
              />
              <ListField
                id="target-industries"
                label="Industries"
                values={form.industries}
                onChange={(industries) => updateForm({ industries })}
                placeholder="Developer tools"
              />
              <ListField
                id="target-company-stages"
                label="Company stages"
                values={form.company_stages}
                onChange={(company_stages) => updateForm({ company_stages })}
                placeholder="Series A"
              />
              <ListField
                id="target-locations"
                label="Locations"
                values={form.locations}
                onChange={(locations) => updateForm({ locations })}
                placeholder="Remote"
              />
              <ListField
                id="target-must-have"
                label="Must-have keywords"
                values={form.must_have_keywords}
                onChange={(must_have_keywords) =>
                  updateForm({ must_have_keywords })
                }
                placeholder="accessibility"
              />
              <ListField
                id="target-exclusions"
                label="Exclusion keywords"
                values={form.exclusion_keywords}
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
              <p role="alert" className="text-caption text-semantic-error">
                {fieldErrors.scoring_weights}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={saving}>
                {saving
                  ? "Saving…"
                  : editing.mode === "create"
                    ? "Create target"
                    : "Save changes"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={closeEditor}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : null}

        {loading ? (
          <p role="status" className="text-body-sm text-muted">
            Loading target profiles…
          </p>
        ) : loadError ? (
          <div className="flex flex-col gap-2">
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
          </div>
        ) : targets.length === 0 ? (
          <div className="rounded-md border border-dashed border-hairline-strong px-4 py-8 text-center">
            <p className="text-body-md font-medium text-body">
              No target profiles yet
            </p>
            <p className="mt-1 text-body-sm text-muted-soft">
              Create one to tell discovery and scoring what you are looking
              for.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {targets.map((target) => {
              const weightsTotal = scoringWeightsTotal(
                normalizeScoringWeights(target.scoring_weights_json)
              );
              const weightsValid = weightsTotal === 100;
              return (
                <li
                  key={target.id}
                  className="rounded-md border border-hairline p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-title-sm text-ink">
                          {target.label}
                        </p>
                        <Badge variant={weightsValid ? "active" : "missing"}>
                          Weights <span className="font-mono text-code">{weightsTotal}%</span>
                        </Badge>
                        {target.remote_policy ? (
                          <Badge>{target.remote_policy}</Badge>
                        ) : null}
                        {target.posted_within_days !== null &&
                        target.posted_within_days !== undefined ? (
                          <Badge>
                            Posted ≤ {target.posted_within_days} days
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEdit(target)}
                        disabled={
                          saving ||
                          (editing?.mode === "edit" &&
                            editing.id === target.id)
                        }
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => setConfirmDeleteId(target.id)}
                        disabled={saving || deletingId === target.id}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-col gap-1.5">
                    <SummaryChips
                      label="Roles"
                      values={target.role_titles}
                    />
                    <SummaryChips
                      label="Alternate"
                      values={target.alternate_titles}
                    />
                    <SummaryChips
                      label="Seniority"
                      values={target.seniority}
                    />
                    <SummaryChips
                      label="Industries"
                      values={target.industries}
                    />
                    <SummaryChips
                      label="Stages"
                      values={target.company_stages}
                    />
                    <SummaryChips
                      label="Locations"
                      values={target.locations}
                    />
                    <SummaryChips
                      label="Must-have"
                      values={target.must_have_keywords}
                    />
                    <SummaryChips
                      label="Exclude"
                      values={target.exclusion_keywords}
                    />
                  </div>

                  {confirmDeleteId === target.id ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3 py-2 text-body-sm text-semantic-error">
                      <span>Delete “{target.label}”?</span>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={deletingId === target.id}
                          onClick={() => void handleDelete(target.id)}
                        >
                          {deletingId === target.id
                            ? "Deleting…"
                            : "Confirm delete"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={deletingId === target.id}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
