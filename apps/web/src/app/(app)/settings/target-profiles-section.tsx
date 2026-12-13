"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Pencil, Plus, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  deleteTargetProfile,
  fetchTargetProfiles,
  type TargetProfileRecord
} from "./api";
import { Alert } from "./form-fields";

const actionLinkClass = cn(
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-caption font-medium transition-colors",
  "focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
  "border border-hairline-strong bg-surface-card text-ink hover:bg-canvas-soft"
);

export function TargetProfilesSection() {
  const [targets, setTargets] = useState<TargetProfileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchTargetProfiles();
      setTargets(data.profiles);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load target profiles."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDelete(id: string) {
    setDeletingId(id);
    setStatus(null);
    try {
      await deleteTargetProfile(id);
      setTargets((current) => current.filter((target) => target.id !== id));
      setConfirmDeleteId(null);
      setStatus({ kind: "success", message: "Target profile deleted." });
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not delete the target profile."
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section id="target-profiles" className="scroll-mt-6">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-canvas-soft text-primary">
              <Target className="h-4 w-4" aria-hidden />
            </div>
            <div>
              <CardTitle>Target profiles</CardTitle>
              <p className="mt-1 text-caption text-muted">
                Open a target to configure role criteria, exclusions, and scoring
                weights.
              </p>
            </div>
          </div>
          <Link
            href="/settings/targets/new"
            className={cn(
              "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-caption font-medium transition-colors",
              "focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
              "bg-primary text-on-primary hover:bg-primary-active"
            )}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            New target
          </Link>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {status ? <Alert variant={status.kind}>{status.message}</Alert> : null}

          {loading ? (
            <p role="status" className="text-body-sm text-muted">
              Loading target profiles…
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
          ) : targets.length === 0 ? (
            <div className="rounded-md border border-dashed border-hairline-strong bg-canvas-soft px-4 py-8 text-center">
              <p className="text-body-sm font-medium text-ink">
                No target profiles yet
              </p>
              <p className="mt-1 text-caption text-muted">
                Create one to tell discovery and scoring what you are looking
                for.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {targets.map((target) => (
                <li
                  key={target.id}
                  className="flex flex-col gap-2 rounded-md border border-hairline bg-canvas-soft px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-title-sm text-ink">{target.label}</p>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/settings/targets/${target.id}`}
                        className={actionLinkClass}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        Edit
                      </Link>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() =>
                          setConfirmDeleteId((current) =>
                            current === target.id ? null : target.id
                          )
                        }
                        disabled={deletingId === target.id}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>

                  {confirmDeleteId === target.id ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3.5 py-2.5 text-body-sm text-semantic-error">
                      <span>Delete “{target.label}”?</span>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={deletingId === target.id}
                          onClick={() => void handleDelete(target.id)}
                        >
                          {deletingId === target.id
                            ? "Deleting…"
                            : "Confirm delete"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={deletingId === target.id}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
