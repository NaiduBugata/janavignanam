import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  FileText,
  KeyRound,
  LayoutGrid,
  MapPin,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  ShieldPlus,
  Users,
} from "lucide-react";
import { UploadedDocumentsPanel } from "@/office-data/UploadedDocumentsPanel";
import AdminAccess from "@/mediasphere/components/desk/AdminAccess";
import {
  getAdminFetchStatus,
  getAdminHealth,
  triggerAdminFetch,
} from "@/mediasphere/services/adminApi";
import "@/mediasphere/mediasphere.css";
import { IamAuditTab } from "./IamAuditTab";
import { IamErrorBoundary } from "./IamErrorBoundary";
import { IamLocationsTab } from "./IamLocationsTab";
import { IamOverviewTab } from "./IamOverviewTab";
import { IamPermissionsTab } from "./IamPermissionsTab";
import { IamRolesTab } from "./IamRolesTab";
import { IamSessionsTab } from "./IamSessionsTab";
import { IamUsersTab } from "./IamUsersTab";
import { usePermissions } from "./PermissionsContext";
import { canViewSystemOps } from "./permissions";

type IamSectionId =
  | "overview"
  | "users"
  | "roles"
  | "permissions"
  | "locations"
  | "office_documents"
  | "audit"
  | "sessions"
  | "system_ops";

