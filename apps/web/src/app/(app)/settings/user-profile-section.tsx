"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { UserProfileInput } from "@opportunity-os/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  deleteUserProfile,
  fetchUserProfile,
  saveUserProfile
} from "./api";
import { Alert, ListField, TextField, TextareaField } from "./form-fields";

const TIMEZONE_SUGGESTIONS = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney"
] as const;

interface UserProfileFormState {
  name: string;
  headline: string;
  cv_text: string;
  skills_json: string[];
  achievements_json: string[];
  voice_guide: string;
  signature: string;
  timezone: string;
  compliance_footer: string;
}

type FieldErrors = {
  name?: string;
  timezone?: string;
};

function blankForm(): UserProfileFormState {
  return {
    name: "",
    headline: "",
    cv_text: "",
    skills_json: [],
    achievements_json: [],
    voice_guide: "",
    signature: "",
    timezone: "",
    compliance_footer: ""
  };
}

function toForm(profile: UserProfileInput | null): UserProfileFormState {
  return {
    name: profile?.name ?? "",
    headline: profile?.headline ?? "",
    cv_text: profile?.cv_text ?? "",
    skills_json: profile?.skills_json ?? [],
    achievements_json: profile?.achievements_json ?? [],
    voice_guide: profile?.voice_guide ?? "",
    signature: profile?.signature ?? "",
    timezone: profile?.timezone ?? "",
    compliance_footer: profile?.compliance_footer ?? ""
  };
}

function cleanList(values: string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function validate(form: UserProfileFormState): FieldErrors {
  const errors: FieldErrors = {};
  if (form.name.trim().length === 0) {
    errors.name = "Name is required.";
  }
  const timezone = form.timezone.trim();
  if (timezone.length > 0 && !isValidTimeZone(timezone)) {
    errors.timezone =
      "Use a valid IANA time zone, for example America/New_York.";
  }
  return errors;
}

function toPayload(form: UserProfileFormState): UserProfileInput {
  const payload: UserProfileInput = {
    name: form.name.trim(),
    headline: emptyToNull(form.headline),
    cv_text: emptyToNull(form.cv_text),
    skills_json: cleanList(form.skills_json),
    achievements_json: cleanList(form.achievements_json),
    voice_guide: emptyToNull(form.voice_guide),
    signature: emptyToNull(form.signature),
    compliance_footer: emptyToNull(form.compliance_footer)
  };
  const timezone = form.timezone.trim();
  if (timezone.length > 0) {
    payload.timezone = timezone;
  }
  return payload;
}

export function UserProfileSection() {
  const [profile, setProfile] = useState<UserProfileInput | null>(null);
  const [form, setForm] = useState<UserProfileFormState>(blankForm);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchUserProfile();
      setProfile(data.profile);
      setForm(toForm(data.profile));
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load your profile."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateForm(patch: Partial<UserProfileFormState>) {
    setForm((current) => ({ ...current, ...patch }));
    setStatus(null);
  }

  function clearFieldError(field: keyof FieldErrors) {
    setFieldErrors((current) => {
      if (current[field] === undefined) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
      const result = await saveUserProfile(toPayload(form));
      setProfile(result.profile);
      setForm(toForm(result.profile));
      setStatus({
        kind: "success",
        message: "Profile saved. Later phases will use these details."
      });
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Could not save the profile."
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setStatus(null);
    try {
      await deleteUserProfile();
      setProfile(null);
      setForm(blankForm());
      setConfirmDelete(false);
      setStatus({ kind: "success", message: "Profile cleared." });
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Could not delete the profile."
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Your profile</CardTitle>
          <p className="mt-1 text-body-sm text-muted">
            Used by scoring, dossiers, and grounded drafting. Fields left empty
            stay empty — nothing is invented.
          </p>
        </div>
        <Badge variant={profile ? "active" : "default"}>
          {profile ? "Saved" : "Not set"}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {loading ? (
          <p role="status" className="text-body-sm text-muted">
            Loading your profile…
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
        ) : (
          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-4"
            noValidate
          >
            {profile === null ? (
              <Alert variant="info">
                No profile saved yet. Fill in the fields below and save to
                create one.
              </Alert>
            ) : null}

            {status ? (
              <Alert variant={status.kind}>{status.message}</Alert>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="profile-name"
                label="Name"
                required
                aria-required="true"
                autoComplete="name"
                value={form.name}
                error={fieldErrors.name}
                onChange={(event) => {
                  updateForm({ name: event.target.value });
                  clearFieldError("name");
                }}
                placeholder="Your full name"
              />
              <TextField
                id="profile-timezone"
                label="Time zone"
                list="profile-timezone-options"
                hint="IANA time zone used for business hours and scheduled sends."
                value={form.timezone}
                className="font-mono text-code"
                error={fieldErrors.timezone}
                onChange={(event) => {
                  updateForm({ timezone: event.target.value });
                  clearFieldError("timezone");
                }}
                placeholder="America/New_York"
              />
            </div>

            <TextField
              id="profile-headline"
              label="Headline"
              value={form.headline}
              onChange={(event) =>
                updateForm({ headline: event.target.value })
              }
              placeholder="Frontend engineer focused on accessible design systems"
            />

            <TextareaField
              id="profile-cv"
              label="CV / experience"
              rows={5}
              hint="Plain text. This is treated as your own trusted profile data."
              value={form.cv_text}
              onChange={(event) => updateForm({ cv_text: event.target.value })}
              placeholder="Roles, projects, and outcomes that grounding can cite."
            />

            <ListField
              id="profile-skills"
              label="Skills"
              hint="Short skill names, one per row."
              values={form.skills_json}
              onChange={(skills_json) => updateForm({ skills_json })}
              placeholder="TypeScript"
              addLabel="Add skill"
            />

            <ListField
              id="profile-achievements"
              label="Achievements"
              hint="Concrete outcomes you are comfortable referencing."
              values={form.achievements_json}
              onChange={(achievements_json) =>
                updateForm({ achievements_json })
              }
              placeholder="Established an accessibility review for shared UI components."
              addLabel="Add achievement"
            />

            <TextareaField
              id="profile-voice"
              label="Voice guide"
              rows={3}
              hint="Tone and phrasing rules the writing agent must follow."
              value={form.voice_guide}
              onChange={(event) =>
                updateForm({ voice_guide: event.target.value })
              }
              placeholder="Use concise, specific language. Lead with the shared professional topic."
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="profile-signature"
                label="Signature"
                value={form.signature}
                onChange={(event) =>
                  updateForm({ signature: event.target.value })
                }
                placeholder="How you sign emails"
              />
            </div>

            <TextareaField
              id="profile-compliance"
              label="Compliance footer"
              rows={2}
              hint="Included in outreach so recipients can opt out."
              value={form.compliance_footer}
              onChange={(event) =>
                updateForm({ compliance_footer: event.target.value })
              }
              placeholder="If you prefer to skip future follow-ups, please let me know."
            />

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={saving || deleting}>
                {saving
                  ? "Saving…"
                  : profile
                    ? "Save profile"
                    : "Create profile"}
              </Button>
              {profile ? (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={saving || deleting}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete profile
                </Button>
              ) : null}
            </div>

            {confirmDelete ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3 py-2 text-body-sm text-semantic-error">
                <span>
                  Delete this profile? Target profiles are not affected.
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={deleting}
                    onClick={() => void handleDelete()}
                  >
                    {deleting ? "Deleting…" : "Confirm delete"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            <datalist id="profile-timezone-options">
              {TIMEZONE_SUGGESTIONS.map((timezone) => (
                <option key={timezone} value={timezone} />
              ))}
            </datalist>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
