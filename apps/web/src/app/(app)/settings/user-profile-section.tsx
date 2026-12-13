"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { UserProfileInput } from "@opportunity-os/core";
import Link from "next/link";
import { ChevronRight, Globe, Mail, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  deleteUserProfile,
  fetchUserProfile,
  saveUserProfile
} from "./api";
import {
  Alert,
  ListField,
  TagListField,
  TextField,
  TextareaField
} from "./form-fields";

// Curated IANA zones covering every region. Merged at runtime with
// Intl.supportedValuesOf("timeZone") where the runtime exposes it, so
// the datalist offers every standard zone even on older engines.
const CURATED_TIMEZONES: readonly string[] = [
  "UTC",
  // Americas
  "Pacific/Pago_Pago",
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Juneau",
  "America/Los_Angeles",
  "America/Tijuana",
  "America/Phoenix",
  "America/Denver",
  "America/Edmonton",
  "America/Boise",
  "America/Chicago",
  "America/Mexico_City",
  "America/Monterrey",
  "America/Chihuahua",
  "America/Ojinaga",
  "America/Hermosillo",
  "America/Guatemala",
  "America/Belize",
  "America/El_Salvador",
  "America/Tegucigalpa",
  "America/Managua",
  "America/Costa_Rica",
  "America/Panama",
  "America/Havana",
  "America/Nassau",
  "America/Jamaica",
  "America/Port-au-Prince",
  "America/Santo_Domingo",
  "America/Puerto_Rico",
  "America/Port_of_Spain",
  "America/Barbados",
  "America/Curacao",
  "America/Aruba",
  "America/Antigua",
  "America/Anguilla",
  "America/Montserrat",
  "America/Grenada",
  "America/Dominica",
  "America/St_Lucia",
  "America/St_Vincent",
  "America/St_Kitts",
  "America/Tortola",
  "America/Bogota",
  "America/Lima",
  "America/Guayaquil",
  "America/Caracas",
  "America/La_Paz",
  "America/Santiago",
  "America/Asuncion",
  "America/Montevideo",
  "America/Argentina/Buenos_Aires",
  "America/Argentina/Cordoba",
  "America/Argentina/Salta",
  "America/Argentina/Mendoza",
  "America/Argentina/Ushuaia",
  "America/Sao_Paulo",
  "America/Recife",
  "America/Fortaleza",
  "America/Bahia",
  "America/Manaus",
  "America/Cuiaba",
  "America/Campo_Grande",
  "America/Porto_Velho",
  "America/Rio_Branco",
  "America/Noronha",
  "America/Paramaribo",
  "America/Cayenne",
  "America/Guyana",
  "America/St_Johns",
  "America/Halifax",
  "America/Glace_Bay",
  "America/Moncton",
  "America/Toronto",
  "America/Nipigon",
  "America/Thunder_Bay",
  "America/Iqaluit",
  "America/Winnipeg",
  "America/Regina",
  "America/Swift_Current",
  "America/Whitehorse",
  "America/Yellowknife",
  "America/Inuvik",
  "America/Dawson_Creek",
  "America/Creston",
  "America/Vancouver",
  "America/Fort_Nelson",
  "America/Dawson",
  "America/Nuuk",
  "America/Scoresbysund",
  "America/Miquelon",
  // Europe
  "Europe/London",
  "Europe/Dublin",
  "Europe/Lisbon",
  "Europe/Madrid",
  "Europe/Paris",
  "Europe/Brussels",
  "Europe/Amsterdam",
  "Europe/Luxembourg",
  "Europe/Monaco",
  "Europe/Berlin",
  "Europe/Zurich",
  "Europe/Vienna",
  "Europe/Rome",
  "Europe/Malta",
  "Europe/Copenhagen",
  "Europe/Oslo",
  "Europe/Stockholm",
  "Europe/Helsinki",
  "Europe/Tallinn",
  "Europe/Riga",
  "Europe/Vilnius",
  "Europe/Warsaw",
  "Europe/Prague",
  "Europe/Bratislava",
  "Europe/Budapest",
  "Europe/Ljubljana",
  "Europe/Zagreb",
  "Europe/Belgrade",
  "Europe/Sarajevo",
  "Europe/Skopje",
  "Europe/Podgorica",
  "Europe/Tirane",
  "Europe/Athens",
  "Europe/Sofia",
  "Europe/Bucharest",
  "Europe/Chisinau",
  "Europe/Kyiv",
  "Europe/Minsk",
  "Europe/Moscow",
  "Europe/Kaliningrad",
  "Europe/Samara",
  "Europe/Saratov",
  "Europe/Volgograd",
  "Europe/Astrakhan",
  "Europe/Ulyanovsk",
  "Europe/Istanbul",
  "Europe/Gibraltar",
  "Europe/Guernsey",
  "Europe/Jersey",
  "Europe/Isle_of_Man",
  "Europe/Andorra",
  "Europe/Vaduz",
  "Europe/San_Marino",
  "Atlantic/Azores",
  "Atlantic/Madeira",
  "Atlantic/Canary",
  "Atlantic/Reykjavik",
  "Atlantic/Faroe",
  "Arctic/Longyearbyen",
  // Middle East
  "Asia/Jerusalem",
  "Asia/Beirut",
  "Asia/Amman",
  "Asia/Damascus",
  "Asia/Baghdad",
  "Asia/Riyadh",
  "Asia/Kuwait",
  "Asia/Qatar",
  "Asia/Bahrain",
  "Asia/Dubai",
  "Asia/Muscat",
  "Asia/Aden",
  "Asia/Tehran",
  "Asia/Baku",
  "Asia/Tbilisi",
  "Asia/Yerevan",
  // Asia
  "Asia/Kabul",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Colombo",
  "Asia/Kathmandu",
  "Asia/Dhaka",
  "Asia/Yangon",
  "Asia/Bangkok",
  "Asia/Vientiane",
  "Asia/Phnom_Penh",
  "Asia/Ho_Chi_Minh",
  "Asia/Kuala_Lumpur",
  "Asia/Singapore",
  "Asia/Brunei",
  "Asia/Manila",
  "Asia/Jakarta",
  "Asia/Pontianak",
  "Asia/Makassar",
  "Asia/Jayapura",
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Macau",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Pyongyang",
  "Asia/Ulaanbaatar",
  "Asia/Almaty",
  "Asia/Aqtobe",
  "Asia/Atyrau",
  "Asia/Oral",
  "Asia/Qyzylorda",
  "Asia/Bishkek",
  "Asia/Tashkent",
  "Asia/Dushanbe",
  "Asia/Ashgabat",
  "Asia/Novosibirsk",
  "Asia/Krasnoyarsk",
  "Asia/Irkutsk",
  "Asia/Yakutsk",
  "Asia/Vladivostok",
  "Asia/Magadan",
  "Asia/Kamchatka",
  // Africa
  "Africa/Casablanca",
  "Africa/El_Aaiun",
  "Africa/Algiers",
  "Africa/Tunis",
  "Africa/Tripoli",
  "Africa/Cairo",
  "Africa/Khartoum",
  "Africa/Juba",
  "Africa/Addis_Ababa",
  "Africa/Asmara",
  "Africa/Djibouti",
  "Africa/Mogadishu",
  "Africa/Nairobi",
  "Africa/Kampala",
  "Africa/Dar_es_Salaam",
  "Africa/Kigali",
  "Africa/Bujumbura",
  "Africa/Lusaka",
  "Africa/Harare",
  "Africa/Maputo",
  "Africa/Blantyre",
  "Africa/Johannesburg",
  "Africa/Maseru",
  "Africa/Mbabane",
  "Africa/Gaborone",
  "Africa/Windhoek",
  "Africa/Kinshasa",
  "Africa/Brazzaville",
  "Africa/Luanda",
  "Africa/Lagos",
  "Africa/Accra",
  "Africa/Abidjan",
  "Africa/Dakar",
  "Africa/Bamako",
  "Africa/Ouagadougou",
  "Africa/Niamey",
  "Africa/Banjul",
  "Africa/Bissau",
  "Africa/Conakry",
  "Africa/Freetown",
  "Africa/Monrovia",
  "Africa/Lome",
  "Africa/Porto-Novo",
  "Africa/Ndjamena",
  "Africa/Douala",
  "Africa/Libreville",
  "Africa/Malabo",
  "Africa/Bangui",
  "Africa/Sao_Tome",
  "Africa/Ceuta",
  "Indian/Antananarivo",
  "Indian/Mauritius",
  "Indian/Reunion",
  "Indian/Mayotte",
  "Indian/Comoro",
  "Indian/Mahe",
  "Indian/Maldives",
  // Australia & Pacific
  "Australia/Perth",
  "Australia/Eucla",
  "Australia/Darwin",
  "Australia/Adelaide",
  "Australia/Broken_Hill",
  "Australia/Brisbane",
  "Australia/Lindeman",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Hobart",
  "Australia/Lord_Howe",
  "Pacific/Auckland",
  "Pacific/Chatham",
  "Pacific/Fiji",
  "Pacific/Norfolk",
  "Pacific/Guam",
  "Pacific/Saipan",
  "Pacific/Port_Moresby",
  "Pacific/Noumea",
  "Pacific/Guadalcanal",
  "Pacific/Efate",
  "Pacific/Tongatapu",
  "Pacific/Apia",
  "Pacific/Kiritimati",
  "Pacific/Tahiti",
  "Pacific/Rarotonga",
  "Pacific/Niue",
  "Pacific/Palau",
  "Pacific/Pohnpei",
  "Pacific/Kwajalein",
  "Pacific/Majuro",
  "Pacific/Funafuti",
  "Pacific/Tarawa",
  "Pacific/Wallis"
];

