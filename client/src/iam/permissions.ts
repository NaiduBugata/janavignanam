import { extractLocationLabel } from "./locationHierarchy";

export const IAM_NAV_PERMISSIONS = [
  "iam.overview.view",
  "iam.users.view",
  "iam.users.create",
  "iam.users.update",
  "iam.users.suspend",
  "iam.roles.view",
  "iam.roles.manage",
  "iam.permissions.manage",
  "iam.locations.manage",
  "iam.sessions.view",
  "iam.sessions.revoke",
  "iam.audit.view",
] as const;

export const SENSITIVE_ACTION_SUFFIXES = [
  ".delete",
  ".approve",
  ".export",
  ".confidential",
];

export function isSensitivePerm(permId: string): boolean {
  if (permId.startsWith("iam.") || permId === "schedule.share_whatsapp") {
    return true;
  }
  return SENSITIVE_ACTION_SUFFIXES.some((s) => permId.endsWith(s));
}

export function hasPerm(
  perms: readonly string[] | undefined,
  permId: string,
): boolean {
  if (!Array.isArray(perms)) return false;
  return perms.includes(permId);
}

export function hasAnyPerm(
  perms: readonly string[] | undefined,
  list: readonly string[],
): boolean {
  if (!Array.isArray(perms)) return false;
  return list.some((id) => perms.includes(id));
}

export function canViewIamModule(perms: readonly string[] | undefined): boolean {
  return hasAnyPerm(perms, IAM_NAV_PERMISSIONS);
}

export function formatLocationSummary(scope?: {
  mode: string;
  constituencies?: Array<string | { name?: string }>;
  mandals?: Array<string | { name?: string }>;
  villages?: Array<string | { name?: string }>;
  recordIds?: string[];
}): string {
  if (!scope || scope.mode === "workspace") return "Entire Workspace";
  const constituencies = (scope.constituencies || [])
    .map(extractLocationLabel)
    .filter(Boolean);
  const mandals = (scope.mandals || []).map(extractLocationLabel).filter(Boolean);
  const villages = (scope.villages || [])
    .map(extractLocationLabel)
    .filter(Boolean);

  if (scope.mode === "constituencies") {
    const count = constituencies.length;
    return count === 1 ? constituencies[0] : `${count} constituencies`;
  }
  if (scope.mode === "mandals") {
    const count = mandals.length;
    return count === 1 ? mandals[0] : `${count} mandals`;
  }
  if (scope.mode === "villages") {
    const count = villages.length;
    return count === 1 ? villages[0] : `${count} villages`;
  }
  return `${scope.recordIds?.length || 0} records`;
}

export function formatStatusLabel(status: string): string {
  switch (status) {
    case "active":
      return "Active";
    case "inactive":
      return "Inactive";
    case "suspended":
      return "Suspended";
    case "pending_invitation":
      return "Pending Invitation";
    default:
      return status || "Unknown";
  }
}

export function statusBadgeClasses(status: string): string {
  switch (status) {
    case "active":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    case "suspended":
      return "bg-destructive/15 text-destructive border-destructive/30";
    case "pending":
    case "pending_invitation":
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}

export function formatDeliveryStatusLabel(status?: string): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "submitted":
      return "Submitted to email provider";
    case "delivered":
      return "Delivered";
    case "failed":
      return "Failed";
    case "bounced":
      return "Bounced";
    case "expired":
      return "Expired";
    default:
      return "Pending";
  }
}

export function deliveryBadgeClasses(status?: string): string {
  switch (status) {
    case "delivered":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    case "submitted":
      return "bg-sky-500/15 text-sky-400 border-sky-500/30";
    case "failed":
    case "bounced":
    case "expired":
      return "bg-destructive/15 text-destructive border-destructive/30";
    default:
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  }
}
