import {
  DEFAULT_DEPARTMENT_SCOPE,
  DEFAULT_LOCATION_SCOPE,
  PROTECTED_SYSTEM_ROLES,
  RETIRED_ROLE_IDS,
  SYSTEM_ROLE_MAP,
  VALID_PERMISSION_IDS,
  type AccountStatus,
  type DepartmentScope,
  type LocationScope,
  type RecordOwnershipScope,
} from './iam.constants';
import {
  getDefaultLocationHierarchy,
  recordMatchesLocationScope,
  type WorkspaceLocationHierarchy,
} from './iam-locations';

export interface RoleRecord {
  id: string;
  name: string;
  description: string;
  workspaceId: string;
  permissions: string[];
  isSystem: boolean;
  isProtected: boolean;
  isActive: boolean;
  delegationAllowed?: boolean;
}

export interface AuthenticatedPrincipal {
  id: string;
  email: string;
  name: string;
  role: string;
  roleName: string;
  workspaceId: string;
  status: AccountStatus;
  accessExpiresAt: string | null;
  mustChangePassword: boolean;
  temporaryPasswordExpiresAt: string | null;
  passwordChangedAt: string | null;
  onboardingCompleted: boolean;
  firstLoginStatus:
    | 'Awaiting First Login'
    | 'Password Change Required'
    | 'Onboarding Completed';
  credentialDeliveryStatus:
    'pending' | 'submitted' | 'delivered' | 'failed' | 'bounced' | 'expired';
  credentialEmailSentAt: string | null;
  credentialEmailProviderId: string | null;
  credentialDeliveryError: string | null;
  whatsappNumber?: string;
  whatsappNumberMasked?: string;
  whatsappOwnershipConfirmed?: boolean;
  whatsappDeliveryStatus?:
    | 'not_configured'
    | 'pending'
    | 'awaiting_template_approval'
    | 'submitted'
    | 'sent'
    | 'delivered'
    | 'read'
    | 'failed'
    | 'expired';
  whatsappMessageId?: string | null;
  whatsappDeliverySentAt?: string | null;
  whatsappDeliveryUpdatedAt?: string | null;
  whatsappDeliveryError?: string | null;
  activationTokenExpiresAt?: string | null;
  permissionVersion: number;
  sessionId: string | null;
  rolePermissions: string[];
  permissionGrants: string[];
  permissionDenials: string[];
  effectivePermissions: string[];
  locationScope: LocationScope;
  departmentScope: DepartmentScope;
  recordScope: RecordOwnershipScope;
  isProtectedOwner: boolean;
  isSuperAdmin: boolean;
  isRetiredRole?: boolean;
  designation?: string;
  department?: string;
  mobile?: string;
  employeeId?: string;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface RecordAccessTarget {
  id?: string;
  _id?: unknown;
  workspaceId?: unknown;
  section?: unknown;
  createdBy?: unknown;
  createdByUserId?: unknown;
  assignedOfficer?: unknown;
  assignedToUserId?: unknown;
  followUpDepartment?: unknown;
  department?: unknown;
  assemblyConstituency?: unknown;
  constituency?: unknown;
  mandal?: unknown;
  village?: unknown;
  place?: unknown;
  isConfidential?: unknown;
  confidential?: unknown;
}

export function normalizeRoleId(rawRole: unknown): string {
  const normalized = String(rawRole ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'admin') return 'superadmin';
  return normalized;
}

export function isValidPermissionList(list: unknown): list is string[] {
  return (
    Array.isArray(list) &&
    list.every(
      (item) => typeof item === 'string' && VALID_PERMISSION_IDS.has(item),
    )
  );
}

export function resolveAccountStatus(
  rawUser: Record<string, unknown>,
): AccountStatus {
  const status = String(rawUser.status || '')
    .trim()
    .toLowerCase();
  if (
    status === 'active' ||
    status === 'inactive' ||
    status === 'suspended' ||
    status === 'pending' ||
    status === 'pending_invitation'
  ) {
    return status;
  }
  return 'active';
}

export function isAccountExpired(
  accessExpiresAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!accessExpiresAt) return false;
  const ts = Date.parse(accessExpiresAt);
  if (Number.isNaN(ts)) return true;
  return ts <= now.getTime();
}

