import { useMemo, useState } from "react";
import {
  FileText,
  KeyRound,
  LayoutGrid,
  MapPin,
  ScrollText,
  ShieldCheck,
  ShieldPlus,
  Users,
} from "lucide-react";
import { UploadedDocumentsPanel } from "@/office-data/UploadedDocumentsPanel";
import { IamAuditTab } from "./IamAuditTab";
import { IamErrorBoundary } from "./IamErrorBoundary";
import { IamLocationsTab } from "./IamLocationsTab";
import { IamOverviewTab } from "./IamOverviewTab";
import { IamPermissionsTab } from "./IamPermissionsTab";
import { IamRolesTab } from "./IamRolesTab";
import { IamSessionsTab } from "./IamSessionsTab";
import { IamUsersTab } from "./IamUsersTab";
import { usePermissions } from "./PermissionsContext";

type IamSectionId =
  | "overview"
  | "users"
  | "roles"
  | "permissions"
  | "locations"
  | "office_documents"
  | "audit"
  | "sessions";

export function IamPage({ token }: { token: string }) {
  const { hasPermission, hasAnyPermission } = usePermissions();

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
    ];
    return defs.filter((t) => t.allowed);
  }, [hasPermission, hasAnyPermission]);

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
          <div className="office-data-portal">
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
      </IamErrorBoundary>
    </div>
  );
}
