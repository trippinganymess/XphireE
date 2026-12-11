"use client";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from "@/components/ui/card";

export type ProviderHealthStatus = "Active" | "Missing Key" | "Degraded" | "Mock";

export interface ProviderHealthItem {
  key: string;
  name: string;
  category: "ai" | "ats" | "search" | "enrichment" | "mail";
  status: ProviderHealthStatus;
  detail: string;
  requiredEnvVars: string[];
  checkedAt?: string;
}

const CATEGORY_ORDER = [
  "ai",
  "ats",
  "search",
  "enrichment",
  "mail"
] as const satisfies ReadonlyArray<ProviderHealthItem["category"]>;

const CATEGORY_LABELS: Record<ProviderHealthItem["category"], string> = {
  ai: "AI Tiers",
  ats: "ATS Feeds",
  search: "Web Search",
  enrichment: "Enrichment & Email",
  mail: "Mail Delivery"
};

type BadgeVariant = NonNullable<BadgeProps["variant"]>;

const STATUS_VARIANT: Record<ProviderHealthStatus, BadgeVariant> = {
  Active: "active",
  "Missing Key": "missing",
  Degraded: "degraded",
  Mock: "mock"
};

const STATUS_ORDER: readonly ProviderHealthStatus[] = [
  "Active",
  "Mock",
  "Missing Key",
  "Degraded"
];

function formatCheckedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function ProviderCard({ provider }: { provider: ProviderHealthItem }) {
  const showEnvVars =
    provider.status === "Missing Key" || provider.status === "Mock";

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex-row items-start justify-between gap-2">
        <CardTitle>{provider.name}</CardTitle>
        <Badge variant={STATUS_VARIANT[provider.status]} className="shrink-0">
          {provider.status}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="text-sm leading-relaxed text-slate-600">
          {provider.detail}
        </p>

        {showEnvVars && provider.requiredEnvVars.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Required env vars
            </span>
            <div className="flex flex-wrap gap-1.5">
              {provider.requiredEnvVars.map((envVar) => (
                <code
                  key={envVar}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
                >
                  {envVar}
                </code>
              ))}
            </div>
          </div>
        ) : null}

        {provider.checkedAt ? (
          <p className="mt-auto text-[11px] text-slate-400">
            Checked {formatCheckedAt(provider.checkedAt)}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function ProviderHealthCards({
  providers
}: {
  providers: ProviderHealthItem[];
}) {
  const counts = providers.reduce<Record<ProviderHealthStatus, number>>(
    (acc, provider) => {
      acc[provider.status] += 1;
      return acc;
    },
    { Active: 0, Mock: 0, "Missing Key": 0, Degraded: 0 }
  );

  const groups = CATEGORY_ORDER.map((category) => ({
    category,
    items: providers.filter((provider) => provider.category === category)
  })).filter((group) => group.items.length > 0);

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-medium text-slate-500">
            Summary
          </span>
          {STATUS_ORDER.map((status) => (
            <Badge key={status} variant={STATUS_VARIANT[status]}>
              {status}: {counts[status]}
            </Badge>
          ))}
        </CardContent>
      </Card>

      {groups.length === 0 ? (
        <Card>
          <CardContent className="text-sm text-slate-500">
            No providers reported.
          </CardContent>
        </Card>
      ) : (
        groups.map(({ category, items }) => (
          <section key={category} className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {CATEGORY_LABELS[category]}
            </h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {items.map((provider) => (
                <ProviderCard key={provider.key} provider={provider} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
