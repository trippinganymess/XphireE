import Link from "next/link";

export interface OpportunityListItem {
  id: string;
  title: string | null;
  companyName: string | null;
  source: string | null;
  canonicalUrl: string | null;
}

const sourceLabels = new Map([
  ["manual_url", "Manual URL"], ["csv_import", "CSV import"], ["web_page", "Web page"], ["hacker_news", "Hacker News"],
  ["greenhouse", "Greenhouse"], ["lever", "Lever"], ["ashby", "Ashby"], ["workable", "Workable"],
]);

export function formatSource(source: string | null): string {
  if (!source) return "—";
  return sourceLabels.get(source) ?? source.replaceAll("_", " ");
}

function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export function OpportunityTable({
  label,
  opportunities,
  showDetails = false,
}: {
  label: string;
  opportunities: OpportunityListItem[];
  showDetails?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full min-w-[760px] text-left">
        <thead className="bg-canvas-soft">
          <tr className="border-y border-hairline">
            {["Title", "Company", "Source", "URL"].map((column) => (
              <th
                key={column}
                scope="col"
                className="px-5 py-2.5 text-caption-uppercase uppercase text-muted"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {opportunities.map((opportunity) => {
            const href = safeHttpUrl(opportunity.canonicalUrl);
            return (
              <tr
                key={opportunity.id}
                className="border-b border-hairline-soft align-top transition-colors last:border-0 hover:bg-canvas-soft"
              >
                <td className="px-5 py-3 text-title-sm text-ink">
                  {showDetails ? (
                    <Link
                      href={`/opportunities/${opportunity.id}`}
                      className="text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary hover:decoration-primary"
                    >
                      {opportunity.title ?? "Untitled opportunity"}
                    </Link>
                  ) : opportunity.title ?? "Untitled opportunity"}
                </td>
                <td className="px-5 py-3 text-body-sm text-body">{opportunity.companyName ?? "—"}</td>
                <td className="px-5 py-3">
                  <span className="font-mono text-code text-body">{formatSource(opportunity.source)}</span>
                </td>
                <td className="max-w-72 px-5 py-3">
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-code break-all text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary hover:decoration-primary"
                    >
                      {href}
                    </a>
                  ) : (
                    <span className="font-mono text-code text-muted-soft">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
