import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocalActor } from "@opportunity-os/core";
import { getTodayView, PIPELINE_STAGE_LABELS } from "@opportunity-os/core/dashboard";
import { CalendarCheck2, Compass, Kanban } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { auth } from "@/lib/auth";

const primaryLinkClassName =
  "inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-[18px] text-button text-on-primary transition-colors hover:bg-primary-active";
const secondaryLinkClassName =
  "inline-flex h-10 items-center gap-1.5 rounded-md border border-hairline-strong bg-surface-card px-[17px] text-button text-ink transition-colors hover:bg-canvas-soft";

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
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <CalendarCheck2 className="h-5 w-5 text-primary" aria-hidden />
            <h1 className="text-display-md text-ink">Today</h1>
            <Badge variant="active">Live workspace data</Badge>
          </div>
          <p className="mt-1.5 max-w-2xl text-body-sm text-body">
            A workspace-scoped starting point for the day: the highest-ranked current
            opportunities and the follow-ups that need a human decision.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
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

      <div className="grid grid-cols-4 gap-4">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardContent>
              <p className="text-caption-uppercase text-muted">{stat.label}</p>
              <p className="mt-2 font-mono text-display-md text-ink">{stat.value}</p>
              <p className="mt-1 text-caption text-muted">{stat.detail}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-5 gap-4">
        <Card className="col-span-3">
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle>Focus opportunities</CardTitle>
            <Link href="/pipeline" className="text-caption text-primary hover:underline">View all</Link>
          </CardHeader>
          <CardContent className="p-0">
            {today.topOpportunities.length === 0 ? (
              <div className="flex flex-col items-start gap-3 px-5 py-6">
                <p className="text-body-sm text-body">
                  No active opportunities yet. Import a posting URL or CSV to start the pipeline.
                </p>
                <Link href="/discover" className={primaryLinkClassName}>
                  <Compass className="h-4 w-4" aria-hidden />
                  Import opportunities
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table aria-label="Focus opportunities" className="w-full text-left text-body-sm">
                  <thead>
                    <tr className="border-b border-hairline bg-canvas-soft text-muted">
                      {["Opportunity", "Company", "Stage", "Tier", "Score"].map((column) => (
                        <th key={column} scope="col" className="px-4 py-2.5 text-caption-uppercase">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {today.topOpportunities.map((opportunity) => (
                      <tr key={opportunity.id} className="border-b border-hairline-soft last:border-0 hover:bg-canvas-soft">
                        <td className="px-4 py-2.5 font-medium">
                          <Link href={`/opportunities/${opportunity.id}`} className="text-ink hover:text-primary">
                            {opportunity.title}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-body">{opportunity.companyName}</td>
                        <td className="px-4 py-2.5 text-body">{PIPELINE_STAGE_LABELS[opportunity.stage]}</td>
                        <td className="px-4 py-2.5">
                          {opportunity.tier ? <Badge variant={opportunity.tier === "A" ? "tierA" : "default"}>{opportunity.tier}</Badge> : "—"}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-code text-ink">{scoreLabel(opportunity.score)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="col-span-2">
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle>Follow-ups needing action</CardTitle>
            {today.followUps.overdueCount > 0 && <Badge variant="degraded">{today.followUps.overdueCount} overdue</Badge>}
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {today.followUps.items.length === 0 ? (
              <div className="rounded-md border border-dashed border-hairline-strong px-3 py-5 text-center">
                <p className="text-body-sm font-medium text-ink">No open follow-ups</p>
                <p className="mt-1 text-caption leading-relaxed text-muted">
                  Follow-ups created from reply threads appear here when they are due.
                </p>
                <Link href="/inbox" className="mt-2 inline-block text-caption text-primary hover:underline">
                  Open inbox
                </Link>
              </div>
            ) : today.followUps.items.map((item) => (
              <article key={item.id} className="rounded-md border border-hairline px-3.5 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-body-sm font-medium text-ink">{item.personName}</p>
                    <p className="truncate text-caption text-muted">{item.threadSubject}</p>
                  </div>
                  <Badge variant={item.overdue ? "degraded" : item.dueToday ? "missing" : "default"}>
                    {item.overdue ? "Overdue" : item.dueToday ? "Due today" : formatDate(item.dueAt)}
                  </Badge>
                </div>
                <p className="mt-2 text-caption text-muted">
                  <span className="font-medium capitalize text-body">{item.actionType.replaceAll("_", " ")}</span>
                  {" "}· due {formatDate(item.dueAt)}
                </p>
                {item.note && <p className="mt-1 line-clamp-2 text-caption text-muted">{item.note}</p>}
                <div className="mt-2 flex flex-wrap gap-3 text-caption">
                  {item.opportunityId ? (
                    <Link href={`/opportunities/${item.opportunityId}`} className="text-primary hover:underline">
                      {item.companyName ?? "Opportunity"}
                    </Link>
                  ) : null}
                  <Link href="/inbox" className="text-primary hover:underline">Open thread</Link>
                </div>
              </article>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle>Pipeline snapshot</CardTitle>
          <Link href="/pipeline" className="text-caption text-primary hover:underline">Open board</Link>
        </CardHeader>
        <CardContent className="grid grid-cols-8 gap-2.5">
          {today.stageCounts.map((column) => (
            <div key={column.stage} className="rounded-md border border-hairline bg-canvas-soft px-3 py-2.5">
              <p className="text-caption-uppercase text-muted">{column.label}</p>
              <p className="mt-1 font-mono text-display-sm text-ink">{column.count}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
