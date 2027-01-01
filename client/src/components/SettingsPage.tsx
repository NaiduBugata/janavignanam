import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
} from "lucide-react";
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

export function SettingsPage({ session }: { session: AuthSession }) {
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission("settings.update");

  const [settings, setSettings] = useState<OperationalSettings | null>(null);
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
      const s = await api<OperationalSettings>("/api/workspace/settings", {
        token: session.token,
        timeoutMs: 12000,
      });
      setSettings(s);
    } catch (err) {
      setSettings(null);
      setError(
        err instanceof Error
          ? err.message
          : "Could not load operational preferences.",
      );
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!pwMsg) return;
    const t = window.setTimeout(() => setPwMsg(""), 5000);
    return () => window.clearTimeout(t);
  }, [pwMsg]);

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
      setNotice("Preferences saved successfully.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save preferences.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr("");
    setPwMsg("");
    try {
      await api<{ message?: string }>("/api/workspace/change-password", {
        method: "POST",
        token: session.token,
        body: { currentPassword, newPassword, confirmPassword },
      });
      setPwMsg("Password updated successfully.");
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
      <div>
        <div className="mb-1.5 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-primary">
          <SettingsIcon className="size-4" />
          Account &amp; Preferences
        </div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          Settings
        </h1>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-7 items-center gap-1 rounded border border-destructive/40 px-2.5 text-[11px] font-medium hover:bg-destructive/15"
          >
            <RefreshCw className="size-3" />
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Account Profile */}
      <div className="rounded-xl border bg-card p-5 space-y-4">
        <h2 className="font-display text-sm font-semibold">Account Profile</h2>
        <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border bg-background/60 p-3">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="mt-1 font-medium text-foreground">{session.name}</dd>
          </div>
          <div className="rounded-lg border bg-background/60 p-3">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="mt-1 font-medium text-foreground">{session.email}</dd>
          </div>
          <div className="rounded-lg border bg-background/60 p-3">
            <dt className="text-muted-foreground">Role</dt>
            <dd className="mt-1 font-medium text-foreground">
              {session.roleName || session.role}
            </dd>
          </div>
          <div className="rounded-lg border bg-background/60 p-3">
            <dt className="text-muted-foreground">Workspace &amp; Constituency</dt>
            <dd className="mt-1 font-medium text-foreground">
              {settings?.constituencyTitle || "Narasaraopet Parliamentary Constituency"}
            </dd>
          </div>
        </dl>
        <div>
          <button
            type="button"
            onClick={() => setPwOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium hover:bg-muted"
          >
            <KeyRound className="size-3.5" />
            {pwOpen ? "Cancel Password Change" : "Change Password"}
          </button>
        </div>
        {pwMsg && <p className="text-xs text-emerald-400">{pwMsg}</p>}
        {pwOpen && (
          <form
            onSubmit={(e) => void handlePasswordChange(e)}
            className="grid max-w-md gap-2 border-t pt-3"
          >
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
            <div>
              <button
                type="submit"
                className="h-8 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                Update Password
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Preferences */}
      {loading ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground">
          Loading preferences…
        </div>
      ) : settings ? (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="rounded-xl border bg-card p-5 space-y-4"
        >
          <h2 className="font-display text-sm font-semibold">Preferences</h2>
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
                  setSettings((s) =>
                    s ? { ...s, officeLabel: e.target.value } : s,
                  )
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
                      ? {
                          ...s,
                          defaultLanguage:
                            e.target.value === "te" ? "te" : "en",
                        }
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
              <span className="text-muted-foreground">Birthday Reminder Hour (IST)</span>
              <input
                type="number"
                min={0}
                max={20}
                disabled={!canEdit}
                value={settings.birthdayReminderHour}
                onChange={(e) =>
                  setSettings((s) =>
                    s
                      ? {
                          ...s,
                          birthdayReminderHour: Number(e.target.value) || 7,
                        }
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
      ) : (
        <div className="rounded-xl border border-dashed bg-card p-6 text-xs text-muted-foreground">
          Unable to load preferences right now. Use Retry above to try again.
        </div>
      )}
    </div>
  );
}
