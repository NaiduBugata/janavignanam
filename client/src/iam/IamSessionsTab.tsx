import { useCallback, useEffect, useState } from "react";
import { Laptop, LogOut, RefreshCw } from "lucide-react";
import { iamApi } from "./iamApi";
import type { IamSessionItem } from "./iamTypes";

export function IamSessionsTab({
  token,
  canRevoke,
}: {
  token: string;
  canRevoke: boolean;
}) {
  const [sessions, setSessions] = useState<IamSessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await iamApi.listSessions(token);
      setSessions(res);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sessions.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRevokeSession = async (s: IamSessionItem) => {
    if (!window.confirm(`Revoke session for ${s.userName} (${s.userEmail})?`)) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await iamApi.revokeSession(token, s.sessionId);
      setNotice(`Revoked session for ${s.userEmail}.`);
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke session.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Active Sessions</h2>
          <p className="text-sm text-muted-foreground">
            Tracked authentication sessions across this workspace. Revoked credentials are
            rejected immediately by the backend.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSessions()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium hover:bg-muted"
        >
          <RefreshCw className="size-3.5" />
          Refresh
        </button>
      </div>

      {notice ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[820px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-muted-foreground">
              <th className="p-3 font-semibold">User</th>
              <th className="p-3 font-semibold">Login Date & Time (IST)</th>
              <th className="p-3 font-semibold">Last Activity</th>
              <th className="p-3 font-semibold">Device / Browser</th>
              <th className="p-3 font-semibold">Status</th>
              <th className="p-3 text-right font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  Loading sessions…
                </td>
              </tr>
            ) : sessions.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  No tracked sessions found yet.
                </td>
              </tr>
            ) : (
              sessions.map((s) => (
                <tr key={s.sessionId} className="border-b last:border-0 hover:bg-muted/20">
                  <td className="p-3">
                    <p className="font-medium text-foreground">{s.userName}</p>
                    <p className="text-[11px] text-muted-foreground">{s.userEmail}</p>
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {s.createdAtIst || s.createdAt}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {s.lastActivityAtIst || s.lastActivityAt}
                  </td>
                  <td className="max-w-xs truncate p-3 text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Laptop className="size-3.5 shrink-0" />
                      <span className="truncate">{s.userAgent || "Browser / API client"}</span>
                    </span>
                  </td>
                  <td className="p-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        s.status === "active"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : s.status === "revoked"
                            ? "bg-destructive/15 text-destructive"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                  <td className="p-3 text-right">
                    {canRevoke && s.status === "active" ? (
                      <button
                        type="button"
                        onClick={() => void handleRevokeSession(s)}
                        className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 px-2.5 py-1 text-xs text-destructive hover:bg-destructive/10"
                      >
                        <LogOut className="size-3" />
                        Revoke
                      </button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