export function IamPage({ token }: { token: string }) {
  const { permissions, hasPermission, hasAnyPermission } = usePermissions();

  const tabs = useMemo(() => {
    const defs: Array<{
      id: IamSectionId;
      label: string;
      icon: typeof Users;
      allowed: boolean;
    }> = [
      {
        id: "overview",
        label: "Overview",
        icon: LayoutGrid,
        allowed: hasAnyPermission(["iam.overview.view", "iam.users.view"]),
      },
      {
        id: "users",
        label: "Users",
        icon: Users,
        allowed: hasPermission("iam.users.view"),
      },
      {
        id: "roles",
        label: "Roles",
        icon: ShieldPlus,
        allowed: hasAnyPermission(["iam.roles.view", "iam.roles.manage"]),
      },
      {
        id: "permissions",
        label: "Permissions",
        icon: KeyRound,
        allowed: hasPermission("iam.permissions.manage"),
      },
      {
        id: "locations",
        label: "Location Access",
        icon: MapPin,
        allowed: hasPermission("iam.locations.manage"),
      },
      {
        id: "office_documents",
        label: "Office Data Documents",
        icon: FileText,
        allowed: hasPermission("office_data.view"),
      },
      {
        id: "audit",
        label: "Audit Logs",
        icon: ScrollText,
        allowed: hasPermission("iam.audit.view"),
      },
      {
        id: "sessions",
        label: "Active Sessions",
        icon: ShieldCheck,
        allowed: hasPermission("iam.sessions.view"),
      },
      {
        id: "system_ops",
        label: "System Operations",
        icon: Activity,
        allowed: canViewSystemOps(permissions),
      },
    ];
    return defs.filter((t) => t.allowed);
  }, [permissions, hasPermission, hasAnyPermission]);

  const [activeTab, setActiveTab] = useState<IamSectionId>(
    () => tabs[0]?.id || "overview",
  );
  const [selectedUserId, setSelectedUserId] = useState("");

  const currentTab = tabs.some((t) => t.id === activeTab)
    ? activeTab
    : tabs[0]?.id;

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wider text-primary">
          MP WORKSPACE GOVERNANCE
        </p>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ShieldCheck className="size-5" />
          </div>
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">
              Identity & Access Management
            </h1>
            <p className="text-sm text-muted-foreground">
              Manage Personal Assistants, staff roles, module permissions, constituency
              boundaries, active sessions, and administrative audit logs.
            </p>
          </div>
        </div>
      </div>

      {/* 7 IAM Section Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b pb-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = tab.id === currentTab;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-medium transition-colors ${
                active
                  ? "bg-primary text-primary-foreground"
                  : "border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      <IamErrorBoundary key={currentTab} sectionName={currentTab || "section"}>
        {currentTab === "overview" ? <IamOverviewTab token={token} /> : null}
        {currentTab === "users" ? (
          <IamUsersTab
            token={token}
            canCreate={hasPermission("iam.users.create")}
            canUpdate={hasPermission("iam.users.update")}
            canSuspend={hasPermission("iam.users.suspend")}
            canInvite={hasPermission("iam.users.invite")}
            canResetPassword={hasPermission("iam.users.reset_password")}
            canRevokeSessions={hasPermission("iam.sessions.revoke")}
            onManagePermissions={(uid) => {
              setSelectedUserId(uid);
              setActiveTab("permissions");
            }}
            onManageLocations={(uid) => {
              setSelectedUserId(uid);
              setActiveTab("locations");
            }}
          />
        ) : null}
        {currentTab === "roles" ? (
          <IamRolesTab token={token} canManage={hasPermission("iam.roles.manage")} />
        ) : null}
        {currentTab === "permissions" ? (
          <IamPermissionsTab
            token={token}
            selectedUserId={selectedUserId}
            onSelectUserId={setSelectedUserId}
            canManage={hasPermission("iam.permissions.manage")}
          />
        ) : null}
        {currentTab === "locations" ? (
          <IamLocationsTab
            token={token}
            selectedUserId={selectedUserId}
            onSelectUserId={setSelectedUserId}
            canManage={hasPermission("iam.locations.manage")}
          />
        ) : null}
        {currentTab === "office_documents" ? (
          <div className="jv-unified-office">
            <UploadedDocumentsPanel token={token} adminMode={true} />
          </div>
        ) : null}
        {currentTab === "audit" ? <IamAuditTab token={token} /> : null}
        {currentTab === "sessions" ? (
          <IamSessionsTab
            token={token}
            canRevoke={hasPermission("iam.sessions.revoke")}
          />
        ) : null}
        {currentTab === "system_ops" ? <AdminSystemOpsTab /> : null}
      </IamErrorBoundary>
    </div>
  );
}

function AdminSystemOpsTab() {
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [st, hl] = await Promise.all([getAdminFetchStatus(), getAdminHealth()]);
      setStatus(st as Record<string, unknown>);
      setHealth(hl as Record<string, unknown>);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not load system operations status.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFetch = async () => {
    setBusy(true);
    setMsg("");
    try {
      const res = await triggerAdminFetch();
      setMsg(
        res.data?.accepted
          ? `Pipeline fetch started (run ${res.data.run_id}).`
          : res.data?.message || "Fetch request completed.",
      );
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Fetch trigger failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold">
              News Fetch Pipeline & System Health
            </h2>
            <p className="text-xs text-muted-foreground">
              Monitor scheduled constituency news collection and trigger manual runs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs hover:bg-muted"
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFetch()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
            >
              {busy ? "Triggering…" : "Fetch News Now"}
            </button>
          </div>
        </div>
        {msg && <p className="text-xs text-primary">{msg}</p>}
        <div className="grid gap-3 sm:grid-cols-3 text-xs">
          <div className="rounded-lg border bg-background p-3">
            <p className="text-muted-foreground">Pipeline Status</p>
            <p className="mt-1 font-semibold uppercase">{String(status?.headline || "—")}</p>
          </div>
          <div className="rounded-lg border bg-background p-3">
            <p className="text-muted-foreground">Articles in Database</p>
            <p className="mt-1 font-semibold">{String(status?.articles_count ?? "—")}</p>
          </div>
          <div className="rounded-lg border bg-background p-3">
            <p className="text-muted-foreground">System Health</p>
            <p className="mt-1 font-semibold">{health?.ok ? "Healthy" : String(health?.status || "Checking")}</p>
          </div>
        </div>
      </div>

      <div className="mediasphere !bg-transparent">
        <AdminAccess onUnauthorized={() => {}} />
      </div>
    </div>
  );
}
