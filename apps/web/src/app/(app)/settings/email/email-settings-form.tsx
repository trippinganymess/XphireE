"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent
} from "react";
import type { UserProfileInput } from "@opportunity-os/core";
import Link from "next/link";
import { ArrowLeft, Mail, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchUserProfile, saveUserProfile } from "../api";
import { Alert, TextField } from "../form-fields";
import { OutreachToneFields } from "../outreach-tone-fields";

interface EmailFormState {
  name: string;
  voice_guide: string;
  signature: string;
  compliance_footer: string;
}

function blankForm(): EmailFormState {
  return {
    name: "",
    voice_guide: "",
    signature: "",
    compliance_footer: ""
  };
}

function toForm(profile: UserProfileInput | null): EmailFormState {
  return {
    name: profile?.name ?? "",
    voice_guide: profile?.voice_guide ?? "",
    signature: profile?.signature ?? "",
    compliance_footer: profile?.compliance_footer ?? ""
  };
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toPayload(
  form: EmailFormState,
  profile: UserProfileInput | null
): UserProfileInput {
  return {
    name: (profile?.name ?? form.name).trim(),
    headline: profile?.headline ?? null,
    cv_text: profile?.cv_text ?? null,
    skills_json: profile?.skills_json,
    achievements_json: profile?.achievements_json,
    timezone: profile?.timezone,
    voice_guide: emptyToNull(form.voice_guide),
    signature: emptyToNull(form.signature),
    compliance_footer: emptyToNull(form.compliance_footer)
  };
}

export function EmailSettingsForm() {
  const [profile, setProfile] = useState<UserProfileInput | null>(null);
  const [form, setForm] = useState<EmailFormState>(blankForm);
  const [nameError, setNameError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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
          : "Could not load your email details."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isDirty = useMemo(() => {
    const baseline = toForm(profile);
    return JSON.stringify(form) !== JSON.stringify(baseline);
  }, [form, profile]);

  function updateForm(patch: Partial<EmailFormState>) {
    setForm((current) => ({ ...current, ...patch }));
    setStatus(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!profile && form.name.trim().length === 0) {
      setNameError("Add your name so the email details can be saved.");
      setStatus({
        kind: "error",
        message: "Add your name before saving email details."
      });
      return;
    }

    setSaving(true);
    setStatus(null);
    try {
      const result = await saveUserProfile(toPayload(form, profile));
      setProfile(result.profile);
      setForm(toForm(result.profile));
      setNameError(null);
      setStatus({
        kind: "success",
        message:
          "Email details saved. New drafts will use this voice, signature, and compliance footer."
      });
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save your email details."
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-canvas-soft text-primary">
            <Mail className="h-4 w-4" aria-hidden />
          </div>
          <div>
            <CardTitle>Voice, signature &amp; compliance</CardTitle>
            <p className="mt-1 text-caption text-muted">
              {profile
                ? "Applies to every drafted email. Nothing here is generated or altered."
                : "These details are stored with your profile and used by drafting."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!loading && isDirty ? (
            <Badge variant="missing">Unsaved changes</Badge>
          ) : null}
          <Badge variant={profile ? "active" : "default"}>
            {profile ? "Saved" : "Not set"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-5">
        {loading ? (
          <p role="status" className="text-body-sm text-muted">
            Loading your email details…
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
            className="flex flex-col gap-5"
            noValidate
          >
            {profile === null ? (
              <div className="flex flex-col gap-3">
                <Alert variant="info">
                  No profile saved yet. Add your name and email details below to
                  create one. Name, CV, skills, and time zone can be filled in
                  later on Settings.
                </Alert>
                <TextField
                  id="email-profile-name"
                  label="Name"
                  required
                  aria-required="true"
                  autoComplete="name"
                  value={form.name}
                  error={nameError}
                  onChange={(event) => {
                    updateForm({ name: event.target.value });
                    setNameError(null);
                  }}
                  placeholder="Your full name"
                />
              </div>
            ) : (
              <p className="flex flex-wrap items-center gap-1.5 text-caption text-muted">
                <User className="h-3.5 w-3.5 text-muted" aria-hidden />
                Saving email details for
                <span className="font-medium text-ink">{profile.name}</span>.
              </p>
            )}

            {status ? <Alert variant={status.kind}>{status.message}</Alert> : null}

            <OutreachToneFields
              voiceGuide={form.voice_guide}
              signature={form.signature}
              complianceFooter={form.compliance_footer}
              onVoiceGuideChange={(voice_guide) => updateForm({ voice_guide })}
              onSignatureChange={(signature) => updateForm({ signature })}
              onComplianceFooterChange={(compliance_footer) =>
                updateForm({ compliance_footer })
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline-soft pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save email details"}
                </Button>
                {isDirty ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saving}
                    onClick={() => {
                      setForm(toForm(profile));
                      setNameError(null);
                      setStatus(null);
                    }}
                  >
                    Discard changes
                  </Button>
                ) : null}
              </div>

              <Link
                href="/settings"
                className="inline-flex items-center gap-1 text-caption font-medium text-primary hover:underline"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden />
                Manage name, CV &amp; skills
              </Link>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