export function normalizeLocationScope(raw: unknown): LocationScope {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LOCATION_SCOPE };
  }
  const obj = raw as Record<string, unknown>;
  const mode = String(obj.mode || 'workspace').trim();
  const validMode =
    mode === 'workspace' ||
    mode === 'constituencies' ||
    mode === 'mandals' ||
    mode === 'villages' ||
    mode === 'records'
      ? mode
      : 'workspace';
  const asList = (v: unknown) =>
    Array.isArray(v)
      ? [...new Set(v.map((x) => String(x || '').trim()).filter(Boolean))]
      : [];
  return {
    mode: validMode,
    constituencies: asList(obj.constituencies),
    mandals: asList(obj.mandals),
    villages: asList(obj.villages),
    recordIds: asList(obj.recordIds),
  };
}

export function normalizeDepartmentScope(raw: unknown): DepartmentScope {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_DEPARTMENT_SCOPE };
  }
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode === 'selected' ? 'selected' : 'all';
  const departments = Array.isArray(obj.departments)
    ? [
        ...new Set(
          obj.departments.map((x) => String(x || '').trim()).filter(Boolean),
        ),
      ]
    : [];
  return { mode, departments };
}

export function normalizeRecordScope(raw: unknown): RecordOwnershipScope {
  return raw === 'own' || raw === 'assigned' ? raw : 'all';
}

/**
 * Resolves a stored `jv_users` document into an `AuthenticatedPrincipal`.
 * Preserves backward compatibility for legacy pre-IAM workspace owner accounts
 * (`role` and `workspaceId` unset -> `mp` in `'default'`) and existing `pa` accounts.
 */
