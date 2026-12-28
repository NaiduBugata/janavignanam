import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Eye,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  UserMinus,
  X,
} from "lucide-react";
import { CreateUserModal } from "./CreateUserModal";
import { iamApi } from "./iamApi";
import type {
  IamAuditEvent,
  IamLocationHierarchy,
  IamModuleDef,
  IamRoleItem,
  IamUserProfile,
} from "./iamTypes";
import {
  createEmptyLocationHierarchy,
  extractLocationLabel,
} from "./locationHierarchy";
import {
  deliveryBadgeClasses,
  formatDeliveryStatusLabel,
  formatLocationSummary,
  formatStatusLabel,
  formatWhatsAppStatusLabel,
  normalizeWhatsAppInput,
  statusBadgeClasses,
} from "./permissions";

function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

export function IamUsersTab({
  token,
  canCreate,
  canUpdate,
  canSuspend,
  canInvite,
  canResetPassword,
  canRevokeSessions,
  onManagePermissions,
  onManageLocations,
}: {
  token: string;
  canCreate: boolean;
  canUpdate: boolean;
  canSuspend: boolean;
  canInvite: boolean;
  canResetPassword: boolean;
  canRevokeSessions: boolean;
  onManagePermissions: (userId: string) => void;
  onManageLocations: (userId: string) => void;
}) {
  const [users, setUsers] = useState<IamUserProfile[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [constituencyFilter, setConstituencyFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");

  const [roles, setRoles] = useState<IamRoleItem[]>([]);
  const [modules, setModules] = useState<IamModuleDef[]>([]);
  const [hierarchy, setHierarchy] = useState<IamLocationHierarchy | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [metaError, setMetaError] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resendingUserId, setResendingUserId] = useState("");

  const [createOpen, setCreateOpen] = useState(false);

  const [detailUser, setDetailUser] = useState<IamUserProfile | null>(null);
  const [editUser, setEditUser] = useState<IamUserProfile | null>(null);
  const [editName, setEditName] = useState("");
  const [editMobile, setEditMobile] = useState("");
  const [editWhatsapp, setEditWhatsapp] = useState("");
  const [editWhatsappConsent, setEditWhatsappConsent] = useState(false);
  const [editDesignation, setEditDesignation] = useState("");
  const [editDepartment, setEditDepartment] = useState("");
  const [editEmployeeId, setEditEmployeeId] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editExpiry, setEditExpiry] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [activityUser, setActivityUser] = useState<IamUserProfile | null>(null);
  const [activityItems, setActivityItems] = useState<IamAuditEvent[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [rolesRes, regRes, locRes, deptRes] = await Promise.all([
        iamApi.listRoles(token),
        iamApi.getRegistry(token),
        iamApi.getLocations(token),
        iamApi.getDepartments(token),
      ]);
      setRoles([...rolesRes.system, ...rolesRes.custom]);
      setModules(regRes.modules);
      setHierarchy(locRes);
      setDepartments(deptRes.departments);
      setMetaError("");
    } catch (err) {
      setHierarchy((curr) => curr || createEmptyLocationHierarchy());
      setMetaError(
        err instanceof Error
          ? err.message
          : "Failed to load roles, permissions, or location hierarchy.",
      );
    }
  }, [token]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await iamApi.listUsers(token, {
        q,
        role: roleFilter,
        status: statusFilter,
        constituency: constituencyFilter,
        department: departmentFilter,
        page,
        limit: 15,
      });
      setUsers(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workspace users.");
    } finally {
      setLoading(false);
    }
  }, [token, q, roleFilter, statusFilter, constituencyFilter, departmentFilter, page]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const openEdit = (u: IamUserProfile) => {
    setEditUser(u);
    setEditName(u.name);
    setEditMobile(u.mobile || "");
    setEditWhatsapp(u.whatsappNumber || u.mobile || "");
    setEditWhatsappConsent(Boolean(u.whatsappOwnershipConfirmed));
    setEditDesignation(u.designation || "");
    setEditDepartment(u.department || "");
    setEditEmployeeId(u.employeeId || "");
    setEditRole(u.role);
    setEditExpiry(u.accessExpiresAt ? u.accessExpiresAt.slice(0, 10) : "");
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    setError("");
    setNotice("");

    const trimmedWa = editWhatsapp.trim();
    let normalizedWa: string | undefined;
    if (trimmedWa) {
      const check = normalizeWhatsAppInput(trimmedWa);
      if (!check.valid) {
        setError(check.error || "Invalid WhatsApp Mobile Number.");
        return;
      }
      if (!editWhatsappConsent) {
        setError(
          "Please confirm recipient ownership and WhatsApp onboarding consent before saving this WhatsApp number.",
        );
        return;
      }
      normalizedWa = check.e164Digits;
    }

    setSavingEdit(true);
    try {
      await iamApi.updateUser(token, editUser.id, {
        name: editName,
        mobile: editMobile,
        ...(normalizedWa
          ? {
              whatsappNumber: normalizedWa,
              whatsappOwnershipConfirmed: editWhatsappConsent,
            }
          : {}),
        designation: editDesignation,
        department: editDepartment,
        employeeId: editEmployeeId,
        role: editUser.isProtectedOwner ? undefined : editRole,
        accessExpiresAt: editExpiry
          ? new Date(`${editExpiry}T23:59:59+05:30`).toISOString()
          : null,
      });
      setNotice(`Updated account details for ${editName}.`);
      setEditUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSuspend = async (u: IamUserProfile) => {
    if (
      !window.confirm(
        `Suspend ${u.name} (${u.email})? All active sessions will be revoked immediately and subsequent API requests will be blocked.`,
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await iamApi.suspendUser(token, u.id);
      setNotice(`Suspended ${u.name} and revoked active sessions.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not suspend user.");
    }
  };

  const handleReactivate = async (u: IamUserProfile) => {
    setError("");
    setNotice("");
    try {
      await iamApi.reactivateUser(token, u.id);
      setNotice(`Reactivated ${u.name}.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reactivate user.");
    }
  };

  const handleResendCredentials = async (u: IamUserProfile) => {
    if (resendingUserId) return;
    if (!u.whatsappNumber && !u.mobile) {
      setError(
        `No WhatsApp Mobile Number is saved for ${u.name}. Click Edit User to add and confirm their WhatsApp number first.`,
      );
      return;
    }
    if (
      !window.confirm(
        `Generate a fresh single-use activation link for ${u.name} and send it via WhatsApp to ${u.whatsappNumberMasked || "their registered number"}? Any previous activation link will be invalidated.`,
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    setResendingUserId(u.id);
    try {
      const res = await iamApi.resendViaWhatsApp(token, u.id);
      const wa = res?.whatsappDelivery;
      const email = res?.emailDelivery;
      if (wa?.sent || email?.emailSent) {
        setNotice(wa?.message || email?.message || "WhatsApp onboarding activation link sent.");
      } else {
        const msg =
          wa?.message ||
          email?.message ||
          "WhatsApp activation delivery could not be completed.";
        const reason = wa?.error || email?.error;
        setError(reason && reason !== msg ? `${msg} (${reason})` : msg);
      }
      await loadUsers();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send WhatsApp activation.",
      );
    } finally {
      setResendingUserId("");
    }
  };

  const handleCheckDelivery = async (u: IamUserProfile) => {
    setError("");
    try {
      const res = await iamApi.checkDelivery(token, u.id);
      setUsers((curr) =>
        curr.map((row) => (row.id === res.user.id ? res.user : row)),
      );
      if (res.checked && res.lastEvent) {
        setNotice(`Email provider status for ${u.email}: ${res.lastEvent}`);
      } else if (!res.checked && res.reason) {
        setNotice(`Delivery tracking check: ${res.reason}`);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not verify delivery status.",
      );
    }
  };

  const handleResetPassword = async (u: IamUserProfile) => {
    if (
      !window.confirm(
        `Reset password for ${u.name}? A new secure 24-hour temporary password will be emailed to ${u.email}, existing sessions will be revoked, and the user must change their password on next sign-in.`,
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      const res = await iamApi.resetPassword(token, u.id);
      if (res?.emailDelivery?.emailSent) {
        setNotice(res.emailDelivery.message);
      } else {
        setError(
          res?.emailDelivery?.message ||
            "Temporary password reset completed, but email delivery status could not be confirmed.",
        );
      }
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset password.");
    }
  };

  const handleRevokeSessions = async (u: IamUserProfile) => {
    if (!window.confirm(`Revoke all active sessions for ${u.name}?`)) return;
    setError("");
    setNotice("");
    try {
      const res = await iamApi.revokeUserSessions(token, u.id);
      setNotice(`Revoked ${res.revokedCount} session(s) for ${u.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke sessions.");
    }
  };

  const openActivity = async (u: IamUserProfile) => {
    setActivityUser(u);
    setActivityLoading(true);
    try {
      const res = await iamApi.getUserActivity(token, u.id);
      setActivityItems(res.items);
    } catch {
      setActivityItems([]);
    } finally {
      setActivityLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Workspace Users</h2>
          <p className="text-sm text-muted-foreground">
            {total} total account{total === 1 ? "" : "s"}. Use suspension or deactivation instead of permanent deletion.
          </p>
        </div>
        {canCreate ? (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="size-4" />
            Create User
          </button>
        ) : null}
      </div>

      {/* Filters */}
      <div className="grid gap-2.5 rounded-xl border bg-card p-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, email, designation…"
            className="h-9 w-full rounded-lg border bg-background pl-9 pr-3 text-xs"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        >
          <option value="">All Roles</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        >
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="pending_invitation">Pending Invitation</option>
          <option value="suspended">Suspended</option>
          <option value="inactive">Inactive</option>
          <option value="expired">Expired</option>
        </select>
        <select
          value={constituencyFilter}
          onChange={(e) => {
            setConstituencyFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        >
          <option value="">All Constituencies</option>
          {(hierarchy?.constituencyNodes?.length
            ? hierarchy.constituencyNodes.map((node) => ({
                name: node.name,
                label: node.division
                  ? `${node.name} (${node.division})`
                  : node.name,
              }))
            : (hierarchy?.constituencies || [])
                .map(extractLocationLabel)
                .filter(Boolean)
                .map((name) => ({ name, label: name }))
          ).map((ac) => (
            <option key={ac.name} value={ac.name}>
              {ac.label}
            </option>
          ))}
        </select>
        <select
          value={departmentFilter}
          onChange={(e) => {
            setDepartmentFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-xs"
        >
          <option value="">All Departments</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      {metaError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>{metaError}</span>
          <button
            type="button"
            onClick={() => void loadMeta()}
            className="rounded border border-amber-400/40 px-2.5 py-1 text-[11px] font-medium hover:bg-amber-500/20"
          >
            Retry
          </button>
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Users Table */}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[1180px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-muted-foreground">
              <th className="p-3 font-semibold">S.No</th>
              <th className="p-3 font-semibold">User Name</th>
              <th className="p-3 font-semibold">Registered Email</th>
              <th className="p-3 font-semibold">WhatsApp Number</th>
              <th className="p-3 font-semibold">Assigned Role</th>
              <th className="p-3 font-semibold">Account Status</th>
              <th className="p-3 font-semibold">WhatsApp Delivery Status</th>
              <th className="p-3 font-semibold">First-Login Status</th>
              <th className="p-3 font-semibold">Last Login</th>
              <th className="p-3 font-semibold">Password Changed</th>
              <th className="p-3 font-semibold">Created Date</th>
              <th className="p-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={12} className="p-6 text-center text-muted-foreground">
                  Loading users…
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={12} className="p-6 text-center text-muted-foreground">
                  No users match the selected filters.
                </td>
              </tr>
            ) : (
              users.map((u, idx) => (
                <tr key={u.id} className="border-b last:border-0 hover:bg-muted/20">
                  <td className="p-3 tabular-nums text-muted-foreground">
                    {(page - 1) * 15 + idx + 1}
                  </td>
                  <td className="p-3 font-medium text-foreground">
                    <div className="flex items-center gap-1.5">
                      <span>{u.name}</span>
                      {u.isProtectedOwner ? (
                        <span title="Protected Owner">
                          <Lock className="size-3 text-primary" />
                        </span>
                      ) : null}
                    </div>
                    {u.designation ? (
                      <p className="text-[11px] font-normal text-muted-foreground">
                        {u.designation}
                      </p>
                    ) : null}
                  </td>
                  <td className="p-3 text-muted-foreground">{u.email}</td>
                  <td className="p-3 font-mono text-[11px] text-muted-foreground">
                    {u.whatsappNumberMasked ? (
                      <span>{u.whatsappNumberMasked}</span>
                    ) : (
                      <span className="text-muted-foreground/60">Not configured</span>
                    )}
                  </td>
                  <td className="p-3 font-medium text-foreground">
                    <p>{u.roleName}</p>
                    <p className="text-[10px] font-normal text-muted-foreground">
                      {formatLocationSummary(u.locationScope)}
                    </p>
                  </td>
                  <td className="p-3">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClasses(u.status)}`}
                    >
                      {formatStatusLabel(u.status)}
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          title={u.whatsappDeliveryError || undefined}
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${deliveryBadgeClasses(u.whatsappDeliveryStatus)}`}
                        >
                          {formatWhatsAppStatusLabel(u.whatsappDeliveryStatus)}
                        </span>
                        {u.credentialDeliveryStatus === "submitted" &&
                        u.credentialEmailProviderId &&
                        !u.whatsappMessageId ? (
                          <button
                            type="button"
                            onClick={() => void handleCheckDelivery(u)}
                            className="rounded border p-1 text-muted-foreground hover:bg-muted"
                            title="Check Email Delivery Tracking"
                          >
                            <RefreshCw className="size-3" />
                          </button>
                        ) : null}
                      </div>
                      {u.whatsappDeliveryError &&
                      (u.whatsappDeliveryStatus === "failed" ||
                        u.whatsappDeliveryStatus === "awaiting_template_approval") ? (
                        <p
                          title={u.whatsappDeliveryError}
                          className="max-w-[210px] truncate text-[10px] text-amber-300"
                        >
                          {u.whatsappDeliveryError}
                        </p>
                      ) : null}
                      {u.credentialDeliveryStatus &&
                      u.credentialDeliveryStatus !== "pending" &&
                      !u.whatsappMessageId ? (
                        <p className="text-[10px] text-muted-foreground">
                          Legacy email: {formatDeliveryStatusLabel(u.credentialDeliveryStatus)}
                        </p>
                      ) : null}
                    </div>
                  </td>
                  <td className="p-3 text-muted-foreground">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        u.firstLoginStatus === "Onboarding Completed"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {u.firstLoginStatus ||
                        (u.mustChangePassword
                          ? "Awaiting First Login"
                          : "Onboarding Completed")}
                    </span>
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {formatShortDate(u.lastLoginAt)}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {formatShortDate(u.passwordChangedAt)}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {formatShortDate(u.createdAt)}
                  </td>
                  <td className="p-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setDetailUser(u)}
                        className="rounded border p-1.5 hover:bg-muted"
                        title="User Details"
                      >
                        <Eye className="size-3.5" />
                      </button>
                      {canUpdate ? (
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="rounded border p-1.5 hover:bg-muted"
                          title="Edit User"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => onManagePermissions(u.id)}
                        className="rounded border p-1.5 hover:bg-muted"
                        title="Manage Permissions"
                      >
                        <ShieldCheck className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onManageLocations(u.id)}
                        className="rounded border p-1.5 hover:bg-muted"
                        title="Manage Location Access"
                      >
                        <MapPin className="size-3.5" />
                      </button>
                      {canInvite && !u.isProtectedOwner && u.mustChangePassword ? (
                        <button
                          type="button"
                          disabled={resendingUserId === u.id}
                          onClick={() => void handleResendCredentials(u)}
                          className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                          title="Send or resend single-use account activation via WhatsApp"
                        >
                          <Send className="size-3" />
                          {resendingUserId === u.id
                            ? "Sending…"
                            : "Resend via WhatsApp"}
                        </button>
                      ) : null}
                      {canResetPassword && !u.isProtectedOwner && !u.mustChangePassword ? (
                        <button
                          type="button"
                          onClick={() => void handleResetPassword(u)}
                          className="rounded border p-1.5 hover:bg-muted"
                          title="Initiate Password Reset"
                        >
                          <KeyRound className="size-3.5" />
                        </button>
                      ) : null}
                      {canRevokeSessions ? (
                        <button
                          type="button"
                          onClick={() => void handleRevokeSessions(u)}
                          className="rounded border p-1.5 hover:bg-muted"
                          title="Revoke Sessions"
                        >
                          <LogOut className="size-3.5" />
                        </button>
                      ) : null}
                      {canSuspend && !u.isProtectedOwner ? (
                        u.status === "suspended" ? (
                          <button
                            type="button"
                            onClick={() => void handleReactivate(u)}
                            className="rounded border border-emerald-500/40 p-1.5 text-emerald-400 hover:bg-emerald-500/10"
                            title="Reactivate User"
                          >
                            <UserCheck className="size-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSuspend(u)}
                            className="rounded border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
                            title="Suspend User"
                          >
                            <UserMinus className="size-3.5" />
                          </button>
                        )
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void openActivity(u)}
                        className="rounded border p-1.5 hover:bg-muted"
                        title="View User Activity"
                      >
                        <Activity className="size-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages} ({total} accounts)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-8 rounded-lg border px-3 hover:bg-muted disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-8 rounded-lg border px-3 hover:bg-muted disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}

      {/* Create User Wizard */}
      {createOpen && hierarchy ? (
        <CreateUserModal
          token={token}
          roles={roles}
          modules={modules}
          hierarchy={hierarchy}
          departments={departments}
          onClose={() => setCreateOpen(false)}
          onCreated={(res) => {
            setCreateOpen(false);
            const wa = res?.whatsappDelivery;
            const email = res?.emailDelivery;
            if (wa?.sent || email?.emailSent) {
              setNotice(
                wa?.message ||
                  email?.message ||
                  "User created and onboarding message submitted via WhatsApp.",
              );
            } else {
              const msg =
                wa?.message ||
                email?.message ||
                "User account created, but WhatsApp onboarding delivery could not be verified.";
              const reason = wa?.error || email?.error;
              setError(reason && reason !== msg ? `${msg} (${reason})` : msg);
            }
            void loadUsers();
          }}
        />
      ) : null}

      {/* Details Modal */}
      {detailUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border bg-card p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-display text-xl font-semibold">{detailUser.name}</h3>
                <p className="text-xs text-muted-foreground">{detailUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailUser(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Role</dt>
                <dd className="font-medium">{detailUser.roleName}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="font-medium">{formatStatusLabel(detailUser.status)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Designation</dt>
                <dd>{detailUser.designation || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Department</dt>
                <dd>{detailUser.department || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Location Scope</dt>
                <dd>{formatLocationSummary(detailUser.locationScope)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Record Scope</dt>
                <dd>{detailUser.recordScope}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Access Expiry</dt>
                <dd>{detailUser.accessExpiresAt ? formatShortDate(detailUser.accessExpiresAt) : "Never"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Last Login</dt>
                <dd>{formatShortDate(detailUser.lastLoginAt)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">WhatsApp Number</dt>
                <dd>{detailUser.whatsappNumberMasked || "Not configured"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">WhatsApp Delivery Status</dt>
                <dd>
                  {formatWhatsAppStatusLabel(detailUser.whatsappDeliveryStatus)}
                  {detailUser.whatsappDeliveryError ? (
                    <span className="mt-0.5 block text-[11px] text-amber-300">
                      {detailUser.whatsappDeliveryError}
                    </span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Legacy Email Status</dt>
                <dd>
                  {formatDeliveryStatusLabel(detailUser.credentialDeliveryStatus)}
                  {detailUser.credentialDeliveryError ? (
                    <span className="mt-0.5 block text-[11px] text-destructive">
                      {detailUser.credentialDeliveryError}
                    </span>
                  ) : null}
                </dd>
              </div>
            </dl>
            <div className="mt-4 rounded-xl border bg-background/50 p-3 text-xs">
              <p className="font-semibold">
                Effective Permissions ({detailUser.effectivePermissions.length})
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {detailUser.effectivePermissions.map((p) => (
                  <span key={p} className="rounded bg-muted px-2 py-0.5 text-[11px]">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Edit Modal */}
      {editUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={(e) => void saveEdit(e)}
            className="w-full max-w-lg space-y-4 rounded-2xl border bg-card p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">
                Edit User: {editUser.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditUser(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Full Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  WhatsApp Mobile Number
                </label>
                <input
                  type="tel"
                  value={editWhatsapp}
                  onChange={(e) => setEditWhatsapp(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                  placeholder="+91 9876543210"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-[11px] text-foreground">
                  <input
                    type="checkbox"
                    checked={editWhatsappConsent}
                    onChange={(e) => setEditWhatsappConsent(e.target.checked)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    Confirm this staff member owns this WhatsApp number and consents to receive onboarding messages.
                  </span>
                </label>
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Alternate Mobile</label>
                <input
                  type="text"
                  value={editMobile}
                  onChange={(e) => setEditMobile(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Designation</label>
                <input
                  type="text"
                  value={editDesignation}
                  onChange={(e) => setEditDesignation(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Department</label>
                <input
                  type="text"
                  value={editDepartment}
                  onChange={(e) => setEditDepartment(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Employee ID</label>
                <input
                  type="text"
                  value={editEmployeeId}
                  onChange={(e) => setEditEmployeeId(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Assigned Role</label>
                <select
                  value={editRole}
                  disabled={editUser.isProtectedOwner}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs disabled:opacity-50"
                >
                  {roles
                    .filter((r) => r.id !== "superadmin" && (r.isActive || r.id === editRole))
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-muted-foreground">
                  Access Expiry Date (Optional)
                </label>
                <input
                  type="date"
                  value={editExpiry}
                  onChange={(e) => setEditExpiry(e.target.value)}
                  className="h-9 w-full rounded-lg border bg-background px-3 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditUser(null)}
                className="h-9 rounded-lg border px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground"
              >
                {savingEdit ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* User Activity Modal */}
      {activityUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border bg-card p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-display text-lg font-semibold">
                  Activity History: {activityUser.name}
                </h3>
                <p className="text-xs text-muted-foreground">{activityUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setActivityUser(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {activityLoading ? (
                <p className="text-xs text-muted-foreground">Loading activity…</p>
              ) : activityItems.length ? (
                activityItems.map((ev) => (
                  <div
                    key={ev.eventId}
                    className="rounded-lg border bg-background/60 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">{ev.action}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {ev.timestampIst || ev.timestamp}
                      </span>
                    </div>
                    <p className="mt-0.5 text-muted-foreground">
                      Actor: {ev.actorEmail} · Outcome: {ev.outcome}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">
                  No activity recorded for this account yet.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
