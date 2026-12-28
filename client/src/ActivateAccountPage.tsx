import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import { iamApi } from "@/iam/iamApi";

const SESSION_KEY = "janavignanam.session";

function extractInitialToken(
  paramToken: string | undefined,
  search: string,
  hash: string,
): string {
  if (paramToken && paramToken.trim()) return paramToken.trim();
  const queryToken = new URLSearchParams(search).get("token");
  if (queryToken && queryToken.trim()) return queryToken.trim();
  if (hash) {
    const cleanHash = hash.replace(/^#/, "");
    const hashParams = new URLSearchParams(cleanHash);
    const hashToken = hashParams.get("token");
    if (hashToken && hashToken.trim()) return hashToken.trim();
    if (cleanHash && !cleanHash.includes("=")) return cleanHash.trim();
  }
  return "";
}

export default function ActivateAccountPage() {
  const { token: paramToken } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [activationToken] = useState(() =>
    extractInitialToken(paramToken, location.search, location.hash),
  );
  const [verifying, setVerifying] = useState(true);
  const [accountInfo, setAccountInfo] = useState<{
    fullName: string;
    email: string;
    roleName: string;
    expiresAt: string;
  } | null>(null);
  const [verifyError, setVerifyError] = useState("");

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [completed, setCompleted] = useState(false);

  // Immediately clear token from the URL bar once captured into memory
  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      (paramToken || location.search || location.hash)
    ) {
      window.history.replaceState(null, "", "/activate-account");
    }
  }, [paramToken, location.search, location.hash]);

  useEffect(() => {
    if (!activationToken) {
      setVerifyError(
        "Missing account activation token. Open the full link received on WhatsApp or ask your administrator for Resend via WhatsApp.",
      );
      setVerifying(false);
      return;
    }

    let cancelled = false;
    setVerifying(true);
    iamApi
      .verifyActivation(activationToken)
      .then((res) => {
        if (!cancelled) {
          setAccountInfo(res);
          setVerifyError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setVerifyError(
            err instanceof Error
              ? err.message
              : "This activation link is invalid or has expired.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setVerifying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activationToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError("");
    if (password.length < 12) {
      setSubmitError("Password must be at least 12 characters long.");
      return;
    }
    if (password.length > 256) {
      setSubmitError("Password cannot exceed 256 characters.");
      return;
    }
    if (password !== confirm) {
      setSubmitError("New password and confirm password must match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await iamApi.completeActivation({
        token: activationToken,
        newPassword: password,
        confirmPassword: confirm,
      });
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
      setCompleted(true);
      window.setTimeout(() => navigate("/", { replace: true }), 1400);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Could not activate account. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 shadow-xl">
        <div className="mb-6 flex items-center gap-3 border-b border-border pb-4">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary font-display text-sm font-bold text-primary-foreground">
            JV
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold text-foreground">
              Activate Your Account
            </h1>
            <p className="text-xs text-muted-foreground">
              JanaVignanam MP Office Workspace
            </p>
          </div>
        </div>

        {verifying ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            Verifying your single-use activation link…
          </div>
        ) : verifyError ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <span>{verifyError}</span>
            </div>
            <button
              type="button"
              onClick={() => navigate("/", { replace: true })}
              className="flex h-10 w-full items-center justify-center rounded-lg border text-xs font-medium hover:bg-muted"
            >
              Return to Sign In
            </button>
          </div>
        ) : completed ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4" />
              Account activated & password set
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Opening your authorized JanaVignanam workspace…
            </p>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {accountInfo ? (
              <div className="rounded-xl border bg-background/60 p-3.5 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-primary">
                  <ShieldCheck className="size-3.5" />
                  Verified Onboarding Account
                </div>
                <p className="text-foreground">
                  <strong>{accountInfo.fullName}</strong> ({accountInfo.email})
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  Assigned Role: {accountInfo.roleName}
                </p>
              </div>
            ) : null}

            <p className="text-xs text-muted-foreground">
              For your security, you must set a permanent password (minimum 12
              characters) before accessing JanaVignanam.
            </p>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                New Password *
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={12}
                  maxLength={256}
                  required
                  autoComplete="new-password"
                  className="h-11 w-full rounded-lg border bg-background px-3 pr-10 text-sm outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Minimum 12 characters (passphrases supported)"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-label={showPassword ? "Hide password" : "Show password"}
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
                Confirm New Password *
              </label>
              <input
                type={showPassword ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                minLength={12}
                maxLength={256}
                required
                autoComplete="new-password"
                className="h-11 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                placeholder="Re-enter your new password"
              />
            </div>

            <div className="rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <KeyRound className="size-3.5 text-primary" />
                Password Security Rules
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                <li>Minimum 12 characters (long passphrases supported up to 256)</li>
                <li>For 12–15 characters, include uppercase, lowercase, number, or symbol</li>
                <li>Do not use common passwords or your name/email</li>
              </ul>
            </div>

            {submitError && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {submitting ? "Activating Account…" : "Set Password & Continue"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
