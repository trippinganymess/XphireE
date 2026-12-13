import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocalActor } from "@opportunity-os/core";
import { listPipeline } from "@opportunity-os/core/dashboard";
import { CalendarCheck2, Compass, Kanban } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { auth } from "@/lib/auth";
import { PipelineBoard } from "./pipeline-board";

const linkClassName =
  "inline-flex h-10 items-center gap-1.5 rounded-md border border-hairline-strong bg-surface-card px-[17px] text-button text-ink transition-colors hover:bg-canvas-soft";

export default async function PipelinePage() {
  const session = await auth();
  const actor = await getLocalActor(session?.user?.email);
  if (!actor) redirect("/login");
  const pipeline = await listPipeline(actor);
  const activeCount = pipeline.stages
    .filter(({ stage }) => !["won", "dead"].includes(stage))
    .reduce((total, stage) => total + stage.count, 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Kanban className="h-5 w-5 text-primary" aria-hidden />
            <h1 className="text-display-md text-ink">Pipeline</h1>
            <Badge variant="active">Live workspace data</Badge>
          </div>
          <p className="mt-1.5 max-w-2xl text-body-sm text-body">
            {pipeline.opportunities.length === 0
              ? "Every opportunity in this workspace, grouped by pipeline stage."
              : `${pipeline.opportunities.length} opportunities in this workspace — ${activeCount} still active across the first six stages.`}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Link href="/today" className={linkClassName}>
            <CalendarCheck2 className="h-4 w-4" aria-hidden />
            Today
          </Link>
          <Link href="/discover" className={linkClassName}>
            <Compass className="h-4 w-4" aria-hidden />
            Discover
          </Link>
        </div>
      </div>

      {pipeline.opportunities.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No opportunities yet</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="text-body-sm text-body">
              Import a posting URL or CSV on Discover. Imported opportunities appear here in the
              New stage, scoped to this workspace.
            </p>
            <Link href="/discover"
              className="inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-[18px] text-button text-on-primary transition-colors hover:bg-primary-active">
              <Compass className="h-4 w-4" aria-hidden />
              Find opportunities
            </Link>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle>Current opportunities</CardTitle>
            <Badge>{pipeline.opportunities.length} total</Badge>
          </CardHeader>
          <CardContent>
            <PipelineBoard opportunities={pipeline.opportunities} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
