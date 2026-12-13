"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, KeyRound, Mail, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

const SETTINGS_TABS = [
  { href: "/settings", label: "General", icon: SlidersHorizontal },
  { href: "/settings/email", label: "Email details", icon: Mail },
  { href: "/settings/api-keys", label: "API keys", icon: KeyRound },
  { href: "/settings/provider-health", label: "Provider health", icon: Activity }
] as const;

function isActiveTab(pathname: string, href: string): boolean {
  if (href === "/settings") {
    return (
      pathname === "/settings" || pathname.startsWith("/settings/targets")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Settings sections"
      className="inline-flex w-fit flex-wrap gap-1 rounded-lg border border-hairline bg-surface-card p-1"
    >
      {SETTINGS_TABS.map((tab) => {
        const Icon = tab.icon;
        const active = isActiveTab(pathname, tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-nav-link transition-colors",
              "focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
              active
                ? "bg-ink text-canvas"
                : "text-body hover:bg-surface-strong/60 hover:text-ink"
            )}
          >
            <Icon
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                active ? "text-primary" : "text-muted"
              )}
              aria-hidden
            />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