export function buildAuthenticatedPrincipal(
  rawUser: Record<string, unknown>,
  customRole: RoleRecord | null,
  sessionId: string | null = null,
): AuthenticatedPrincipal {
  const rawRole = normalizeRoleId(rawUser.role);
  const rawWs =
    typeof rawUser.workspaceId === 'string' && rawUser.workspaceId.trim()
      ? rawUser.workspaceId.trim()
      : '';
  const isLegacyOwner = !rawRole && !rawWs && !rawUser.iamManaged;
  const effectiveRoleId = isLegacyOwner ? 'mp' : rawRole || 'retired_legacy';
  const workspaceId = rawWs || 'default';

  const systemPreset = SYSTEM_ROLE_MAP.get(effectiveRoleId);
  const isRetiredRole =
    !isLegacyOwner &&
    (RETIRED_ROLE_IDS.has(effectiveRoleId) ||
      (!systemPreset && (!customRole || !customRole.isActive)));
  const isSuperAdmin = !isRetiredRole && effectiveRoleId === 'superadmin';
  const isProtectedOwner =
    !isRetiredRole &&
    (isSuperAdmin || (effectiveRoleId === 'mp' && rawUser.iamManaged !== true));

  let rolePermissions: string[] = [];
  let roleName = effectiveRoleId;
  if (isRetiredRole) {
    rolePermissions = [];
    roleName = 'Retired Legacy Role';
  } else if (customRole && customRole.isActive) {
    rolePermissions = customRole.permissions.filter((p) =>
      VALID_PERMISSION_IDS.has(p),
    );
    roleName = customRole.name;
  } else if (systemPreset) {
    rolePermissions = [...systemPreset.permissions];
    roleName = systemPreset.name;
  }

  const grants = isRetiredRole
    ? []
    : Array.isArray(rawUser.permissionGrants)
      ? rawUser.permissionGrants
          .map((p) => String(p))
          .filter((p) => VALID_PERMISSION_IDS.has(p))
      : [];
  const denials = Array.isArray(rawUser.permissionDenials)
    ? rawUser.permissionDenials
        .map((p) => String(p))
        .filter((p) => VALID_PERMISSION_IDS.has(p))
    : [];

  const denialSet = new Set(denials);
  const effectiveSet = new Set<string>();
  if (!isRetiredRole) {
    for (const p of rolePermissions) {
      if (!denialSet.has(p)) effectiveSet.add(p);
    }
    for (const p of grants) {
      if (!denialSet.has(p)) effectiveSet.add(p);
    }
  }

  // Protected workspace owner retains full workspace permissions unless explicitly suspended
  const status = resolveAccountStatus(rawUser);
  const accessExpiresAt =
    typeof rawUser.accessExpiresAt === 'string' &&
    rawUser.accessExpiresAt.trim()
      ? rawUser.accessExpiresAt.trim()
      : null;

  const mustChangePassword = Boolean(rawUser.mustChangePassword);
  const temporaryPasswordExpiresAt =
    typeof rawUser.temporaryPasswordExpiresAt === 'string' &&
    rawUser.temporaryPasswordExpiresAt.trim()
      ? rawUser.temporaryPasswordExpiresAt.trim()
      : null;
  const passwordChangedAt =
    typeof rawUser.passwordChangedAt === 'string' &&
    rawUser.passwordChangedAt.trim()
      ? rawUser.passwordChangedAt.trim()
      : null;
  const lastLoginAt =
    typeof rawUser.lastLoginAt === 'string' ? rawUser.lastLoginAt : null;
  const onboardingCompleted =
    typeof rawUser.onboardingCompleted === 'boolean'
      ? rawUser.onboardingCompleted
      : !mustChangePassword;
  const firstLoginStatus: AuthenticatedPrincipal['firstLoginStatus'] =
    !mustChangePassword || onboardingCompleted
      ? 'Onboarding Completed'
      : lastLoginAt
        ? 'Password Change Required'
        : 'Awaiting First Login';

  const rawDelivery = String(rawUser.credentialDeliveryStatus || '')
    .trim()
    .toLowerCase();
  let credentialDeliveryStatus: AuthenticatedPrincipal['credentialDeliveryStatus'] =
    rawDelivery === 'submitted' ||
    rawDelivery === 'delivered' ||
    rawDelivery === 'failed' ||
    rawDelivery === 'bounced' ||
    rawDelivery === 'expired' ||
    rawDelivery === 'pending'
      ? rawDelivery
      : onboardingCompleted
        ? 'delivered'
        : 'pending';
  if (
    mustChangePassword &&
    temporaryPasswordExpiresAt &&
    isAccountExpired(temporaryPasswordExpiresAt) &&
    credentialDeliveryStatus !== 'failed' &&
    credentialDeliveryStatus !== 'bounced'
  ) {
    credentialDeliveryStatus = 'expired';
  }

  const rawWaNumber =
    typeof rawUser.whatsappNumber === 'string' && rawUser.whatsappNumber.trim()
      ? rawUser.whatsappNumber.trim()
      : typeof rawUser.mobile === 'string' && rawUser.mobile.trim()
        ? rawUser.mobile.trim()
        : '';
  const rawWaDigits = rawWaNumber.replace(/\D/g, '');
  const whatsappNumberMasked = rawWaDigits
    ? rawWaDigits.startsWith('91') && rawWaDigits.length === 12
      ? `+91 ••••••${rawWaDigits.slice(-4)}`
      : rawWaDigits.length > 4
        ? `+${rawWaDigits.slice(0, 2)}${'•'.repeat(Math.max(4, rawWaDigits.length - 6))}${rawWaDigits.slice(-4)}`
        : '••••'
    : '';
  const activationTokenExpiresAt =
    typeof rawUser.activationTokenExpiresAt === 'string' &&
    rawUser.activationTokenExpiresAt.trim()
      ? rawUser.activationTokenExpiresAt.trim()
      : temporaryPasswordExpiresAt;
  const rawWaStatus = String(rawUser.whatsappDeliveryStatus || '')
    .trim()
    .toLowerCase();
  let whatsappDeliveryStatus: NonNullable<
    AuthenticatedPrincipal['whatsappDeliveryStatus']
  > =
    rawWaStatus === 'not_configured' ||
    rawWaStatus === 'pending' ||
    rawWaStatus === 'awaiting_template_approval' ||
    rawWaStatus === 'submitted' ||
    rawWaStatus === 'sent' ||
    rawWaStatus === 'delivered' ||
    rawWaStatus === 'read' ||
    rawWaStatus === 'failed' ||
    rawWaStatus === 'expired'
      ? rawWaStatus
      : rawWaDigits
        ? onboardingCompleted
          ? 'delivered'
          : 'pending'
        : 'not_configured';
  if (
    mustChangePassword &&
    activationTokenExpiresAt &&
    isAccountExpired(activationTokenExpiresAt) &&
    whatsappDeliveryStatus !== 'not_configured' &&
    whatsappDeliveryStatus !== 'failed' &&
    whatsappDeliveryStatus !== 'awaiting_template_approval'
  ) {
    whatsappDeliveryStatus = 'expired';
  }

  return {
    id: String(rawUser._id ?? rawUser.id ?? ''),
    email: String(rawUser.email || '')
      .trim()
      .toLowerCase(),
    name: String(rawUser.name || ''),
    role: effectiveRoleId,
    roleName,
    workspaceId,
    status,
    accessExpiresAt,
    mustChangePassword,
    temporaryPasswordExpiresAt,
    passwordChangedAt,
    onboardingCompleted,
    firstLoginStatus,
    credentialDeliveryStatus,
    credentialEmailSentAt:
      typeof rawUser.credentialEmailSentAt === 'string'
        ? rawUser.credentialEmailSentAt
        : null,
    credentialEmailProviderId:
      typeof rawUser.credentialEmailProviderId === 'string'
        ? rawUser.credentialEmailProviderId
        : null,
    credentialDeliveryError:
      typeof rawUser.credentialDeliveryError === 'string'
        ? rawUser.credentialDeliveryError
        : null,
    whatsappNumber: rawWaNumber,
    whatsappNumberMasked,
    whatsappOwnershipConfirmed: Boolean(rawUser.whatsappOwnershipConfirmed),
    whatsappDeliveryStatus,
    whatsappMessageId:
      typeof rawUser.whatsappMessageId === 'string'
        ? rawUser.whatsappMessageId
        : null,
    whatsappDeliverySentAt:
      typeof rawUser.whatsappDeliverySentAt === 'string'
        ? rawUser.whatsappDeliverySentAt
        : null,
    whatsappDeliveryUpdatedAt:
      typeof rawUser.whatsappDeliveryUpdatedAt === 'string'
        ? rawUser.whatsappDeliveryUpdatedAt
        : null,
    whatsappDeliveryError:
      typeof rawUser.whatsappDeliveryError === 'string'
        ? rawUser.whatsappDeliveryError
        : null,
    activationTokenExpiresAt,
    permissionVersion: Number(rawUser.permissionVersion) || 1,
    sessionId,
    rolePermissions,
    permissionGrants: grants,
    permissionDenials: denials,
    effectivePermissions: [...effectiveSet],
    locationScope: normalizeLocationScope(rawUser.locationScope),
    departmentScope: normalizeDepartmentScope(rawUser.departmentScope),
    recordScope: normalizeRecordScope(rawUser.recordScope),
    isProtectedOwner,
    isSuperAdmin,
    isRetiredRole,
    designation:
      typeof rawUser.designation === 'string' ? rawUser.designation : undefined,
    department:
      typeof rawUser.department === 'string' ? rawUser.department : undefined,
    mobile: typeof rawUser.mobile === 'string' ? rawUser.mobile : undefined,
    employeeId:
      typeof rawUser.employeeId === 'string' ? rawUser.employeeId : undefined,
    lastLoginAt,
    createdAt:
      typeof rawUser.createdAt === 'string' ? rawUser.createdAt : undefined,
  };
}

