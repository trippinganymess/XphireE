"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { PipelineOpportunity, PipelineStage } from "@opportunity-os/core/dashboard";

// Cursor's AI-timeline pastels mark the machine-driven stages; human stages stay neutral.
const STAGES: { stage: PipelineStage; label: string; tone: string }[] = [
  { stage: "new", label: "New", tone: "bg-timeline-read" },
  { stage: "researching", label: "Researching", tone: "bg-timeline-thinking" },
  { stage: "ready", label: "Ready", tone: "bg-timeline-done" },
  { stage: "contacted", label: "Contacted", tone: "bg-timeline-edit" },
  { stage: "replied", label: "Replied", tone: "bg-timeline-grep" },
  { stage: "meeting", label: "Meeting", tone: "bg-ink" },
  { stage: "won", label: "Won", tone: "bg-semantic-success" },
  { stage: "dead", label: "Dead", tone: "bg-muted-soft" }
];

type View = "board" | "table";

function scoreLabel(score: number | null): string {
  return score === null ? "—" : score.toFixed(1);
}

function tierVariant(tier: string | null) {
  return tier === "A" ? "tierA" : tier === "D" ? "degraded" : "default";
}

export function PipelineBoard({ opportunities }: { opportunities: PipelineOpportunity[] }) {
  const [items, setItems] = useState(opportunities);
  const [view, setView] = useState<View>("board");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function changeStage(opportunity: PipelineOpportunity, stage: PipelineStage) {
    if (stage === opportunity.stage) return;
    const previous = opportunity.stage;
    setPendingId(opportunity.id);
    setError(null);
    setItems((current) => current.map((item) => item.id === opportunity.id ? { ...item, stage } : item));
    try {
      const response = await fetch("/api/pipeline", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunityId: opportunity.id, stage })
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: unknown } | null;
        throw new Error(typeof payload?.error === "string" ? payload.error : `Stage update failed (${response.status}).`);
      }
    } catch (cause) {
      setItems((current) => current.map((item) => item.id === opportunity.id ? { ...item, stage: previous } : item));
      setError(cause instanceof Error ? cause.message : "Stage update failed. Try again.");
    } finally {
      setPendingId(null);
    }
  }

  function stageSelect(opportunity: PipelineOpportunity, className?: string) {
    return (
      <select
        aria-label={`Pipeline stage for ${opportunity.title}`}
        value={opportunity.stage}
        disabled={pendingId === opportunity.id}
        onChange={(event) => void changeStage(opportunity, event.target.value as PipelineStage)}
        className={cn(
          "h-8 rounded-sm border border-hairline-strong bg-surface-card px-2 text-caption text-body transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:outline-none disabled:opacity-60",
          className
        )}
      >
        {STAGES.map(({ stage, label }) => <option key={stage} value={stage}>{label}</option>)}
      </select>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1.5" aria-label="Pipeline view">
          {(["board", "table"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setView(option)}
              aria-pressed={view === option}
              className={cn(
                "h-8 rounded-md border px-3 text-caption capitalize transition-colors",
                view === option
                  ? "border-ink bg-ink text-canvas"
                  : "border-hairline-strong bg-surface-card text-body hover:bg-canvas-soft"
              )}
            >
              {option}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-semantic-error/30 bg-semantic-error/10 px-2.5 py-1 text-caption text-semantic-error">
            {error}
          </p>
        )}
      </div>

      {view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-1">
          {STAGES.map(({ stage, label, tone }) => {
            const cards = items.filter((item) => item.stage === stage);
            return (
              <section key={stage} aria-label={`${label} opportunities`}
                className="flex w-60 shrink-0 flex-col rounded-lg border border-hairline bg-canvas-soft">
                <header className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2.5">
                  <h2 className="flex items-center gap-2 text-caption-uppercase text-muted">
                    <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tone)} />
                    {label}
                  </h2>
                  <span className="rounded-full bg-surface-strong px-2 py-0.5 font-mono text-caption text-body">
                    {cards.length}
                  </span>
                </header>
                <div className="flex flex-col gap-2 p-2">
                  {cards.length === 0 ? (
                    <p className="rounded-md border border-dashed border-hairline-strong px-3 py-4 text-center text-caption text-muted">
                      No opportunities
                    </p>
                  ) : cards.map((opportunity) => (
                    <article key={opportunity.id} data-shortcut-item tabIndex={0}
                      className="rounded-lg border border-hairline bg-surface-card p-3 outline-none focus-visible:ring-2 focus-visible:ring-primary">
                      <Link href={`/opportunities/${opportunity.id}`}
                        className="line-clamp-2 text-body-sm font-medium text-ink">
                        {opportunity.title}
                      </Link>
                      <p className="mt-1 truncate text-caption text-muted">{opportunity.companyName}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        {opportunity.tier && <Badge variant={tierVariant(opportunity.tier)}>{opportunity.tier}</Badge>}
                        <Badge>Score {scoreLabel(opportunity.score)}</Badge>
                        {opportunity.freshness !== "fresh" && <Badge variant="missing">{opportunity.freshness}</Badge>}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-1.5">
                        <Link href={`/opportunities/${opportunity.id}`} className="text-caption text-primary hover:underline">
                          Details
                        </Link>
                        {stageSelect(opportunity)}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-hairline bg-surface-card">
          <table aria-label="Pipeline opportunities" className="w-full text-left text-body-sm">
            <thead>
              <tr className="border-b border-hairline bg-canvas-soft text-muted">
                {["Opportunity", "Company", "Type", "Tier", "Score", "Freshness", "Stage"].map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 text-caption-uppercase">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((opportunity) => (
                <tr key={opportunity.id} className="border-b border-hairline-soft last:border-0 hover:bg-canvas-soft">
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/opportunities/${opportunity.id}`} className="text-ink hover:text-primary">
                      {opportunity.title}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-body">{opportunity.companyName}</td>
                  <td className="px-3 py-2 capitalize text-body">{opportunity.type}</td>
                  <td className="px-3 py-2">{opportunity.tier ? <Badge variant={tierVariant(opportunity.tier)}>{opportunity.tier}</Badge> : "—"}</td>
                  <td className="px-3 py-2 font-mono text-code text-ink">{scoreLabel(opportunity.score)}</td>
                  <td className="px-3 py-2 text-body">{opportunity.freshness}</td>
                  <td className="px-3 py-2">{stageSelect(opportunity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
