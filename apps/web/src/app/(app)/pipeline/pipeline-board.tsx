"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { PipelineOpportunity, PipelineStage } from "@opportunity-os/core/dashboard";

const STAGES: { stage: PipelineStage; label: string }[] = [
  { stage: "new", label: "New" },
  { stage: "researching", label: "Researching" },
  { stage: "ready", label: "Ready" },
  { stage: "contacted", label: "Contacted" },
  { stage: "replied", label: "Replied" },
  { stage: "meeting", label: "Meeting" },
  { stage: "won", label: "Won" },
  { stage: "dead", label: "Dead" }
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
          "h-7 rounded-md border border-slate-300 bg-white px-1.5 text-[11px] font-medium text-slate-700 disabled:opacity-60",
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
                "h-8 rounded-md border px-3 text-xs font-medium capitalize",
                view === option
                  ? "border-teal-700 bg-teal-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              )}
            >
              {option}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs text-rose-800">
            {error}
          </p>
        )}
      </div>

      {view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-1">
          {STAGES.map(({ stage, label }) => {
            const cards = items.filter((item) => item.stage === stage);
            return (
              <section key={stage} aria-label={`${label} opportunities`}
                className="flex w-60 shrink-0 flex-col rounded-md border border-slate-200 bg-slate-50">
                <header className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
                  <h2 className="text-xs font-semibold tracking-tight text-slate-800">{label}</h2>
                  <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                    {cards.length}
                  </span>
                </header>
                <div className="flex flex-col gap-2 p-2">
                  {cards.length === 0 ? (
                    <p className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-[11px] text-slate-500">
                      No opportunities
                    </p>
                  ) : cards.map((opportunity) => (
                    <article key={opportunity.id} data-shortcut-item tabIndex={0}
                      className="rounded-md border border-slate-200 bg-white p-2.5 outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
                      <Link href={`/opportunities/${opportunity.id}`}
                        className="line-clamp-2 text-xs font-semibold text-slate-900 hover:text-teal-800">
                        {opportunity.title}
                      </Link>
                      <p className="mt-1 truncate text-[11px] text-slate-600">{opportunity.companyName}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {opportunity.tier && <Badge variant={tierVariant(opportunity.tier)}>{opportunity.tier}</Badge>}
                        <Badge>Score {scoreLabel(opportunity.score)}</Badge>
                        {opportunity.freshness !== "fresh" && <Badge variant="missing">{opportunity.freshness}</Badge>}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-1.5">
                        <Link href={`/opportunities/${opportunity.id}`} className="text-[11px] font-medium text-teal-700 hover:underline">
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
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table aria-label="Pipeline opportunities" className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                {["Opportunity", "Company", "Type", "Tier", "Score", "Freshness", "Stage"].map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 font-semibold">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((opportunity) => (
                <tr key={opportunity.id} className="border-b border-slate-100">
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/opportunities/${opportunity.id}`} className="text-slate-900 hover:text-teal-800">
                      {opportunity.title}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{opportunity.companyName}</td>
                  <td className="px-3 py-2 capitalize text-slate-700">{opportunity.type}</td>
                  <td className="px-3 py-2">{opportunity.tier ? <Badge variant={tierVariant(opportunity.tier)}>{opportunity.tier}</Badge> : "—"}</td>
                  <td className="px-3 py-2 text-slate-700">{scoreLabel(opportunity.score)}</td>
                  <td className="px-3 py-2 text-slate-700">{opportunity.freshness}</td>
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