export function isPrincipalActive(
  principal: AuthenticatedPrincipal | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!principal) return false;
  if (principal.isRetiredRole) return false;
  if (principal.status !== 'active') return false;
  if (isAccountExpired(principal.accessExpiresAt, now)) return false;
  return true;
}

export function hasPermission(
  principal: AuthenticatedPrincipal | null | undefined,
  permissionId: string,
  now: Date = new Date(),
): boolean {
  if (!isPrincipalActive(principal, now) || !principal) return false;
  if (!VALID_PERMISSION_IDS.has(permissionId)) return false;
  if (principal.permissionDenials.includes(permissionId)) return false;
  return principal.effectivePermissions.includes(permissionId);
}

export function hasAnyPermission(
  principal: AuthenticatedPrincipal | null | undefined,
  permissionIds: readonly string[],
  now: Date = new Date(),
): boolean {
  return permissionIds.some((id) => hasPermission(principal, id, now));
}

export function recordMatchesDepartmentScope(
  scope: DepartmentScope,
  record: RecordAccessTarget,
): boolean {
  if (scope.mode !== 'selected') return true;
  if (!scope.departments.length) return false;
  const dept = String(record.followUpDepartment || record.department || '')
    .trim()
    .toLowerCase();
  if (!dept) return false;
  return scope.departments.some((d) => d.trim().toLowerCase() === dept);
}

export function recordMatchesOwnershipScope(
  principal: AuthenticatedPrincipal,
  record: RecordAccessTarget,
): boolean {
  if (principal.recordScope === 'all') return true;
  const email = principal.email.toLowerCase();
  const createdBy = String(record.createdBy || '')
    .trim()
    .toLowerCase();
  const createdById = String(record.createdByUserId || '').trim();
  const isOwner =
    (Boolean(email) && createdBy === email) ||
    (Boolean(principal.id) && createdById === principal.id);
  if (principal.recordScope === 'own') return isOwner;
  if (principal.recordScope === 'assigned') {
    if (isOwner) return true;
    const assignedId = String(record.assignedToUserId || '').trim();
    const assignedName = String(record.assignedOfficer || '')
      .trim()
      .toLowerCase();
    return (
      (Boolean(principal.id) && assignedId === principal.id) ||
      (Boolean(principal.name) &&
        assignedName === principal.name.trim().toLowerCase())
    );
  }
  return false;
}

