"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  CalendarCheck2,
  Compass,
  FileSearch,
  Inbox,
  Kanban,
  Send,
  Settings,
  ShieldCheck,
  Users
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/today", label: "Today", icon: CalendarCheck2 },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/pipeline", label: "Pipeline", icon: Kanban },
  { href: "/contacts", label: "Contacts", icon: Users },
  { href: "/sequences", label: "Sequences", icon: Send },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/audit", label: "Audit & Sources", icon: FileSearch }
] as const;

export function AppShell({
  children,
  userEmail,
  onSignOut
}: {
  children: ReactNode;
  userEmail?: string | null;
  onSignOut: () => Promise<void>;
}) {
  const pathname = usePathname();
  const [showShortcuts, setShowShortcuts] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isEditable) return;

      if (event.key === "?") {
        event.preventDefault();
        setShowShortcuts((prev) => !prev);
        return;
      }

      if (event.key === "j" || event.key === "k") {
        const items = Array.from(
          document.querySelectorAll<HTMLElement>("[data-shortcut-item]")
        );
        if (items.length === 0) return;
        event.preventDefault();
        const activeIdx = items.findIndex((el) => el === document.activeElement);
        const delta = event.key === "j" ? 1 : -1;
        const nextIdx =
          activeIdx === -1
            ? 0
            : (activeIdx + delta + items.length) % items.length;
        items[nextIdx]?.focus();
        return;
      }

      if (event.key === "a") {
        const approveBtn = document.querySelector<HTMLButtonElement>(
          "[data-shortcut-approve]:not([disabled])"
        );
        if (approveBtn) {
          event.preventDefault();
          approveBtn.click();
        }
        return;
      }

      if (event.key === "x") {
        const skipBtn = document.querySelector<HTMLButtonElement>(
          "[data-shortcut-skip]:not([disabled])"
        );
        if (skipBtn) {
          event.preventDefault();
          skipBtn.click();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="flex min-h-screen bg-canvas text-body">
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col border-r border-hairline bg-canvas">
        <div className="flex items-center gap-3 border-b border-hairline px-5 py-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-on-primary">
            <ShieldCheck className="h-4 w-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-title-sm leading-tight text-ink">
              PhantomX
            </p>
            <p className="mt-0.5 text-caption-uppercase text-muted">
              Evidence-first OSINT
            </p>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                data-shortcut-item
                className={cn(
                  "flex items-center gap-2.5 rounded-md border px-3 py-2 text-nav-link transition-colors",
                  active
                    ? "border-hairline bg-surface-card text-ink"
                    : "border-transparent text-body hover:bg-surface-strong/60 hover:text-ink"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    active ? "text-primary" : "text-muted"
                  )}
                  aria-hidden
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-hairline px-4 py-3.5 text-caption text-muted">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-code text-body">
              {userEmail ?? "Local Workspace"}
            </span>
            <button
              type="button"
              onClick={() => setShowShortcuts((prev) => !prev)}
              className="rounded-xs border border-hairline-strong bg-surface-card px-1.5 py-0.5 font-mono text-caption text-muted transition-colors hover:text-ink"
              title="Keyboard shortcuts (?)"
            >
              ?
            </button>
          </div>
          {showShortcuts && (
            <div className="mt-2.5 space-y-1 rounded-md border border-hairline bg-surface-card p-2.5 text-caption">
              <p><kbd className="rounded-xs border border-hairline bg-canvas-soft px-1 font-mono text-code text-ink">j / k</kbd> Navigate items</p>
              <p><kbd className="rounded-xs border border-hairline bg-canvas-soft px-1 font-mono text-code text-ink">a</kbd> Approve ready item</p>
              <p><kbd className="rounded-xs border border-hairline bg-canvas-soft px-1 font-mono text-code text-ink">x</kbd> Skip item</p>
            </div>
          )}
          <form action={onSignOut} className="mt-2.5">
            <button type="submit" className="text-caption text-muted transition-colors hover:text-ink">
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-[1360px] px-10 py-8">{children}</div>
      </main>
    </div>
  );
}
