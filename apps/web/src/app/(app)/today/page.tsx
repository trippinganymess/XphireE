import Link from "next/link";
import { CalendarCheck2, Check, Compass, Import, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const primaryLinkClassName =
  "inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 text-sm font-medium text-white hover:bg-teal-800";
const secondaryLinkClassName =
  "inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50";

const AVAILABLE_NOW = [
  {
    title: "Manual opportunity import",
    detail:
      "Import one opportunity by URL, or paste / upload CSV on Discover. Re-importing the same posting updates it instead of duplicating it.",
  },
  {
    title: "Profile & target setup",
    detail:
      "Configure your user profile, target profiles, and provider status in Settings so later phases have something real to work from.",
  },
] as const;

const COMING_LATER = [
  {
    phase: "Phase 2",
    title: "Automatic discovery",
    detail:
      "ATS boards (Greenhouse, Lever, Ashby) and web search will find opportunities for you. Until then, import is manual only.",
  },
  {
    phase: "Phase 3",
    title: "Research, scoring & dossiers",
    detail:
      "Company briefs, explainable scores, and person dossiers with a deterministic send_gate.",
  },
  {
    phase: "Phase 4",
    title: "Grounded drafts & mail",
    detail:
      "Evidence-cited draft variants and approved sends via your connected mailbox.",
  },
  {
    phase: "Phase 5",
    title: "Daily brief",
    detail:
      "Top 10 ranked opportunities, follow-ups due today, and replies needing attention land here once those systems exist.",
  },
] as const;

export default function TodayPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarCheck2 className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Today</h1>
            <Badge variant="mock">Phase 1 foundation</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            This is an honest Phase 1 starting point — there is no daily brief,
            ranking, or automatic discovery yet, and no counts are shown until
            they are backed by real data. Import opportunities manually and set
            up your profile so later phases have something real to work from.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/discover" className={primaryLinkClassName}>
            <Import className="h-4 w-4" aria-hidden />
            Import opportunities
          </Link>
          <Link href="/settings" className={secondaryLinkClassName}>
            <Settings className="h-4 w-4" aria-hidden />
            Settings
          </Link>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-teal-700" aria-hidden />
              Start with manual import
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="text-sm leading-relaxed text-slate-600">
              Paste a posting URL or import a CSV on Discover. Opportunities you
              add appear in the imported list on that page and are de-duplicated
              server-side, so re-importing the same posting updates it instead
              of creating a copy.
            </p>
            <Link href="/discover" className={primaryLinkClassName}>
              <Compass className="h-4 w-4" aria-hidden />
              Go to manual import
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-teal-700" aria-hidden />
              Set up your workspace
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="text-sm leading-relaxed text-slate-600">
              Add your profile and target criteria, and check provider adapter
              health (active, missing key, or degraded) in Settings. Nothing is
              silently mocked — a missing key is shown as missing.
            </p>
            <Link href="/settings" className={secondaryLinkClassName}>
              <Settings className="h-4 w-4" aria-hidden />
              Open Settings
            </Link>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Available now in Phase 1</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3">
              {AVAILABLE_NOW.map((item) => (
                <li key={item.title} className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-700">
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-slate-900">{item.title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">{item.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Coming in later phases</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3">
              {COMING_LATER.map((item) => (
                <li key={item.title} className="flex items-start justify-between gap-3">
                  <span>
                    <span className="block text-sm font-medium text-slate-900">{item.title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">{item.detail}</span>
                  </span>
                  <Badge variant="mock" className="shrink-0">{item.phase}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <p className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-600">
        Until automatic discovery arrives in Phase 2, nothing here updates on
        its own: the pipeline only contains opportunities you import yourself.
        The daily brief (top opportunities, follow-ups due, and replies) arrives
        in Phase 5, once ranking, sequences, and inbox sync exist.
      </p>
    </div>
  );
}
