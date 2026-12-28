import { api } from "@/lib/api";
import type {
  CreateIamUserInput,
  DepartmentScope,
  EmailDeliverySummary,
  IamAuditEvent,
  IamLocationHierarchy,
  IamModuleDef,
  IamOverviewData,
  IamPermissionDef,
  IamRoleItem,
  IamSessionItem,
  IamUserProfile,
  LocationScope,
  RecordOwnershipScope,
  WhatsAppDeliverySummary,
} from "./iamTypes";
import { normalizeLocationHierarchy } from "./locationHierarchy";

export const iamApi = {
  getOverview: (token: string) =>
    api<IamOverviewData>("/api/workspace/iam/overview", { token }),

  getRegistry: (token: string) =>
    api<{
      modules: IamModuleDef[];
      permissions: IamPermissionDef[];
      iamPermissions: string[];
    }>("/api/workspace/iam/permissions", { token }),

  getLocations: async (token: string): Promise<IamLocationHierarchy> => {
    const raw = await api<unknown>("/api/workspace/iam/locations", { token });
    return normalizeLocationHierarchy(raw);
  },

  getDepartments: (token: string) =>
    api<{ departments: string[] }>("/api/workspace/iam/departments", { token }),

  listUsers: (
    token: string,
    params: {
      q?: string;
      role?: string;
      status?: string;
      constituency?: string;
      department?: string;
      page?: number;
      limit?: number;
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.role) query.set("role", params.role);
    if (params.status) query.set("status", params.status);
    if (params.constituency) query.set("constituency", params.constituency);
    if (params.department) query.set("department", params.department);
    query.set("page", String(params.page || 1));
    query.set("limit", String(params.limit || 20));
    return api<{
      items: IamUserProfile[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>(`/api/workspace/iam/users?${query.toString()}`, { token });
  },

  getUser: (token: string, userId: string) =>
    api<IamUserProfile>(`/api/workspace/iam/users/${encodeURIComponent(userId)}`, {
      token,
    }),

  createUser: (token: string, body: CreateIamUserInput) =>
    api<{
      user: IamUserProfile;
      whatsappDelivery?: WhatsAppDeliverySummary;
      emailDelivery?: EmailDeliverySummary;
    }>("/api/workspace/iam/users", {
      method: "POST",
      token,
      body,
    }),

  updateUser: (
    token: string,
    userId: string,
    body: {
      name?: string;
      mobile?: string;
      whatsappNumber?: string;
      whatsappOwnershipConfirmed?: boolean;
      designation?: string;
      department?: string;
      employeeId?: string;
      role?: string;
      status?: "active" | "inactive" | "suspended";
      accessExpiresAt?: string | null;
      recordScope?: RecordOwnershipScope;
    },
  ) =>
    api<IamUserProfile>(`/api/workspace/iam/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      token,
      body,
    }),

  suspendUser: (token: string, userId: string) =>
    api<IamUserProfile>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/suspend`,
      { method: "POST", token },
    ),

  reactivateUser: (token: string, userId: string) =>
    api<IamUserProfile>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/reactivate`,
      { method: "POST", token },
    ),

  updatePermissions: (
    token: string,
    userId: string,
    body: {
      role?: string;
      permissionGrants: string[];
      permissionDenials: string[];
    },
  ) =>
    api<IamUserProfile>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/permissions`,
      { method: "PUT", token, body },
    ),

  updateLocations: (
    token: string,
    userId: string,
    locationScope: LocationScope,
  ) =>
    api<IamUserProfile>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/locations`,
      { method: "PUT", token, body: { locationScope } },
    ),

  updateDepartments: (
    token: string,
    userId: string,
    departmentScope: DepartmentScope,
    recordScope?: RecordOwnershipScope,
  ) =>
    api<IamUserProfile>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/departments`,
      { method: "PUT", token, body: { departmentScope, recordScope } },
    ),

  resendCredentials: (token: string, userId: string) =>
    api<{
      user: IamUserProfile;
      whatsappDelivery?: WhatsAppDeliverySummary;
      emailDelivery?: EmailDeliverySummary;
    }>(`/api/workspace/iam/users/${encodeURIComponent(userId)}/resend-credentials`, {
      method: "POST",
      token,
    }),

  resendViaWhatsApp: (token: string, userId: string) =>
    api<{
      user: IamUserProfile;
      whatsappDelivery?: WhatsAppDeliverySummary;
      emailDelivery?: EmailDeliverySummary;
    }>(`/api/workspace/iam/users/${encodeURIComponent(userId)}/resend-whatsapp`, {
      method: "POST",
      token,
    }),

  verifyActivation: (token: string) =>
    api<{
      valid: true;
      fullName: string;
      email: string;
      roleName: string;
      expiresAt: string;
    }>("/api/workspace/iam/activation/verify", {
      method: "POST",
      body: { token },
    }),

  completeActivation: (body: {
    token: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    api<{
      activated: true;
      message: string;
      token: string;
      user: IamUserProfile;
    }>("/api/workspace/iam/activation/complete", {
      method: "POST",
      body,
    }),

  checkDelivery: (token: string, userId: string) =>
    api<{
      user: IamUserProfile;
      checked: boolean;
      lastEvent?: string | null;
      reason?: string;
    }>(`/api/workspace/iam/users/${encodeURIComponent(userId)}/check-delivery`, {
      method: "POST",
      token,
    }),

  resetPassword: (token: string, userId: string) =>
    api<{
      mustChangePassword: boolean;
      emailDelivery: EmailDeliverySummary;
    }>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/reset-password`,
      { method: "POST", token },
    ),

  revokeUserSessions: (token: string, userId: string) =>
    api<{ revokedCount: number }>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/revoke-sessions`,
      { method: "POST", token },
    ),

  getUserActivity: (token: string, userId: string, page = 1) =>
    api<{
      items: IamAuditEvent[];
      total: number;
      page: number;
      totalPages: number;
    }>(
      `/api/workspace/iam/users/${encodeURIComponent(userId)}/activity?page=${page}&limit=20`,
      { token },
    ),

  listRoles: (token: string) =>
    api<{ system: IamRoleItem[]; custom: IamRoleItem[] }>(
      "/api/workspace/iam/roles",
      { token },
    ),

  createRole: (
    token: string,
    body: {
      name: string;
      description?: string;
      permissions: string[];
      delegationAllowed?: boolean;
    },
  ) =>
    api<IamRoleItem>("/api/workspace/iam/roles", {
      method: "POST",
      token,
      body,
    }),

  updateRole: (
    token: string,
    roleId: string,
    body: {
      name?: string;
      description?: string;
      permissions?: string[];
      isActive?: boolean;
      delegationAllowed?: boolean;
      confirmAffectedUsers?: boolean;
    },
  ) =>
    api<IamRoleItem>(
      `/api/workspace/iam/roles/${encodeURIComponent(roleId)}`,
      { method: "PATCH", token, body },
    ),

  duplicateRole: (token: string, roleId: string) =>
    api<IamRoleItem>(
      `/api/workspace/iam/roles/${encodeURIComponent(roleId)}/duplicate`,
      { method: "POST", token },
    ),

  deactivateRole: (token: string, roleId: string) =>
    api<{ deactivated: true }>(
      `/api/workspace/iam/roles/${encodeURIComponent(roleId)}/deactivate`,
      { method: "POST", token },
    ),

  listAuditLogs: (
    token: string,
    params: {
      userId?: string;
      action?: string;
      outcome?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.userId) query.set("userId", params.userId);
    if (params.action) query.set("action", params.action);
    if (params.outcome) query.set("outcome", params.outcome);
    if (params.startDate) query.set("startDate", params.startDate);
    if (params.endDate) query.set("endDate", params.endDate);
    query.set("page", String(params.page || 1));
    query.set("limit", String(params.limit || 25));
    return api<{
      items: IamAuditEvent[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>(`/api/workspace/iam/audit-logs?${query.toString()}`, { token });
  },

  listSessions: (token: string) =>
    api<IamSessionItem[]>("/api/workspace/iam/sessions", { token }),

  revokeSession: (token: string, sessionId: string) =>
    api<{ revoked: true }>(
      `/api/workspace/iam/sessions/${encodeURIComponent(sessionId)}/revoke`,
      { method: "POST", token },
    ),

  changePassword: (
    token: string,
    body: {
      currentPassword: string;
      newPassword: string;
      confirmPassword: string;
    },
  ) =>
    api<{
      changed: true;
      message: string;
      token: string;
      user: IamUserProfile;
    }>("/api/workspace/change-password", {
      method: "POST",
      token,
      body,
    }),

  acceptInvitation: (token: string, password: string) =>
    api<{ token: string; user: IamUserProfile }>(
      "/api/workspace/invitations/accept",
      { method: "POST", body: { token, password } },
    ),
};
