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
      <table aria-label={label} className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            {["Title", "Company", "Source", "URL"].map((column) => (
              <th key={column} scope="col" className="px-3 py-2 font-semibold">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {opportunities.map((opportunity) => {
            const href = safeHttpUrl(opportunity.canonicalUrl);
            return (
              <tr key={opportunity.id} className="border-b border-slate-100 align-top">
                <td className="px-3 py-2 font-medium text-slate-900">
                  {showDetails ? (
                    <Link href={`/opportunities/${opportunity.id}`} className="text-teal-700 underline hover:text-teal-800">
                      {opportunity.title ?? "Untitled opportunity"}
                    </Link>
                  ) : opportunity.title ?? "Untitled opportunity"}
                </td>
                <td className="px-3 py-2 text-slate-700">{opportunity.companyName ?? "—"}</td>
                <td className="px-3 py-2 text-slate-700">{formatSource(opportunity.source)}</td>
                <td className="max-w-64 break-all px-3 py-2">
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer" className="text-teal-700 underline hover:text-teal-800">
                      {href}
                    </a>
                  ) : (
                    <span className="text-slate-500">—</span>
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
