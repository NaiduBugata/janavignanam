import { useCallback, useEffect, useState } from "react";
import { Building2, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";

interface AnalyticsOverviewResponse {
  grievances: { total: number; pending: number; resolved: number };
  projects: {
    total: number;
    canonicalCount: number;
    officeDataCount: number;
    sanctionedInr: number;
  };
  welfare: { records: number; sanctionedInr: number; expenditureInr: number };
  eventsAndFollowups: { events: number; followups: number };
  activities: { schedulesAndVisits: number; officeActivities: number };
  constituency: {
    locationProfiles: number;
    breakdown: Array<{
      constituency: string;
      grievances: number;
      projects: number;
      events: number;
    }>;
  };
}

const SEGMENTS = [
  "Pedakurapadu",
  "Chilakaluripet",
  "Narasaraopet",
  "Sattenapalle",
  "Vinukonda",
  "Gurazala",
  "Macherla",
];

function formatInrCompact(v: number): string {
  if (!Number.isFinite(v) || v === 0) return "₹0";
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString("en-IN")}`;
}

export function OfficeAnalyticsSummary({ token }: { token: string }) {
  const [assembly, setAssembly] = useState("");
  const [mandal, setMandal] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [data, setData] = useState<AnalyticsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const sp = new URLSearchParams();
      if (assembly) sp.set("assemblyConstituency", assembly);
      if (mandal.trim()) sp.set("mandal", mandal.trim());
      if (dateFrom) sp.set("dateFrom", dateFrom);
      if (dateTo) sp.set("dateTo", dateTo);
      const res = await api<AnalyticsOverviewResponse>(
        `/api/workspace/analytics/overview${sp.toString() ? `?${sp.toString()}` : ""}`,
        { token },
      );
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load constituency analytics.",
      );
    } finally {
      setLoading(false);
    }
  }, [token, assembly, mandal, dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!token) return null;

  return (
    <section className="rounded-xl border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <Building2 className="size-3.5" />
            Unified MP Office & Constituency Intelligence
          </div>
          <h3 className="mt-1 font-display text-lg font-semibold">
            Connected Module Metrics (Deduplicated)
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={assembly}
            onChange={(e) => setAssembly(e.target.value)}
            className="h-8 rounded-lg border bg-background px-2.5 text-xs"
          >
            <option value="">All Assembly Constituencies</option>
            {SEGMENTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <input
            value={mandal}
            onChange={(e) => setMandal(e.target.value)}
            placeholder="Filter mandal…"
            className="h-8 w-36 rounded-lg border bg-background px-2.5 text-xs"
          />
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-8 rounded-lg border bg-background px-2 text-xs"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-8 rounded-lg border bg-background px-2 text-xs"
          />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs hover:bg-muted"
          >
            <RefreshCw className="size-3" />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : loading && !data ? (
        <p className="text-xs text-muted-foreground">Loading unified module analytics…</p>
      ) : data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border bg-background p-3.5">
              <p className="text-xs text-muted-foreground">Grievances</p>
              <p className="mt-1 font-display text-2xl font-semibold">
                {data.grievances.total}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {data.grievances.pending} pending · {data.grievances.resolved} resolved
              </p>
            </div>
            <div className="rounded-lg border bg-background p-3.5">
              <p className="text-xs text-muted-foreground">Development Projects</p>
              <p className="mt-1 font-display text-2xl font-semibold">
                {data.projects.total}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Sanctioned: {formatInrCompact(data.projects.sanctionedInr)}
              </p>
            </div>
            <div className="rounded-lg border bg-background p-3.5">
              <p className="text-xs text-muted-foreground">Welfare & Financials</p>
              <p className="mt-1 font-display text-2xl font-semibold">
                {data.welfare.records}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Sanctioned: {formatInrCompact(data.welfare.sanctionedInr)}
              </p>
            </div>
            <div className="rounded-lg border bg-background p-3.5">
              <p className="text-xs text-muted-foreground">Events & Follow-ups</p>
              <p className="mt-1 font-display text-2xl font-semibold">
                {data.eventsAndFollowups.events + data.eventsAndFollowups.followups}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {data.eventsAndFollowups.events} events · {data.eventsAndFollowups.followups} follow-ups
              </p>
            </div>
            <div className="rounded-lg border bg-background p-3.5">
              <p className="text-xs text-muted-foreground">Schedule & Office Activities</p>
              <p className="mt-1 font-display text-2xl font-semibold">
                {data.activities.schedulesAndVisits + data.activities.officeActivities}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {data.constituency.locationProfiles} location profiles
              </p>
            </div>
          </div>

          {data.constituency.breakdown.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Assembly Constituency</th>
                    <th className="px-3 py-2">Grievances</th>
                    <th className="px-3 py-2">Projects</th>
                    <th className="px-3 py-2">Events</th>
                  </tr>
                </thead>
                <tbody>
                  {data.constituency.breakdown.map((row) => (
                    <tr key={row.constituency} className="border-b last:border-0">
                      <td className="px-3 py-2 font-medium">{row.constituency}</td>
                      <td className="px-3 py-2">{row.grievances}</td>
                      <td className="px-3 py-2">{row.projects}</td>
                      <td className="px-3 py-2">{row.events}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
