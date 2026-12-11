import Link from "next/link";
import { Compass, Settings, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LinkedInIntakeSection } from "./linkedin-intake-section";

const DOSSIER_TABS = ["Known", "Inferred", "Unknown"] as const;

const PROVENANCE_FIELDS = [
  "claim",
  "source_url",
  "evidence_id",
  "retrieved_at",
  "confidence",
  "provenance",
  "expires_at",
] as const;

const linkClassName =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50";

export default function ContactsPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Users className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Contacts
            </h1>
            <Badge variant="active">Manual LinkedIn intake</Badge>
            <Badge variant="mock">Dossier preview — Phase 3</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Add people yourself by LinkedIn profile URL or your
            Connections.csv export — no LinkedIn access is used. Person
            dossiers, verified contact points, and suppression controls
            arrive in Phase 3; the preview below shows that layout.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/discover" className={linkClassName}>
            <Compass className="h-3.5 w-3.5" aria-hidden />
            Discover
          </Link>
          <Link href="/settings" className={linkClassName}>
            <Settings className="h-3.5 w-3.5" aria-hidden />
            Settings
          </Link>
        </div>
      </div>

      <LinkedInIntakeSection />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Latest Person Dossier preview</CardTitle>
            <div className="flex gap-1.5">
              {DOSSIER_TABS.map((tab) => (
                <Badge
                  key={tab}
                  variant={tab === "Known" ? "active" : "default"}
                >
                  {tab}
                </Badge>
              ))}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-medium text-slate-800">Send gate</span>
              <Badge variant="degraded">Blocked until a dossier exists</Badge>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              Every dossier fact carries seven provenance fields. Missing
              attributes stay in{" "}
              <span className="font-medium text-slate-800">Unknown</span> —
              never fabricated.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PROVENANCE_FIELDS.map((field) => (
                <span
                  key={field}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-600"
                >
                  {field}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Touchpoints &amp; suppression preview</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="rounded-md border border-dashed border-slate-300 px-3 py-4 text-center">
              <p className="text-xs font-medium text-slate-500">
                No touchpoint timeline yet
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Conversation history appears here in Phase 3
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 text-xs">
              <span className="font-medium text-slate-800">
                Suppression toggle
              </span>
              <Badge>Unavailable — no contact selected</Badge>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              Suppressed contacts (bounced, opted out, do-not-contact) are
              hard-blocked from approval and sending by the deterministic
              send gate.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
