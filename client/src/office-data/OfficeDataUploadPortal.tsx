import { useCallback, useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  FileText,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  Table2,
  Upload,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  clearAuthSession,
  isOfficePortalOnlyUser,
  readAuthSession,
  resolveLandingRouteForUser,
  saveAuthSession,
  type AuthSession,
} from "@/lib/authSession";
import { ForcePasswordChangeModal } from "@/iam/ForcePasswordChangeModal";
import { hasPerm } from "@/iam/permissions";
import { PermissionsProvider } from "@/iam/PermissionsContext";
import { DynamicManualForm } from "./DynamicManualForm";
import { FlexibleUploadPanel } from "./FlexibleUploadPanel";
import { officeDataApi } from "./officeDataApi";
import {
  OfficeDataUploadLayout,
  type PortalNavView,
} from "./OfficeDataUploadLayout";
import type { OfficeDataCatalog } from "./officeDataTypes";
import { StoredRecordsPanel } from "./StoredRecordsPanel";
import { UploadHistoryPanel } from "./UploadHistoryPanel";
import { UploadedDocumentsPanel } from "./UploadedDocumentsPanel";

type PortalSession = AuthSession;

type AuthState =
  | "initializing"
  | "unauthenticated"
  | "session_expired"
  | "password_change_required"
  | "access_denied"
  | "backend_unavailable"
  | "request_failed"
  | "authenticated";

type SectionTab = "upload" | "documents" | "manual" | "records";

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
  const location = useLocation();
  const routeState = (location.state || {}) as { notice?: string };
  const existing = readAuthSession();

  if (existing?.token) {
    if (
      Array.isArray(existing.effectivePermissions) &&
      !hasPerm(existing.effectivePermissions, "office_data.view")
    ) {
      return <Navigate to={resolveLandingRouteForUser(existing)} replace />;
    }
    return <Navigate to="/office-data-upload" replace />;
  }

  return (
    <Navigate
      to="/"
      replace
      state={{
        returnTo: "/office-data-upload",
        ...(routeState.notice ? { notice: routeState.notice } : {}),
      }}
    />
  );
}

export function OfficeDataUploadPortal() {
  const navigate = useNavigate();
  const [session, setSession] = useState<PortalSession | null>(readAuthSession);
  const [authState, setAuthState] = useState<AuthState>(() =>
    readAuthSession()?.token ? "initializing" : "unauthenticated",
  );
  const [authError, setAuthError] = useState("");
  const [authAttempt, setAuthAttempt] = useState(0);

  const signOut = useCallback(
    (notice?: string) => {
      const tok = session?.token;
      clearAuthSession();
      setSession(null);
      if (tok) {
        void api("/api/workspace/logout", { method: "POST", token: tok }).catch(
          () => {},
        );
      }
      navigate("/", {
        replace: true,
        state: notice ? { notice } : undefined,
      });
    },
    [session?.token, navigate],
  );

  useEffect(() => {
    const current = readAuthSession();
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
        saveAuthSession(next);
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
          saveAuthSession(next);
          setSession(next);
          setAuthState("password_change_required");
          return;
        }
        const classified = classifyFetchError(err);
        if (classified.state === "session_expired") {
          clearAuthSession();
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
        to="/"
        replace
        state={{
          returnTo: "/office-data-upload",
          ...(authError ? { notice: authError } : {}),
        }}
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
            saveAuthSession(updated);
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
    const ownDest = session ? resolveLandingRouteForUser(session) : "/";
    const canGoDashboard = Boolean(session) && !isOfficePortalOnlyUser(session);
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
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {canGoDashboard && (
              <button
                type="button"
                onClick={() => navigate(ownDest, { replace: true })}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#1e3a5f] px-4 text-sm font-medium text-white hover:bg-[#172e4c]"
              >
                Go to My Dashboard
              </button>
            )}
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="size-4" />
              Sign Out
            </button>
          </div>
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
    canUpload ? "upload" : "documents",
  );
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
      setActiveTab(canUpload ? "upload" : "documents");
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
              <button
                type="button"
                onClick={() => setActiveTab("documents")}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                  activeTab === "documents"
                    ? "border-[#1e3a5f] bg-[#1e3a5f] text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <FileText className="size-3.5" />
                Uploaded Documents
              </button>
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
            <FlexibleUploadPanel
              token={session.token}
              catalog={catalog}
              section={currentSection}
              categoryId={effectiveCategory}
              onCategoryChange={setSelectedCategory}
              onUploaded={triggerRefresh}
              onOpenDocuments={() => setActiveTab("documents")}
            />
          )}

          {activeTab === "documents" && (
            <UploadedDocumentsPanel
              token={session.token}
              catalog={catalog}
              sectionId={currentSection.id}
              refreshSignal={refreshSignal}
              onMutated={triggerRefresh}
            />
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
