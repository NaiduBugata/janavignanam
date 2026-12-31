import { canViewIamModule, hasAnyPerm, hasPerm } from "@/iam/permissions";

export type AuthSession = {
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

export const SESSION_KEY = "janavignanam.session";
const LEGACY_OFFICE_PORTAL_SESSION_KEY = "janavignanam.office_portal.session";

const MP_MODULE_NAV_CHECKS: ReadonlyArray<{
  path: string;
  check: (perms: readonly string[]) => boolean;
}> = [
  { path: "/", check: (p) => hasPerm(p, "dashboard.view") },
  { path: "/grievances", check: (p) => hasPerm(p, "grievances.view") },
  { path: "/projects", check: (p) => hasPerm(p, "projects.view") },
  { path: "/news", check: (p) => hasPerm(p, "news.view") },
  { path: "/people", check: (p) => hasPerm(p, "constituency.view") },
  { path: "/campaigns", check: (p) => hasPerm(p, "campaigns.view") },
  { path: "/outreach", check: (p) => hasPerm(p, "events.view") },
  { path: "/schedule", check: (p) => hasPerm(p, "schedule.view") },
  { path: "/analytics", check: (p) => hasPerm(p, "analytics.view") },
  { path: "/iam", check: (p) => canViewIamModule(p) },
];

const STANDARD_MP_NON_OFFICE_PERMS = [
  "dashboard.view",
  "grievances.view",
  "projects.view",
  "news.view",
  "constituency.view",
  "campaigns.view",
  "events.view",
  "schedule.view",
  "analytics.view",
] as const;

export function readAuthSession(): AuthSession | null {
  try {
    const primary = JSON.parse(
      localStorage.getItem(SESSION_KEY) ?? "null",
    ) as AuthSession | null;
    if (primary?.token) return primary;
    // Migrate legacy upload-portal session if present so users stay consistent
    const legacy = JSON.parse(
      localStorage.getItem(LEGACY_OFFICE_PORTAL_SESSION_KEY) ?? "null",
    ) as AuthSession | null;
    if (legacy?.token) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(legacy));
      localStorage.removeItem(LEGACY_OFFICE_PORTAL_SESSION_KEY);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveAuthSession(next: AuthSession | null): void {
  try {
    if (!next) {
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    }
    localStorage.removeItem(LEGACY_OFFICE_PORTAL_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(LEGACY_OFFICE_PORTAL_SESSION_KEY);
    sessionStorage.removeItem("janavignanam.reportToken");
  } catch {
    // ignore storage errors
  }
}

/**
 * Returns true if the authenticated user belongs exclusively to the independent
 * Office Data Upload Portal (office_data_operator or users with office_data.view
 * and no standard MP/Admin dashboard permissions).
 */
export function isOfficePortalOnlyUser(
  user: Pick<AuthSession, "role" | "isSuperAdmin" | "effectivePermissions"> | null | undefined,
): boolean {
  if (!user) return false;
  const role = (user.role || "").trim().toLowerCase();
  const perms = Array.isArray(user.effectivePermissions)
    ? user.effectivePermissions
    : [];

  if (role === "office_data_operator") return true;
  if (user.isSuperAdmin || role === "mp" || role === "superadmin") return false;

  const hasOffice = hasPerm(perms, "office_data.view");
  const hasAnyMainModule =
    hasAnyPerm(perms, STANDARD_MP_NON_OFFICE_PERMS) || canViewIamModule(perms);
  return hasOffice && !hasAnyMainModule;
}

/**
 * Resolves the post-authentication dashboard route from the user's backend IAM
 * role and effective permissions (never hardcoded by email).
 */
export function resolveLandingRouteForUser(
  user: Pick<AuthSession, "role" | "isSuperAdmin" | "effectivePermissions"> | null | undefined,
): string {
  if (!user) return "/";
  const role = (user.role || "").trim().toLowerCase();
  const perms = Array.isArray(user.effectivePermissions)
    ? user.effectivePermissions
    : [];

  if (isOfficePortalOnlyUser(user)) {
    return "/office-data-upload";
  }

  // Dedicated Platform / IAM Administrators land directly in the Admin Governance Dashboard
  if (
    user.isSuperAdmin ||
    role === "superadmin" ||
    role === "admin" ||
    role === "iam_admin" ||
    (canViewIamModule(perms) && !hasPerm(perms, "dashboard.view"))
  ) {
    return "/iam";
  }

  // MP / Workspace Owner, Personal Assistant, and staff with Dashboard access
  if (hasPerm(perms, "dashboard.view")) {
    return "/";
  }

  // Other staff users land on their first IAM-permitted module
  const firstPermitted = MP_MODULE_NAV_CHECKS.find((item) => item.check(perms));
  if (firstPermitted) {
    return firstPermitted.path;
  }

  return "/";
}
