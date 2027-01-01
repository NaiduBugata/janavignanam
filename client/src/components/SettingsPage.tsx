import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Database, KeyRound, Mail, RefreshCw, Save, Settings as SettingsIcon } from "lucide-react";
import { api } from "@/lib/api";
import { usePermissions } from "@/iam/PermissionsContext";
import type { AuthSession } from "@/lib/authSession";

interface OperationalSettings {
  workspaceId: string;
  constituencyTitle: string;
  officeLabel: string;
  defaultLanguage: "en" | "te";
  autoSyncVisitsToActivities: boolean;
  emailAlertsEnabled: boolean;
  birthdayReminderHour: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export function SettingsPage({
  session,
}: {
  session: AuthSession;
}) {
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission("settings.update");

  const [settings, setSettings] = useState<OperationalSettings | null>(null);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [channels, setChannels] = useState<{
    email?: { status?: string; last_error?: string | null };
    whatsapp?: { status?: string; last_error?: string | null };
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Optional voluntary password change
  const [pwOpen, setPwOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [s, h, c] = await Promise.all([
        api<OperationalSettings>("/api/workspace/settings", { token: session.token }),
        api<Record<string, unknown>>("/api/health"),
        api<{ email?: { status?: string; last_error?: string | null }; whatsapp?: { status?: string; last_error?: string | null } }>("/api/notifications/status"),
      ]);
      setSettings(s);
      setHealth(h);
      setChannels(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load settings.");
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const updated = await api<OperationalSettings>("/api/workspace/settings", {
        method: "PATCH",
        token: session.token,
        body: {
          constituencyTitle: settings.constituencyTitle,
          officeLabel: settings.officeLabel,
          defaultLanguage: settings.defaultLanguage,
          autoSyncVisitsToActivities: settings.autoSyncVisitsToActivities,
          emailAlertsEnabled: settings.emailAlertsEnabled,
          birthdayReminderHour: settings.birthdayReminderHour,
        },
      });
      setSettings(updated);
      setNotice("Operational settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr("");
    setPwMsg("");
    try {
      const res = await api<{ message?: string }>("/api/workspace/change-password", {
        method: "POST",
        token: session.token,
        body: { currentPassword, newPassword, confirmPassword },
      });
      setPwMsg(res.message || "Password updated successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwOpen(false);
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : "Password change failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-primary">
            <SettingsIcon className="size-4" />
            Workspace & Account
          </div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">
            Settings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Account profile, operational preferences, notification channels, and database health.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs hover:bg-muted"
        >
          <RefreshCw className="size-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Account Summary */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold">Signed-in Account</h2>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="font-medium">{session.name}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="font-medium">{session.email}</dd>
            <dt className="text-muted-foreground">Active Role</dt>
            <dd className="font-medium">{session.roleName || session.role}</dd>
            <dt className="text-muted-foreground">Workspace</dt>
            <dd className="font-medium">{session.workspaceId || "default"}</dd>
          </dl>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setPwOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs hover:bg-muted"
            >
              <KeyRound className="size-3.5" />
              {pwOpen ? "Close Password Form" : "Change Password"}
            </button>
          </div>
          {pwMsg && <p className="text-xs text-emerald-400">{pwMsg}</p>}
          {pwOpen && (
            <form onSubmit={(e) => void handlePasswordChange(e)} className="space-y-2 border-t pt-3">
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
              />
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (12+ chars)"
                className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
              />
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
              />
              {pwErr && <p className="text-xs text-destructive">{pwErr}</p>}
              <button
                type="submit"
                className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground"
              >
                Update Password
              </button>
            </form>
          )}
        </div>

        {/* Channel & DB Status */}
        <div className="rounded-xl border bg-card p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold">
            Database & Delivery Channels
          </h2>
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2">
              <span className="flex items-center gap-2 text-muted-foreground">
                <Database className="size-4 text-primary" />
                Neon PostgreSQL
              </span>
              <span className="font-medium">
                {health?.database_ok ?? health?.mongo ? "Connected" : "Checking / Unavailable"}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2">
              <span className="flex items-center gap-2 text-muted-foreground">
                <Mail className="size-4 text-primary" />
                Email Channel
              </span>
              <span className="font-medium">{channels?.email?.status || "unknown"}</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2">
              <span className="flex items-center gap-2 text-muted-foreground">
                <Mail className="size-4 text-primary" />
                WhatsApp Channel
              </span>
              <span className="font-medium">{channels?.whatsapp?.status || "unknown"}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Operational Preferences */}
      {loading ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground">
          Loading operational preferences…
        </div>
      ) : settings ? (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="rounded-xl border bg-card p-5 space-y-4"
        >
          <h2 className="font-display text-sm font-semibold">
            MP Office Operational Preferences
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-xs">
              <span className="text-muted-foreground">Constituency Display Title</span>
              <input
                disabled={!canEdit}
                value={settings.constituencyTitle}
                onChange={(e) =>
                  setSettings((s) =>
                    s ? { ...s, constituencyTitle: e.target.value } : s,
                  )
                }
                className="mt-1 h-9 w-full rounded-lg border bg-background px-3 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="text-muted-foreground">Office Label</span>
              <input
                disabled={!canEdit}
                value={settings.officeLabel}
                onChange={(e) =>
                  setSettings((s) => (s ? { ...s, officeLabel: e.target.value } : s))
                }
                className="mt-1 h-9 w-full rounded-lg border bg-background px-3 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="text-muted-foreground">Default Communication Language</span>
              <select
                disabled={!canEdit}
                value={settings.defaultLanguage}
                onChange={(e) =>
                  setSettings((s) =>
                    s
                      ? { ...s, defaultLanguage: e.target.value === "te" ? "te" : "en" }
                      : s,
                  )
                }
                className="mt-1 h-9 w-full rounded-lg border bg-background px-3 text-xs"
              >
                <option value="en">English</option>
                <option value="te">Telugu</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="text-muted-foreground">Birthday Wish Start Hour (IST)</span>
              <input
                type="number"
                min={0}
                max={20}
                disabled={!canEdit}
                value={settings.birthdayReminderHour}
                onChange={(e) =>
                  setSettings((s) =>
                    s
                      ? { ...s, birthdayReminderHour: Number(e.target.value) || 7 }
                      : s,
                  )
                }
                className="mt-1 h-9 w-full rounded-lg border bg-background px-3 text-xs"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={settings.autoSyncVisitsToActivities}
                onChange={(e) =>
                  setSettings((s) =>
                    s ? { ...s, autoSyncVisitsToActivities: e.target.checked } : s,
                  )
                }
              />
              Connect completed visits with MP Office Activities
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={settings.emailAlertsEnabled}
                onChange={(e) =>
                  setSettings((s) =>
                    s ? { ...s, emailAlertsEnabled: e.target.checked } : s,
                  )
                }
              />
              Enable operational email summaries
            </label>
          </div>
          {canEdit && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                <Save className="size-3.5" />
                {saving ? "Saving…" : "Save Preferences"}
              </button>
            </div>
          )}
        </form>
      ) : null}
    </div>
  );
}
