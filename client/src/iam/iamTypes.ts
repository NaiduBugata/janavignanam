export type AccountStatus =
  | "active"
  | "inactive"
  | "suspended"
  | "pending"
  | "pending_invitation";

export type CredentialDeliveryStatus =
  | "pending"
  | "submitted"
  | "delivered"
  | "failed"
  | "bounced"
  | "expired";

export type WhatsAppDeliveryStatus =
  | "not_configured"
  | "pending"
  | "awaiting_template_approval"
  | "submitted"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "expired";

export type FirstLoginStatus =
  | "Awaiting First Login"
  | "Password Change Required"
  | "Onboarding Completed";

export type LocationScopeMode =
  | "workspace"
  | "constituencies"
  | "mandals"
  | "villages"
  | "records";

export interface LocationScope {
  mode: LocationScopeMode;
  constituencies: string[];
  mandals: string[];
  villages: string[];
  recordIds?: string[];
}

export interface DepartmentScope {
  mode: "all" | "selected";
  departments: string[];
}

export type RecordOwnershipScope = "all" | "own" | "assigned";

export interface IamUserProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  roleName: string;
  workspaceId: string;
  status: AccountStatus;
  accessExpiresAt: string | null;
  mustChangePassword: boolean;
  temporaryPasswordExpiresAt?: string | null;
  passwordChangedAt?: string | null;
  onboardingCompleted?: boolean;
  firstLoginStatus?: FirstLoginStatus;
  credentialDeliveryStatus?: CredentialDeliveryStatus;
  credentialEmailSentAt?: string | null;
  credentialEmailProviderId?: string | null;
  credentialDeliveryError?: string | null;
  whatsappNumber?: string;
  whatsappNumberMasked?: string;
  whatsappOwnershipConfirmed?: boolean;
  whatsappDeliveryStatus?: WhatsAppDeliveryStatus;
  whatsappMessageId?: string | null;
  whatsappDeliverySentAt?: string | null;
  whatsappDeliveryUpdatedAt?: string | null;
  whatsappDeliveryError?: string | null;
  activationTokenExpiresAt?: string | null;
  permissionVersion?: number;
  rolePermissions: string[];
  permissionGrants: string[];
  permissionDenials: string[];
  effectivePermissions: string[];
  locationScope: LocationScope;
  departmentScope: DepartmentScope;
  recordScope: RecordOwnershipScope;
  isProtectedOwner: boolean;
  isSuperAdmin: boolean;
  designation?: string;
  department?: string;
  mobile?: string;
  employeeId?: string;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface IamRoleItem {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  isProtected: boolean;
  isActive: boolean;
  delegationAllowed?: boolean;
  userCount: number;
}

export interface IamModuleDef {
  id: string;
  label: string;
  description: string;
  actions: Record<string, string>;
}

export interface IamPermissionDef {
  id: string;
  module: string;
  action: string;
  label: string;
  description: string;
  sensitive: boolean;
}

export interface IamAuditEvent {
  eventId: string;
  actorUserId: string;
  actorEmail: string;
  targetId: string;
  targetType: string;
  workspaceId: string;
  action: string;
  timestamp: string;
  timestampIst: string;
  outcome: string;
  previousValues?: Record<string, unknown> | null;
  updatedValues?: Record<string, unknown> | null;
  correlationId?: string;
}

export interface IamOverviewData {
  workspaceId: string;
  users: {
    total: number;
    active: number;
    inactive: number;
    suspended: number;
    pendingInvitations: number;
    expired: number;
  };
  roles: {
    total: number;
    system: number;
    custom: number;
  };
  recentActivity: IamAuditEvent[];
  recentPermissionChanges: IamAuditEvent[];
}

export interface RawMandalNode {
  name: string;
  constituency?: string;
  division?: string;
  villages?: Array<string | { name?: string }>;
}

export interface RawConstituencyNode {
  name: string;
  division?: string;
  mandals?: Array<string | RawMandalNode>;
}

export interface IamMandalItem {
  name: string;
  constituency: string;
  division: string;
  villages: string[];
}

export interface IamConstituencyItem {
  name: string;
  division: string;
  mandals: IamMandalItem[];
}

export interface IamLocationHierarchy {
  workspaceId: string;
  constituencyNodes: IamConstituencyItem[];
  constituencies: string[];
  mandalsByConstituency: Record<string, string[]>;
  villagesByMandal: Record<string, string[]>;
}

export interface IamSessionItem {
  sessionId: string;
  userId: string;
  userEmail: string;
  userName: string;
  createdAt: string;
  createdAtIst: string;
  lastActivityAt: string;
  lastActivityAtIst: string;
  expiresAt: string;
  userAgent: string;
  status: "active" | "revoked" | "expired";
}

export interface EmailDeliverySummary {
  status: CredentialDeliveryStatus;
  emailSent: boolean;
  providerId?: string | null;
  error?: string | null;
  message: string;
}

export interface WhatsAppDeliverySummary {
  status: WhatsAppDeliveryStatus;
  sent: boolean;
  messageId?: string | null;
  templateStatus?: string | null;
  error?: string | null;
  message: string;
}

export interface CreateIamUserInput {
  name: string;
  email: string;
  mobile?: string;
  whatsappNumber: string;
  whatsappOwnershipConfirmed: boolean;
  deliveryChannel?: "whatsapp" | "email";
  designation?: string;
  department?: string;
  employeeId?: string;
  role: string;
  status?: "active" | "inactive" | "pending";
  idempotencyKey?: string;
  accessExpiresAt?: string | null;
  permissionGrants?: string[];
  permissionDenials?: string[];
  locationScope?: LocationScope;
  departmentScope?: DepartmentScope;
  recordScope?: RecordOwnershipScope;
}
