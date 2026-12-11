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
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-teal-700 text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-900">
              Opportunity OS
            </p>
            <p className="text-[11px] text-slate-500">Evidence-first OSINT</p>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1 p-2.5">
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
                  "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-teal-50 text-teal-900"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-3 text-xs text-slate-500">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-slate-700">
              {userEmail ?? "Local Workspace"}
            </span>
            <button
              type="button"
              onClick={() => setShowShortcuts((prev) => !prev)}
              className="rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 hover:bg-slate-100"
              title="Keyboard shortcuts (?)"
            >
              ?
            </button>
          </div>
          {showShortcuts && (
            <div className="mt-2 rounded border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-600">
              <p><kbd className="font-mono font-semibold">j / k</kbd> Navigate items</p>
              <p><kbd className="font-mono font-semibold">a</kbd> Approve ready item</p>
              <p><kbd className="font-mono font-semibold">x</kbd> Skip item</p>
            </div>
          )}
          <form action={onSignOut} className="mt-2">
            <button type="submit" className="font-medium text-slate-600 hover:text-slate-900">
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className="flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-7xl p-6">{children}</div>
      </main>
    </div>
  );
}