export function authorizeRecordAccess(
  principal: AuthenticatedPrincipal,
  record: RecordAccessTarget,
  options: {
    permission: string;
    alternativePermissions?: string[];
    ownPermission?: string;
    confidentialPermission?: string;
    hierarchy?: WorkspaceLocationHierarchy;
    now?: Date;
  },
): { allowed: boolean; reason?: string } {
  const now = options.now ?? new Date();
  if (!isPrincipalActive(principal, now)) {
    return { allowed: false, reason: 'account_inactive_or_expired' };
  }

  const recordWs =
    typeof record.workspaceId === 'string' && record.workspaceId.trim()
      ? record.workspaceId.trim()
      : 'default';
  if (recordWs !== principal.workspaceId) {
    return { allowed: false, reason: 'workspace_mismatch' };
  }

  const isConfidential =
    record.isConfidential === true || record.confidential === true;
  if (isConfidential) {
    const confPerm = options.confidentialPermission;
    if (!confPerm || !hasPermission(principal, confPerm, now)) {
      return { allowed: false, reason: 'confidential_access_denied' };
    }
  }

  const hasBase =
    hasPermission(principal, options.permission, now) ||
    Boolean(
      options.alternativePermissions?.some((p) =>
        hasPermission(principal, p, now),
      ),
    );
  const email = principal.email.toLowerCase();
  const createdBy = String(record.createdBy || '')
    .trim()
    .toLowerCase();
  const createdById = String(record.createdByUserId || '').trim();
  const isCreator =
    (Boolean(email) && createdBy === email) ||
    (Boolean(principal.id) && createdById === principal.id);

  if (!hasBase) {
    if (
      options.ownPermission &&
      hasPermission(principal, options.ownPermission, now) &&
      isCreator
    ) {
      // Allowed only if ownership + location + department scopes also match
    } else {
      return { allowed: false, reason: 'missing_permission' };
    }
  }

  if (!recordMatchesOwnershipScope(principal, record)) {
    return { allowed: false, reason: 'ownership_scope_denied' };
  }

  if (!recordMatchesDepartmentScope(principal.departmentScope, record)) {
    return { allowed: false, reason: 'department_scope_denied' };
  }

  const hierarchy = options.hierarchy || getDefaultLocationHierarchy();
  if (!recordMatchesLocationScope(principal.locationScope, record, hierarchy)) {
    return { allowed: false, reason: 'location_scope_denied' };
  }

  return { allowed: true };
}

export function validateDelegationAuthority(params: {
  actor: AuthenticatedPrincipal;
  targetUserId?: string;
  targetRoleId?: string;
  targetPermissions?: string[];
  targetIsProtectedOwner?: boolean;
}): { allowed: boolean; reason?: string } {
  const { actor } = params;
  if (!isPrincipalActive(actor)) {
    return { allowed: false, reason: 'Actor account is inactive.' };
  }

  if (
    (params.targetRoleId === 'superadmin' || params.targetRoleId === 'admin') &&
    !actor.isSuperAdmin
  ) {
    return {
      allowed: false,
      reason: 'Platform Admin role cannot be assigned by non-Admin users.',
    };
  }

  if (params.targetRoleId && RETIRED_ROLE_IDS.has(params.targetRoleId)) {
    return {
      allowed: false,
      reason: 'Legacy staff roles have been retired. Only Admin and MP roles are supported.',
    };
  }

  if (params.targetUserId && params.targetUserId === actor.id) {
    return {
      allowed: false,
      reason:
        'You cannot modify your own role, permissions, or account status.',
    };
  }

  if (
    params.targetIsProtectedOwner &&
    !actor.isProtectedOwner &&
    !actor.isSuperAdmin
  ) {
    return {
      allowed: false,
      reason: 'Only the workspace owner can manage protected owner accounts.',
    };
  }

  if (
    params.targetRoleId &&
    PROTECTED_SYSTEM_ROLES.has(params.targetRoleId) &&
    !actor.isProtectedOwner &&
    !actor.isSuperAdmin
  ) {
    return {
      allowed: false,
      reason: 'Delegated administrators cannot assign protected owner roles.',
    };
  }

  if (
    params.targetPermissions &&
    !actor.isProtectedOwner &&
    !actor.isSuperAdmin
  ) {
    const actorPerms = new Set(actor.effectivePermissions);
    const outOfScope = params.targetPermissions.filter(
      (p) => !actorPerms.has(p),
    );
    if (outOfScope.length > 0) {
      return {
        allowed: false,
        reason: `Delegated administrator cannot grant permissions outside their own effective scope (${outOfScope[0]}).`,
      };
    }
  }

  return { allowed: true };
}
