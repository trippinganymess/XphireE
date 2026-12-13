"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";

export function WorkspaceForm({
  endpoint, button, children, fields, extra, reset = false, variant = "default",
}: {
  endpoint: string;
  button: string;
  children?: ReactNode;
  fields?: Record<string, "text" | "boolean">;
  extra?: Record<string, string | number | boolean>;
  reset?: boolean;
  variant?: ButtonProps["variant"];
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const body: Record<string, string | number | boolean> = { ...extra };
    for (const [name, kind] of Object.entries(fields ?? {})) {
      if (kind === "boolean") body[name] = data.has(name);
      else {
        const value = data.get(name);
        if (typeof value === "string" && value.trim()) body[name] = value.trim();
      }
    }
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const info: { error?: string } = await response.json().catch(() => ({}));
        throw new Error(info.error || "The workspace request failed.");
      }
      if (reset) form.reset();
      setSaved(true);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The workspace request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col items-start gap-2.5">
      {children}
      <Button type="submit" size="sm" variant={variant} disabled={busy}>{busy ? "Saving…" : button}</Button>
      {error && <p role="alert" className="text-caption text-semantic-error">{error}</p>}
      {saved && <p role="status" className="text-caption text-semantic-success">Saved</p>}
    </form>
  );
}
