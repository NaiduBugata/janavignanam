import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Cpu,
  Database,
  FileCog,
  Mail,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import { api } from "@/lib/api";
import AdminAccess from "@/mediasphere/components/desk/AdminAccess";
import {
  getAdminFetchStatus,
  triggerAdminFetch,
} from "@/mediasphere/services/adminApi";

interface SystemHealthPayload {
  checkedAt: string;
  overallStatus: string;
  database: {
    status: string;
    engine: string;
    provider: string;
    databaseName: string;
    latencyMs: number | null;
    migrationsApplied: string[];
    error?: string | null;
  };
  backend: {
    status: string;
    uptimeSeconds: number;
    nodeVersion: string;
  };
  email: {
    status: string;
    enabled: boolean;
    configured: boolean;
    operational: boolean;
    lastSentAt?: string | null;
    lastError?: string | null;
  };
  whatsapp: {
    status: string;
    enabled: boolean;
    configured: boolean;
    operational: boolean;
    pendingArticles?: number;
    lastSentAt?: string | null;
    lastError?: string | null;
  };
  documentProcessing: {
    status: string;
    aiExtractorConfigured: boolean;
    totalDocuments: number;
    awaitingReview: number;
    organizedDocuments: number;
    extractionFailed: number;
  };
}

function statusBadge(state?: string) {
  switch (state) {
    case "connected":
    case "operational":
      return {
        label: state === "connected" ? "Connected" : "Operational",
        cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-400",
      };
    case "configured":
      return {
        label: "Configured (Not Verified Live)",
        cls: "border-sky-500/30 bg-sky-500/15 text-sky-400",
      };
    case "disabled":
      return {
        label: "Disabled",
        cls: "border-border bg-muted text-muted-foreground",
      };
    case "not_configured":
      return {
        label: "Not Configured",
        cls: "border-amber-500/30 bg-amber-500/15 text-amber-400",
      };
    case "unavailable":
    case "error":
      return {
        label: state === "error" ? "Error" : "Unavailable",
        cls: "border-rose-500/30 bg-rose-500/15 text-rose-400",
      };
    default:
      return {
        label: state || "Unknown",
        cls: "border-border bg-muted text-muted-foreground",
      };
  }
}

