"use client";

import { MailCheck } from "lucide-react";
import { TextField, TextareaField } from "./form-fields";

export function OutreachToneFields({
  voiceGuide,
  signature,
  complianceFooter,
  onVoiceGuideChange,
  onSignatureChange,
  onComplianceFooterChange
}: {
  voiceGuide: string;
  signature: string;
  complianceFooter: string;
  onVoiceGuideChange: (value: string) => void;
  onSignatureChange: (value: string) => void;
  onComplianceFooterChange: (value: string) => void;
}) {
  const hasPreview =
    signature.trim().length > 0 || complianceFooter.trim().length > 0;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-caption-uppercase uppercase text-muted">
          Outreach voice &amp; compliance
        </h3>
        <p className="mt-0.5 text-caption text-muted">
          Controls tone, email sign-off, and mandatory opt-out text in drafted messages.
        </p>
      </div>

      <TextareaField
        id="profile-voice"
        label="Voice guide"
        rows={3}
        hint="Tone and phrasing rules the writing agent must follow."
        value={voiceGuide}
        onChange={(event) => onVoiceGuideChange(event.target.value)}
        placeholder="Use concise, specific language. Lead with the shared professional topic."
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="profile-signature"
          label="Signature"
          value={signature}
          onChange={(event) => onSignatureChange(event.target.value)}
          placeholder="Best, Alex"
          hint="Closing line appended to outbound emails."
        />
        <TextareaField
          id="profile-compliance"
          label="Compliance footer"
          rows={2}
          hint="Included in outreach so recipients can opt out."
          value={complianceFooter}
          onChange={(event) => onComplianceFooterChange(event.target.value)}
          placeholder="If you prefer to skip future follow-ups, please let me know."
        />
      </div>

      {hasPreview ? (
        <div className="rounded-md border border-hairline bg-canvas-soft p-3.5">
          <div className="flex items-center gap-1.5 text-caption font-medium text-muted">
            <MailCheck className="h-3.5 w-3.5 text-primary" aria-hidden />
            <span>Email sign-off preview</span>
          </div>
          <div className="mt-2 whitespace-pre-wrap border-l-2 border-hairline-strong pl-3 text-body-sm text-ink">
            {signature.trim() ? <p>{signature.trim()}</p> : null}
            {complianceFooter.trim() ? (
              <p className="mt-2 text-caption text-muted">
                {complianceFooter.trim()}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
