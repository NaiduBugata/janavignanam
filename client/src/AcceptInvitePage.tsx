import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldAlert } from "lucide-react";
import { iamApi } from "@/iam/iamApi";

const SESSION_KEY = "janavignanam.session";

export default function AcceptInvitePage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const res = await iamApi.acceptInvitation(token, password);
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({
          token: res.token,
          email: res.user.email,
          name: res.user.name,
          role: res.user.role,
          roleName: res.user.roleName,
          workspaceId: res.user.workspaceId,
          effectivePermissions: res.user.effectivePermissions,
          mustChangePassword: false,
          isProtectedOwner: res.user.isProtectedOwner,
          isSuperAdmin: res.user.isSuperAdmin,
        }),
      );
      setDone(true);
      window.setTimeout(() => navigate("/", { replace: true }), 1200);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "This invitation could not be verified.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <KeyRound className="size-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold">
              Activate Your Account
            </h1>
            <p className="text-sm text-muted-foreground">
              JanaVignanam Workspace Access
            </p>
          </div>
        </div>

        {done ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4" />
              Account activated
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Redirecting you to the dashboard...
            </p>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Set a strong password (minimum 8 characters) to complete your
              single-use workspace invitation.
            </p>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                New Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  required
                  className="h-11 w-full rounded-lg border bg-background px-3 pr-10 text-sm outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Enter new password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Confirm Password
              </label>
              <input
                type={showPassword ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                minLength={8}
                required
                className="h-11 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                placeholder="Repeat new password"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-11 w-full items-center justify-center rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {loading ? "Activating..." : "Activate Account & Sign In"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
