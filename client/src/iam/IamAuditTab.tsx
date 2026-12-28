import { useCallback, useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
import { iamApi } from "./iamApi";
import type { IamAuditEvent } from "./iamTypes";

export function IamAuditTab({ token }: { token: string }) {
  const [items, setItems] = useState<IamAuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [actionFilter, setActionFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await iamApi.listAuditLogs(token, {
        action: actionFilter,
        outcome: outcomeFilter,
        startDate,
        endDate,
        page,
        limit: 25,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load audit logs.");
    } finally {
      setLoading(false);
    }
  }, [token, actionFilter, outcomeFilter, startDate, endDate, page]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-semibold">Audit Logs</h2>
          <p className="text-sm text-muted-foreground">
            Append-only administrative & authorization audit history (timestamps in Asia/Kolkata IST).
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{total} recorded events</span>
      </div>

      <div className="grid gap-2.5 rounded-xl border bg-card p-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Filter action (e.g., user.created)"
          className="h-9 rounded-lg border bg-background px-3 text-xs"
        />
        <select
          value={outcomeFilter}
          onChange={(e) => {
            setOutcomeFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        >
          <option value="">All Outcomes</option>
          <option value="success">Success</option>
          <option value="denied">Denied</option>
          <option value="failure">Failure</option>
        </select>
        <input
          type="date"
          value={startDate}
          onChange={(e) => {
            setStartDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => {
            setEndDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        />
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[920px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-muted-foreground">
              <th className="p-3 font-semibold">Timestamp (IST)</th>
              <th className="p-3 font-semibold">Action</th>
              <th className="p-3 font-semibold">Actor</th>
              <th className="p-3 font-semibold">Target</th>
              <th className="p-3 font-semibold">Outcome</th>
              <th className="p-3 font-semibold">Details</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  Loading audit logs…
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  <ScrollText className="mx-auto mb-2 size-6 opacity-50" />
                  No audit events match the selected filters.
                </td>
              </tr>
            ) : (
              items.map((ev) => (
                <tr key={ev.eventId} className="border-b last:border-0 hover:bg-muted/20">
                  <td className="p-3 whitespace-nowrap text-muted-foreground">
                    {ev.timestampIst || ev.timestamp}
                  </td>
                  <td className="p-3 font-medium text-foreground">{ev.action}</td>
                  <td className="p-3 text-muted-foreground">{ev.actorEmail}</td>
                  <td className="p-3 text-muted-foreground">
                    {ev.targetType}: {ev.targetId}
                  </td>
                  <td className="p-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        ev.outcome === "success"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-destructive/15 text-destructive"
                      }`}
                    >
                      {ev.outcome}
                    </span>
                  </td>
                  <td className="max-w-xs truncate p-3 font-mono text-[11px] text-muted-foreground">
                    {ev.updatedValues
                      ? JSON.stringify(ev.updatedValues)
                      : ev.previousValues
                        ? JSON.stringify(ev.previousValues)
                        : "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-8 rounded-lg border px-3 hover:bg-muted disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-8 rounded-lg border px-3 hover:bg-muted disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