export function AdminSystemHealthTab({ token }: { token: string }) {
  const [health, setHealth] = useState<SystemHealthPayload | null>(null);
  const [fetchStatus, setFetchStatus] = useState<Record<string, unknown> | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busyFetch, setBusyFetch] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [sys, pipe] = await Promise.all([
        api<SystemHealthPayload>("/api/admin/system-health", { token }),
        getAdminFetchStatus().catch(() => null),
      ]);
      setHealth(sys);
      if (pipe) setFetchStatus(pipe as Record<string, unknown>);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load system health.",
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleFetchNews = async () => {
    setBusyFetch(true);
    setMsg("");
    try {
      const res = await triggerAdminFetch();
      setMsg(
        res.data?.accepted
          ? `News collection started (run ${res.data.run_id}).`
          : res.data?.message || "Fetch request completed.",
      );
      await loadHealth();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "News fetch trigger failed.");
    } finally {
      setBusyFetch(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">
            System Health &amp; Service Diagnostics
          </h2>
          <p className="text-xs text-muted-foreground">
            Live connectivity, configuration vs. operational verification, document processing metrics, and scheduled background jobs.
            {health?.checkedAt
              ? ` Last checked: ${new Date(health.checkedAt).toLocaleString()}`
              : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadHealth()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Health Status
          </button>
          <button
            type="button"
            disabled={busyFetch}
            onClick={() => void handleFetchNews()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {busyFetch ? "Triggering…" : "Run News Collector"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-lg border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-xs text-primary">
          {msg}
        </div>
      )}

      {health && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 text-xs">
          {/* Database */}
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-foreground">
                <Database className="size-4 text-primary" />
                Database ({health.database.provider} {health.database.engine})
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge(health.database.status).cls}`}
              >
                {statusBadge(health.database.status).label}
              </span>
            </div>
            <p className="text-muted-foreground">
              Database: <strong className="text-foreground">{health.database.databaseName}</strong>
              {health.database.latencyMs !== null
                ? ` · Latency: ${health.database.latencyMs} ms`
                : ""}
            </p>
            <p className="text-[11px] text-muted-foreground">
              Migrations applied:{" "}
              {health.database.migrationsApplied.length > 0
                ? health.database.migrationsApplied.join(", ")
                : "None detected"}
            </p>
            {health.database.error && (
              <p className="text-[11px] text-rose-400">{health.database.error}</p>
            )}
          </div>

          {/* Backend */}
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-foreground">
                <Cpu className="size-4 text-primary" />
                Backend API Server
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge(health.backend.status).cls}`}
              >
                {statusBadge(health.backend.status).label}
              </span>
            </div>
            <p className="text-muted-foreground">
              Uptime:{" "}
              <strong className="text-foreground">
                {Math.floor(health.backend.uptimeSeconds / 60)} min
              </strong>{" "}
              · Runtime: {health.backend.nodeVersion}
            </p>
          </div>

          {/* Email */}
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-foreground">
                <Mail className="size-4 text-primary" />
                Email Integration
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge(health.email.status).cls}`}
              >
                {statusBadge(health.email.status).label}
              </span>
            </div>
            <p className="text-muted-foreground">
              Enabled: {health.email.enabled ? "Yes" : "No"} · Credentials:{" "}
              {health.email.configured ? "Configured" : "Not configured"}
            </p>
            {health.email.lastSentAt && (
              <p className="text-[11px] text-muted-foreground">
                Last activity: {new Date(health.email.lastSentAt).toLocaleString()}
              </p>
            )}
            {health.email.lastError && (
              <p className="text-[11px] text-rose-400">
                Last error: {health.email.lastError}
              </p>
            )}
          </div>

          {/* WhatsApp */}
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-foreground">
                <MessageCircle className="size-4 text-primary" />
                WhatsApp Integration
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge(health.whatsapp.status).cls}`}
              >
                {statusBadge(health.whatsapp.status).label}
              </span>
            </div>
            <p className="text-muted-foreground">
              Enabled: {health.whatsapp.enabled ? "Yes" : "No"} · Credentials:{" "}
              {health.whatsapp.configured ? "Configured" : "Not configured"}
            </p>
            {health.whatsapp.lastError && (
              <p className="text-[11px] text-rose-400">
                Last error: {health.whatsapp.lastError}
              </p>
            )}
          </div>

          {/* Document Processing */}
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-foreground">
                <FileCog className="size-4 text-primary" />
                Document Processing
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge(health.documentProcessing.status).cls}`}
              >
                {statusBadge(health.documentProcessing.status).label}
              </span>
            </div>
            <p className="text-muted-foreground">
              Total: {health.documentProcessing.totalDocuments} · Organized:{" "}
              {health.documentProcessing.organizedDocuments} · Review:{" "}
              {health.documentProcessing.awaitingReview} · Failed:{" "}
              {health.documentProcessing.extractionFailed}
            </p>
            <p className="text-[11px] text-muted-foreground">
              AI Extraction:{" "}
              {health.documentProcessing.aiExtractorConfigured
                ? "Configured"
                : "Deterministic fallback"}
            </p>
          </div>

          {/* News Collector */}
          <div className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-semibold text-foreground">
                <Activity className="size-4 text-primary" />
                News Pipeline
              </span>
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-medium uppercase text-foreground">
                {String(fetchStatus?.headline || "Checked")}
              </span>
            </div>
            <p className="text-muted-foreground">
              Articles indexed:{" "}
              <strong className="text-foreground">
                {String(fetchStatus?.articles_count ?? "—")}
              </strong>
            </p>
          </div>
        </div>
      )}

      <div className="mediasphere !bg-transparent">
        <AdminAccess onUnauthorized={() => {}} />
      </div>
    </div>
  );
}
