import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocalActor } from "@opportunity-os/core";
import { getTodayView, PIPELINE_STAGE_LABELS } from "@opportunity-os/core/dashboard";
import { CalendarCheck2, Compass, Kanban } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { auth } from "@/lib/auth";

const primaryLinkClassName =
  "inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 text-sm font-medium text-white hover:bg-teal-800";
const secondaryLinkClassName =
  "inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(value));
}

function scoreLabel(score: number | null): string {
  return score === null ? "—" : score.toFixed(1);
}

export default async function TodayPage() {
  const session = await auth();
  const actor = await getLocalActor(session?.user?.email);
  if (!actor) redirect("/login");
  const today = await getTodayView(actor);

  const stats = [
    { label: "Active opportunities", value: today.activeOpportunities, detail: `${today.totalOpportunities} total in pipeline` },
    { label: "Follow-ups due today", value: today.followUps.dueTodayCount, detail: `${today.followUps.openCount} open, ${today.followUps.overdueCount} overdue` },
    { label: "Tier A active", value: today.tierAOpportunities, detail: "Highest-priority opportunities" },
    { label: "New this week", value: today.newThisWeek, detail: "Discovered in the last 7 days" }
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarCheck2 className="h-5 w-5 text-teal-700" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Today</h1>
            <Badge variant="active">Live workspace data</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            A workspace-scoped starting point for the day: the highest-ranked current
            opportunities and the follow-ups that need a human decision.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/pipeline" className={secondaryLinkClassName}>
            <Kanban className="h-4 w-4" aria-hidden />
            Open pipeline
          </Link>
          <Link href="/discover" className={primaryLinkClassName}>
            <Compass className="h-4 w-4" aria-hidden />
            Discover
          </Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardContent>
              <p className="text-xs font-medium text-slate-500">{stat.label}</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{stat.value}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">{stat.detail}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle>Focus opportunities</CardTitle>
            <Link href="/pipeline" className="text-xs font-medium text-teal-700 hover:underline">View all</Link>
          </CardHeader>
          <CardContent className="p-0">
            {today.topOpportunities.length === 0 ? (
              <div className="flex flex-col items-start gap-3 px-4 py-6">
                <p className="text-sm text-slate-600">
                  No active opportunities yet. Import a posting URL or CSV to start the pipeline.
                </p>
                <Link href="/discover" className={primaryLinkClassName}>
                  <Compass className="h-4 w-4" aria-hidden />
                  Import opportunities
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table aria-label="Focus opportunities" className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      {["Opportunity", "Company", "Stage", "Tier", "Score"].map((column) => (
                        <th key={column} scope="col" className="px-3 py-2 font-semibold">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {today.topOpportunities.map((opportunity) => (
                      <tr key={opportunity.id} className="border-b border-slate-100">
                        <td className="px-3 py-2 font-medium">
                          <Link href={`/opportunities/${opportunity.id}`} className="text-slate-900 hover:text-teal-800">
                            {opportunity.title}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-slate-700">{opportunity.companyName}</td>
                        <td className="px-3 py-2 text-slate-700">{PIPELINE_STAGE_LABELS[opportunity.stage]}</td>
                        <td className="px-3 py-2">
                          {opportunity.tier ? <Badge variant={opportunity.tier === "A" ? "tierA" : "default"}>{opportunity.tier}</Badge> : "—"}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{scoreLabel(opportunity.score)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle>Follow-ups needing action</CardTitle>
            {today.followUps.overdueCount > 0 && <Badge variant="degraded">{today.followUps.overdueCount} overdue</Badge>}
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {today.followUps.items.length === 0 ? (
              <div className="rounded-md border border-dashed border-slate-300 px-3 py-5 text-center">
                <p className="text-xs font-medium text-slate-600">No open follow-ups</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  Follow-ups created from reply threads appear here when they are due.
                </p>
                <Link href="/inbox" className="mt-2 inline-block text-[11px] font-medium text-teal-700 hover:underline">
                  Open inbox
                </Link>
              </div>
            ) : today.followUps.items.map((item) => (
              <article key={item.id} className="rounded-md border border-slate-200 px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900">{item.personName}</p>
                    <p className="truncate text-[11px] text-slate-600">{item.threadSubject}</p>
                  </div>
                  <Badge variant={item.overdue ? "degraded" : item.dueToday ? "missing" : "default"}>
                    {item.overdue ? "Overdue" : item.dueToday ? "Due today" : formatDate(item.dueAt)}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-600">
                  <span className="font-medium capitalize text-slate-700">{item.actionType.replaceAll("_", " ")}</span>
                  {" "}· due {formatDate(item.dueAt)}
                </p>
                {item.note && <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">{item.note}</p>}
                <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] font-medium">
                  {item.opportunityId ? (
                    <Link href={`/opportunities/${item.opportunityId}`} className="text-teal-700 hover:underline">
                      {item.companyName ?? "Opportunity"}
                    </Link>
                  ) : null}
                  <Link href="/inbox" className="text-teal-700 hover:underline">Open thread</Link>
                </div>
              </article>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle>Pipeline snapshot</CardTitle>
          <Link href="/pipeline" className="text-xs font-medium text-teal-700 hover:underline">Open board</Link>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
          {today.stageCounts.map((column) => (
            <div key={column.stage} className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2">
              <p className="text-[11px] font-medium text-slate-500">{column.label}</p>
              <p className="text-lg font-semibold text-slate-900">{column.count}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