function mergeSupportedTimeZones(curated: readonly string[]): string[] {
  const merged = new Set(curated);
  try {
    const intlWithSupportedValues = Intl as typeof Intl & {
      supportedValuesOf?: (key: "timeZone") => string[];
    };
    const supported = intlWithSupportedValues.supportedValuesOf?.("timeZone");
    if (Array.isArray(supported)) {
      for (const timeZone of supported) {
        merged.add(timeZone);
      }
    }
  } catch {
    // Older runtimes: fall back to the curated list only.
  }
  return [...merged];
}

interface UserProfileFormState {
  name: string;
  headline: string;
  cv_text: string;
  skills_json: string[];
  achievements_json: string[];
  timezone: string;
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
    timezone: ""
  };
}

function toForm(profile: UserProfileInput | null): UserProfileFormState {
  return {
    name: profile?.name ?? "",
    headline: profile?.headline ?? "",
    cv_text: profile?.cv_text ?? "",
    skills_json: profile?.skills_json ?? [],
    achievements_json: profile?.achievements_json ?? [],
    timezone: profile?.timezone ?? ""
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

function toPayload(
  form: UserProfileFormState,
  profile: UserProfileInput | null
): UserProfileInput {
  const payload: UserProfileInput = {
    name: form.name.trim(),
    headline: emptyToNull(form.headline),
    cv_text: emptyToNull(form.cv_text),
    skills_json: cleanList(form.skills_json),
    achievements_json: cleanList(form.achievements_json),
    // Email details live on /settings/email. Preserve whatever is stored so
    // saving identity fields here never wipes the voice guide or signature.
    voice_guide: profile?.voice_guide ?? null,
    signature: profile?.signature ?? null,
    compliance_footer: profile?.compliance_footer ?? null
  };
  const timezone = form.timezone.trim();
  if (timezone.length > 0) {
    payload.timezone = timezone;
  }
  return payload;
}

export function UserProfileSection({
  onStatusChange
}: {
  onStatusChange?: (saved: boolean) => void;
}) {
  const [profile, setProfile] = useState<UserProfileInput | null>(null);
  const [form, setForm] = useState<UserProfileFormState>(blankForm);
  const [timeZoneOptions, setTimeZoneOptions] = useState<string[]>(() => [
    ...CURATED_TIMEZONES
  ]);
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
      onStatusChange?.(data.profile !== null);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load your profile."
      );
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Read the platform's full IANA list after mount so server render and
    // hydration stay identical even when ICU data differs.
    setTimeZoneOptions(mergeSupportedTimeZones(CURATED_TIMEZONES));
  }, []);

  const isDirty = useMemo(() => {
    const baseline = toForm(profile);
    return JSON.stringify(form) !== JSON.stringify(baseline);
  }, [form, profile]);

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

  function detectBrowserTimezone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && isValidTimeZone(tz)) {
        updateForm({ timezone: tz });
        clearFieldError("timezone");
      }
    } catch {
      // Ignore if environment lacks resolvedOptions().timeZone
    }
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
      const result = await saveUserProfile(toPayload(form, profile));
      setProfile(result.profile);
      setForm(toForm(result.profile));
      onStatusChange?.(true);
      setStatus({
        kind: "success",
        message: "Profile saved. Scoring, dossiers, and drafting will use these details."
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
      onStatusChange?.(false);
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

  const cvCharCount = form.cv_text.trim().length;

  return (
    <section id="your-profile" className="scroll-mt-6">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-canvas-soft text-primary">
              <User className="h-4 w-4" aria-hidden />
            </div>
            <div>
              <CardTitle>Your profile</CardTitle>
              <p className="mt-1 text-caption text-muted">
                Used by scoring, dossiers, and grounded drafting. Fields left empty
                stay empty — nothing is invented.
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
              className="flex flex-col gap-5"
              noValidate
            >
              {profile === null ? (
                <Alert variant="info">
                  No profile saved yet. Fill in your name and background below to
                  ground scoring and outreach drafts.
                </Alert>
              ) : null}

              {status ? (
                <Alert variant={status.kind}>{status.message}</Alert>
              ) : null}

              <div className="flex flex-col gap-4">
                <div>
                  <h3 className="text-caption-uppercase uppercase text-muted">
                    Identity &amp; background
                  </h3>
                  <p className="mt-0.5 text-caption text-muted">
                    Core details cited when matching opportunities and drafting intros.
                  </p>
                </div>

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
                    labelAction={
                      <button
                        type="button"
                        onClick={detectBrowserTimezone}
                        className="inline-flex cursor-pointer items-center gap-1 text-caption font-medium text-primary hover:underline"
                      >
                        <Globe className="h-3 w-3" aria-hidden />
                        Use local
                      </button>
                    }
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
                  labelAction={
                    cvCharCount > 0 ? (
                      <span className="font-mono text-code text-muted">
                        {cvCharCount.toLocaleString()} chars
                      </span>
                    ) : null
                  }
                  value={form.cv_text}
                  onChange={(event) => updateForm({ cv_text: event.target.value })}
                  placeholder="Roles, projects, and outcomes that grounding can cite."
                />

                <TagListField
                  id="profile-skills"
                  label="Skills"
                  hint="Short skill names added as cancelable pills."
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
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline-soft pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" disabled={saving || deleting}>
                    {saving
                      ? "Saving…"
                      : profile
                        ? "Save profile"
                        : "Create profile"}
                  </Button>
                  {isDirty && profile ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving || deleting}
                      onClick={() => {
                        setForm(toForm(profile));
                        setFieldErrors({});
                        setStatus(null);
                      }}
                    >
                      Discard changes
                    </Button>
                  ) : null}
                </div>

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
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3.5 py-2.5 text-body-sm text-semantic-error">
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

              <Link
                href="/settings/email"
                className="group flex flex-wrap items-center justify-between gap-3 rounded-md border border-hairline bg-canvas-soft px-4 py-3 text-body-sm transition-colors hover:border-hairline-strong hover:bg-surface-card"
              >
                <span className="flex min-w-0 items-start gap-2.5">
                  <Mail
                    className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                    aria-hidden
                  />
                  <span>
                    <span className="font-medium text-ink">
                      Email details
                    </span>
                    <span className="text-muted">
                      {" "}
                      — configure voice guide, signature &amp; compliance footer.
                    </span>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-caption font-medium text-primary">
                  Configure
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                </span>
              </Link>

              <datalist id="profile-timezone-options">
                {timeZoneOptions.map((timezone) => (
                  <option key={timezone} value={timezone} />
                ))}
              </datalist>
            </form>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
