import { useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldAlert } from "lucide-react";
import { iamApi } from "./iamApi";
import type { IamUserProfile } from "./iamTypes";

export function ForcePasswordChangeModal({
  token,
  email,
  name,
  onSuccess,
  onSignOut,
}: {
  token: string;
  email: string;
  name?: string;
  onSuccess: (nextSession: {
    token: string;
    user: IamUserProfile;
    message: string;
  }) => void;
  onSignOut: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [doneMessage, setDoneMessage] = useState("");

  const hasMinLen = newPassword.length >= 12;
  const isPassphrase = newPassword.length >= 16;
  const classesCount =
    (/[a-z]/.test(newPassword) ? 1 : 0) +
    (/[A-Z]/.test(newPassword) ? 1 : 0) +
    (/[0-9]/.test(newPassword) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(newPassword) ? 1 : 0);
  const meetsComplexity = isPassphrase || classesCount >= 3;
  const differsFromTemp =
    Boolean(currentPassword) && newPassword !== currentPassword;
  const matchesConfirm =
    Boolean(newPassword) && newPassword === confirmPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!currentPassword) {
      setError("Please enter your temporary password.");
      return;
    }
    if (!hasMinLen) {
      setError("New password must be at least 12 characters long.");
      return;
    }
    if (!meetsComplexity) {
      setError(
        "Passwords under 16 characters must include at least 3 character classes (uppercase, lowercase, number, symbol), or use a 16+ character passphrase.",
      );
      return;
    }
    if (!differsFromTemp) {
      setError("New password must be different from your temporary password.");
      return;
    }
    if (!matchesConfirm) {
      setError("New password and confirmation do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await iamApi.changePassword(token, {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setDoneMessage(
        res.message ||
          "Password changed successfully. Your account is now ready to use.",
      );
      onSuccess({
        token: res.token,
        user: res.user,
        message: res.message,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update password.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-lg rounded-2xl border bg-card p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3 border-b pb-5">
          <div className="flex size-12 items-center justify-center rounded-xl bg-primary font-display text-lg font-bold text-primary-foreground">
            JV
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold">JanaVignanam</h1>
            <p className="text-xs text-muted-foreground">
              Welcome{name ? `, ${name}` : ""} ({email})
            </p>
          </div>
        </div>

        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-primary/30 bg-primary/10 p-3.5 text-sm text-foreground">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-primary" />
          <p className="font-medium leading-snug">
            For your security, you must change your temporary password before accessing JanaVignanam.
          </p>
        </div>

        {doneMessage ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">
            <CheckCircle2 className="size-4 shrink-0" />
            <span>{doneMessage}</span>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Temporary Password *
              </label>
              <div className="relative">
                <input
                  type={showCurrent ? "text" : "password"}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="h-11 w-full rounded-lg border bg-background px-3 pr-10 text-sm outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Enter temporary password from email"
                />
                <button
                  type="button"
                  aria-label={
                    showCurrent
                      ? "Hide temporary password"
                      : "Show temporary password"
                  }
                  onClick={() => setShowCurrent((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showCurrent ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                New Password *
              </label>
              <div className="relative">
                <input
                  type={showNew ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={12}
                  maxLength={256}
                  required
                  autoComplete="new-password"
                  className="h-11 w-full rounded-lg border bg-background px-3 pr-10 text-sm outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Minimum 12 characters (passphrases up to 256 supported)"
                />
                <button
                  type="button"
                  aria-label={
                    showNew ? "Hide new password" : "Show new password"
                  }
                  onClick={() => setShowNew((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showNew ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Confirm New Password *
              </label>
              <div className="relative">
                <input
                  type={showConfirm ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  minLength={12}
                  maxLength={256}
                  required
                  autoComplete="new-password"
                  className="h-11 w-full rounded-lg border bg-background px-3 pr-10 text-sm outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Re-enter your new password"
                />
                <button
                  type="button"
                  aria-label={
                    showConfirm
                      ? "Hide confirm password"
                      : "Show confirm password"
                  }
                  onClick={() => setShowConfirm((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showConfirm ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border bg-background/60 p-3.5 text-xs">
              <p className="font-semibold text-foreground">
                Password Requirements
              </p>
              <p
                className={
                  hasMinLen ? "text-emerald-400" : "text-muted-foreground"
                }
              >
                {hasMinLen ? "✓" : "•"} Minimum 12 characters (long passphrases
                64+ supported)
              </p>
              <p
                className={
                  meetsComplexity ? "text-emerald-400" : "text-muted-foreground"
                }
              >
                {meetsComplexity ? "✓" : "•"} At least 3 character classes (or
                16+ char passphrase)
              </p>
              <p
                className={
                  differsFromTemp
                    ? "text-emerald-400"
                    : "text-muted-foreground"
                }
              >
                {differsFromTemp ? "✓" : "•"} Must differ from your temporary
                password
              </p>
              <p
                className={
                  matchesConfirm ? "text-emerald-400" : "text-muted-foreground"
                }
              >
                {matchesConfirm ? "✓" : "•"} Confirmation must match new
                password
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={onSignOut}
                className="h-11 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted"
              >
                Sign Out
              </button>
              <button
                type="submit"
                disabled={loading}
                className="h-11 flex-1 rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {loading
                  ? "Updating Password…"
                  : "Change Password & Continue"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
