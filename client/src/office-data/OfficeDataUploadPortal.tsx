import { useCallback, useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ChevronRight,
  Eye,
  EyeOff,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Table2,
  Plus,
  Upload,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { ForcePasswordChangeModal } from "@/iam/ForcePasswordChangeModal";
import { hasPerm } from "@/iam/permissions";
import { PermissionsProvider } from "@/iam/PermissionsContext";
import { DocumentUploadPanel } from "./DocumentUploadPanel";
import { DynamicManualForm } from "./DynamicManualForm";
import { officeDataApi } from "./officeDataApi";
import {
  OfficeDataUploadLayout,
  type PortalNavView,
} from "./OfficeDataUploadLayout";
import type { OfficeDataCatalog } from "./officeDataTypes";
import { SpreadsheetUploadPanel } from "./SpreadsheetUploadPanel";
import { StoredRecordsPanel } from "./StoredRecordsPanel";
import { UploadHistoryPanel } from "./UploadHistoryPanel";

type PortalSession = {
  id?: string;
  token: string;
  email: string;
  name: string;
  role?: string;
  roleName?: string;
  workspaceId?: string;
  effectivePermissions?: string[];
  mustChangePassword?: boolean;
  isProtectedOwner?: boolean;
  isSuperAdmin?: boolean;
};

type AuthState =
  | "initializing"
  | "unauthenticated"
  | "session_expired"
  | "password_change_required"
  | "access_denied"
  | "backend_unavailable"
  | "request_failed"
  | "authenticated";

type SectionTab = "upload" | "manual" | "records";
type UploadKind = "spreadsheet" | "document";

const PORTAL_SESSION_KEY = "janavignanam.office_portal.session";

function readPortalSession(): PortalSession | null {
  try {
    const raw = JSON.parse(
      localStorage.getItem(PORTAL_SESSION_KEY) ?? "null",
    ) as PortalSession | null;
    return raw?.token ? raw : null;
  } catch {
    return null;
  }
}

function savePortalSession(next: PortalSession | null): void {
  try {
    if (!next) {
      localStorage.removeItem(PORTAL_SESSION_KEY);
    } else {
      localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
}

function classifyFetchError(err: unknown): {
  state: "session_expired" | "backend_unavailable" | "request_failed";
  message: string;
} {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      return {
        state: "session_expired",
        message: "Your session expired or was revoked. Please sign in again.",
      };
    }
    if (err.status === 408 || err.status === 502 || err.status === 503 || err.status === 504) {
      return {
        state: "backend_unavailable",
        message: err.message || "The authentication backend is temporarily unavailable.",
      };
    }
    if (err.status === 404) {
      return {
        state: "backend_unavailable",
        message:
          "Portal backend endpoint returned 404 Not Found. Verify the latest backend deployment is running.",
      };
    }
    return {
      state: "request_failed",
      message: err.message || `Request failed (${err.status}).`,
    };
  }
  return {
    state: "backend_unavailable",
    message:
      err instanceof Error
        ? `Unable to reach the backend server (${err.message}).`
        : "Unable to reach the backend server.",
  };
}

export function OfficeDataUploadLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state || {}) as { notice?: string };

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(routeState.notice || "");
  const [loading, setLoading] = useState(false);
  const [checkingExisting, setCheckingExisting] = useState(() =>
    Boolean(readPortalSession()?.token),
  );
  const [firstLoginSession, setFirstLoginSession] =
    useState<PortalSession | null>(null);

  useEffect(() => {
    const stored = readPortalSession();
    if (!stored?.token) {
      setCheckingExisting(false);
      return;
    }
    let cancelled = false;
    api<PortalSession>("/api/workspace/me", {
      token: stored.token,
      timeoutMs: 10000,
    })
      .then((me) => {
        if (cancelled) return;
        const refreshed: PortalSession = {
          ...stored,
          id: me.id ?? stored.id,
          email: me.email ?? stored.email,
          name: me.name ?? stored.name,
          role: me.role ?? stored.role,
          roleName: me.roleName ?? stored.roleName,
          workspaceId: me.workspaceId ?? stored.workspaceId,
          effectivePermissions: Array.isArray(me.effectivePermissions)
            ? me.effectivePermissions
            : stored.effectivePermissions,
          mustChangePassword: Boolean(me.mustChangePassword),
          isProtectedOwner: Boolean(me.isProtectedOwner),
          isSuperAdmin: Boolean(me.isSuperAdmin),
        };
        savePortalSession(refreshed);
        if (refreshed.mustChangePassword) {
          setFirstLoginSession(refreshed);
          return;
        }
        navigate("/office-data-upload", { replace: true });
      })
      .catch((err) => {
        if (cancelled) return;
        savePortalSession(null);
        if (
          err instanceof ApiError &&
          err.status === 403 &&
          err.code === "PASSWORD_CHANGE_REQUIRED"
        ) {
          setFirstLoginSession({ ...stored, mustChangePassword: true });
          return;
        }
        if (err instanceof ApiError && err.status === 401) {
          setNotice("Your previous session expired. Please sign in again.");
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingExisting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  if (firstLoginSession) {
    return (
      <div className="office-data-portal min-h-screen bg-slate-50">
        <ForcePasswordChangeModal
          token={firstLoginSession.token}
          email={firstLoginSession.email}
          name={firstLoginSession.name}
          onSignOut={() => {
            savePortalSession(null);
            setFirstLoginSession(null);
          }}
          onSuccess={({ token: freshToken, user: freshUser }) => {
            const updated: PortalSession = {
              id: freshUser.id,
              token: freshToken,
              email: freshUser.email,
              name: freshUser.name,
              role: freshUser.role,
              roleName: freshUser.roleName,
              workspaceId: freshUser.workspaceId,
              effectivePermissions: freshUser.effectivePermissions,
              mustChangePassword: false,
              isProtectedOwner: freshUser.isProtectedOwner,
              isSuperAdmin: freshUser.isSuperAdmin,
            };
            savePortalSession(updated);
            navigate("/office-data-upload", { replace: true });
          }}
        />
      </div>
    );
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const res = await api<{ token: string; user: PortalSession }>(
        "/api/workspace/login",
        {
          method: "POST",
          body: { email: email.trim(), password },
          timeoutMs: 15000,
        },
      );
      const saved: PortalSession = {
        id: res.user.id,
        token: res.token,
        email: res.user.email,
        name: res.user.name,
        role: res.user.role,
        roleName: res.user.roleName,
        workspaceId: res.user.workspaceId,
        effectivePermissions: res.user.effectivePermissions,
        mustChangePassword: res.user.mustChangePassword,
        isProtectedOwner: res.user.isProtectedOwner,
        isSuperAdmin: res.user.isSuperAdmin,
      };
      savePortalSession(saved);
      if (saved.mustChangePassword) {
        setFirstLoginSession(saved);
        return;
      }
      navigate("/office-data-upload", { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(
          "Unable to reach the authentication service. Please check your connection and retry.",
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="office-data-portal flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-xl bg-[#1e3a5f] font-display text-lg font-bold text-white">
            JV
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900">
              JanaVignanam
            </h1>
            <p className="text-xs font-medium text-[#b45309]">
              Office Data Upload Portal
            </p>
          </div>
        </div>

        <h2 className="font-display text-2xl font-semibold text-slate-900">
          Authorized Sign In
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Sign in to upload and manage official MP office records.
        </p>

        {notice && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {notice}
          </div>
        )}

        {checkingExisting ? (
          <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            Checking existing session…
          </div>
        ) : (
          <form
            data-portal-login="office-data-upload"
            onSubmit={(event) => void handleSubmit(event)}
            className="mt-6 space-y-4"
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                Email or Username
              </label>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="username"
                className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#1e3a5f]/20"
                placeholder="operator@domain.gov.in"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={8}
                  required
                  autoComplete="current-password"
                  className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 pr-10 text-sm text-slate-900 outline-none focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#1e3a5f]/20"
                  placeholder="Enter password (8+ characters)"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((c) => !c)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#1e3a5f] font-medium text-white hover:bg-[#172e4c] disabled:opacity-60"
            >
              {loading ? "Signing in…" : "Sign In"}
              {loading ? null : <ChevronRight className="size-4" />}
            </button>

            <p className="pt-2 text-center text-xs text-slate-500">
              Forgot password? Contact your workspace administrator to issue a
              secure password reset through IAM.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export function OfficeDataUploadPortal() {
  const navigate = useNavigate();
  const [session, setSession] = useState<PortalSession | null>(
    readPortalSession,
  );
  const [authState, setAuthState] = useState<AuthState>(() =>
    readPortalSession()?.token ? "initializing" : "unauthenticated",
  );
  const [authError, setAuthError] = useState("");
  const [authAttempt, setAuthAttempt] = useState(0);

  const signOut = useCallback(
    (notice?: string) => {
      const tok = session?.token;
      savePortalSession(null);
      setSession(null);
      if (tok) {
        void api("/api/workspace/logout", { method: "POST", token: tok }).catch(
          () => {},
        );
      }
      navigate("/office-data-upload/login", {
        replace: true,
        state: notice ? { notice } : undefined,
      });
    },
    [session?.token, navigate],
  );

  useEffect(() => {
    const current = readPortalSession();
    if (!current?.token) {
      setSession(null);
      setAuthState("unauthenticated");
      return;
    }

    let cancelled = false;
    setAuthState("initializing");
    setAuthError("");

    api<PortalSession>("/api/workspace/me", {
      token: current.token,
      timeoutMs: 12000,
    })
      .then((me) => {
        if (cancelled) return;
        const next: PortalSession = {
          ...current,
          id: me.id ?? current.id,
          email: me.email ?? current.email,
          name: me.name ?? current.name,
          role: me.role ?? current.role,
          roleName: me.roleName ?? current.roleName,
          workspaceId: me.workspaceId ?? current.workspaceId,
          effectivePermissions: Array.isArray(me.effectivePermissions)
            ? me.effectivePermissions
            : [],
          mustChangePassword: Boolean(me.mustChangePassword),
          isProtectedOwner: Boolean(me.isProtectedOwner),
          isSuperAdmin: Boolean(me.isSuperAdmin),
        };
        savePortalSession(next);
        setSession(next);

        if (next.mustChangePassword) {
          setAuthState("password_change_required");
        } else if (!hasPerm(next.effectivePermissions, "office_data.view")) {
          setAuthState("access_denied");
        } else {
          setAuthState("authenticated");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (
          err instanceof ApiError &&
          err.status === 403 &&
          err.code === "PASSWORD_CHANGE_REQUIRED"
        ) {
          const next = { ...current, mustChangePassword: true, effectivePermissions: [] };
          savePortalSession(next);
          setSession(next);
          setAuthState("password_change_required");
          return;
        }
        const classified = classifyFetchError(err);
        if (classified.state === "session_expired") {
          savePortalSession(null);
          setSession(null);
          setAuthError(classified.message);
          setAuthState("session_expired");
          return;
        }
        setAuthError(classified.message);
        setAuthState(classified.state);
      });

    return () => {
      cancelled = true;
    };
  }, [authAttempt]);

  if (authState === "unauthenticated" || authState === "session_expired") {
    return (
      <Navigate
        to="/office-data-upload/login"
        replace
        state={authError ? { notice: authError } : undefined}
      />
    );
  }

  if (authState === "initializing") {
    return (
      <div className="office-data-portal flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-5 text-sm text-slate-600 shadow-xs">
          Verifying upload portal session…
        </div>
      </div>
    );
  }

  if (authState === "backend_unavailable" || authState === "request_failed") {
    return (
      <div className="office-data-portal flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-amber-700">
            <AlertTriangle className="size-5 shrink-0" />
            <h1 className="font-display text-lg font-semibold text-slate-900">
              {authState === "backend_unavailable"
                ? "Portal Backend Unavailable"
                : "Authentication Check Failed"}
            </h1>
          </div>
          <p className="text-sm text-slate-600">{authError}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAuthAttempt((n) => n + 1)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1e3a5f] px-4 text-xs font-medium text-white hover:bg-[#172e4c]"
            >
              <RefreshCw className="size-3.5" />
              Retry
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Back to Sign In
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (authState === "password_change_required" && session) {
    return (
      <div className="office-data-portal min-h-screen bg-slate-50">
        <ForcePasswordChangeModal
          token={session.token}
          email={session.email}
          name={session.name}
          onSignOut={() => signOut()}
          onSuccess={({ token: freshToken, user: freshUser }) => {
            const updated: PortalSession = {
              id: freshUser.id,
              token: freshToken,
              email: freshUser.email,
              name: freshUser.name,
              role: freshUser.role,
              roleName: freshUser.roleName,
              workspaceId: freshUser.workspaceId,
              effectivePermissions: freshUser.effectivePermissions,
              mustChangePassword: false,
              isProtectedOwner: freshUser.isProtectedOwner,
              isSuperAdmin: freshUser.isSuperAdmin,
            };
            savePortalSession(updated);
            setSession(updated);
            if (!hasPerm(updated.effectivePermissions, "office_data.view")) {
              setAuthState("access_denied");
            } else {
              setAuthState("authenticated");
            }
          }}
        />
      </div>
    );
  }

  if (authState === "access_denied" || !session) {
    return (
      <div className="office-data-portal flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <ShieldAlert className="size-6" />
          </div>
          <h1 className="font-display text-xl font-semibold text-slate-900">
            Access Denied
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Your account ({session?.email || "current user"}) does not have{" "}
            <code>office_data.view</code> permission for the Office Data Upload
            Portal.
          </p>
          <button
            type="button"
            onClick={() => signOut()}
            className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            <LogOut className="size-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return (
    <PermissionsProvider
      token={session.token}
      user={session}
      permissions={session.effectivePermissions}
      permissionsLoaded={true}
    >
      <PortalWorkspace session={session} onSignOut={signOut} />
    </PermissionsProvider>
  );
}

function PortalWorkspace({
  session,
  onSignOut,
}: {
  session: PortalSession;
  onSignOut: (notice?: string) => void;
}) {
  const canUpload = hasPerm(session.effectivePermissions, "office_data.upload");
  const canCreate = hasPerm(session.effectivePermissions, "office_data.create");

  const [catalog, setCatalog] = useState<OfficeDataCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [activeView, setActiveView] = useState<PortalNavView>(
    "constituency_location",
  );
  const [activeTab, setActiveTab] = useState<SectionTab>(
    canUpload ? "upload" : "records",
  );
  const [uploadKind, setUploadKind] = useState<UploadKind>("spreadsheet");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [refreshSignal, setRefreshSignal] = useState(0);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const cat = await officeDataApi.getCatalog(session.token);
      setCatalog(cat);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onSignOut("Your session expired or was revoked. Please sign in again.");
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load upload portal configuration.",
      );
    } finally {
      setLoading(false);
    }
  }, [session.token, onSignOut]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const triggerRefresh = () => {
    setRefreshSignal((n) => n + 1);
  };

  if (loading) {
    return (
      <div className="office-data-portal flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-5 text-sm text-slate-600 shadow-xs">
          Loading Office Data Upload Portal…
        </div>
      </div>
    );
  }

  if (error || !catalog) {
    return (
      <div className="office-data-portal flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-2 flex items-center gap-2 text-red-700">
            <AlertTriangle className="size-5 shrink-0" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Could Not Open Upload Portal
            </h2>
          </div>
          <p className="text-sm text-slate-600">
            {error || "Upload portal configuration is unavailable."}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1e3a5f] px-4 text-xs font-medium text-white hover:bg-[#172e4c]"
            >
              <RefreshCw className="size-3.5" />
              Retry
            </button>
            <button
              type="button"
              onClick={() => onSignOut()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="size-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const currentSection =
    activeView !== "upload_history"
      ? catalog.sections.find((s) => s.id === activeView) ||
        catalog.sections[0]
      : null;

  const effectiveCategory = currentSection
    ? currentSection.categories.some((c) => c.id === selectedCategory)
      ? selectedCategory
      : currentSection.categories[0].id
    : "";

  const handleSelectView = (view: PortalNavView) => {
    setActiveView(view);
    setSelectedCategory("");
    if (view !== "upload_history") {
      setActiveTab(canUpload ? "upload" : "records");
      setUploadKind(view === "official_documents" ? "document" : "spreadsheet");
    }
  };

  return (
    <OfficeDataUploadLayout
      sections={catalog.sections}
      activeView={activeView}
      onSelectView={handleSelectView}
      user={session}
      onSignOut={() => onSignOut()}
    >
      {activeView === "upload_history" ? (
        <UploadHistoryPanel
          token={session.token}
          refreshSignal={refreshSignal}
          onRetried={triggerRefresh}
        />
      ) : currentSection ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {currentSection.label}
              </h2>
              <p className="text-xs text-slate-500">
                {currentSection.description}
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {canUpload && (
                <button
                  type="button"
                  onClick={() => setActiveTab("upload")}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                    activeTab === "upload"
                      ? "border-[#1e3a5f] bg-[#1e3a5f] text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Upload className="size-3.5" />
                  Upload Files
                </button>
              )}
              {canCreate && currentSection.id !== "official_documents" && (
                <button
                  type="button"
                  onClick={() => setActiveTab("manual")}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                    activeTab === "manual"
                      ? "border-[#1e3a5f] bg-[#1e3a5f] text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Plus className="size-3.5" />
                  Manual Entry
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab("records")}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                  activeTab === "records"
                    ? "border-[#1e3a5f] bg-[#1e3a5f] text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Table2 className="size-3.5" />
                Saved Records
              </button>
            </div>
          </div>

          {activeTab === "upload" && canUpload && (
            <div className="space-y-4">
              {currentSection.id !== "official_documents" && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setUploadKind("spreadsheet")}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      uploadKind === "spreadsheet"
                        ? "border-[#1e3a5f] bg-[#1e3a5f]/10 text-[#1e3a5f]"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    Excel / CSV Upload
                  </button>
                  <button
                    type="button"
                    onClick={() => setUploadKind("document")}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      uploadKind === "document"
                        ? "border-[#1e3a5f] bg-[#1e3a5f]/10 text-[#1e3a5f]"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    PDF / Supporting Document Upload
                  </button>
                </div>
              )}

              {uploadKind === "spreadsheet" &&
              currentSection.id !== "official_documents" ? (
                <SpreadsheetUploadPanel
                  token={session.token}
                  section={currentSection}
                  categoryId={effectiveCategory}
                  geography={catalog.geography}
                  departments={catalog.departments}
                  onCategoryChange={setSelectedCategory}
                  onCommitted={triggerRefresh}
                />
              ) : (
                <DocumentUploadPanel
                  token={session.token}
                  catalog={catalog}
                  section={currentSection}
                  categoryId={effectiveCategory}
                  onCommitted={triggerRefresh}
                />
              )}
            </div>
          )}

          {activeTab === "manual" && canCreate && (
            <DynamicManualForm
              token={session.token}
              section={currentSection}
              categoryId={effectiveCategory}
              geography={catalog.geography}
              onCategoryChange={setSelectedCategory}
              onSaved={triggerRefresh}
            />
          )}

          {activeTab === "records" && (
            <StoredRecordsPanel
              token={session.token}
              catalog={catalog}
              section={currentSection}
              selectedCategory={selectedCategory}
              onCategoryChange={setSelectedCategory}
              refreshSignal={refreshSignal}
              onMutated={triggerRefresh}
            />
          )}
        </div>
      ) : null}
    </OfficeDataUploadLayout>
  );
}
