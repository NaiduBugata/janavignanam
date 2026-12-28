import { useEffect, useMemo, useRef } from "react";
import { CheckSquare, Lock, RotateCcw, ShieldAlert, Square } from "lucide-react";
import type { IamModuleDef } from "./iamTypes";
import { isSensitivePerm } from "./permissions";
import { usePermissions } from "./PermissionsContext";

const ACTION_LABELS: Record<string, string> = {
  view: "View",
  create: "Create",
  update: "Edit",
  update_own: "Edit Own",
  delete: "Delete",
  approve: "Approve",
  assign: "Assign",
  upload: "Upload",
  download: "Download",
  export: "Export",
  share: "Share",
  confidential: "Confidential",
  history: "History",
};

const PROTECTED_SYSTEM_PERMS = new Set<string>([
  "superadmin.all",
  "workspace.transfer_ownership",
  "audit.delete",
]);

function ModuleSelectAllCheckbox({
  checked,
  indeterminate,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  label: string;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <label
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${
        disabled
          ? "cursor-not-allowed border-border/40 text-muted-foreground/50"
          : checked || indeterminate
            ? "cursor-pointer border-primary/50 bg-primary/10 text-primary"
            : "cursor-pointer border-border text-muted-foreground hover:bg-muted/50"
      }`}
    >
      <input
        ref={ref}
        type="checkbox"
        disabled={disabled}
        checked={checked}
        onChange={onChange}
        aria-label={`Select All ${label} permissions`}
        className="accent-primary"
      />
      <span>Select All</span>
    </label>
  );
}

export function PermissionMatrix({
  modules,
  rolePermissions,
  grants,
  denials,
  onChange,
  disabled = false,
  actorPermissions,
  actorIsProtectedOwner,
  selectionMode = "user",
  showResetToRole = true,
}: {
  modules: IamModuleDef[];
  rolePermissions: string[];
  grants: string[];
  denials: string[];
  onChange: (next: { permissionGrants: string[]; permissionDenials: string[] }) => void;
  disabled?: boolean;
  actorPermissions?: string[];
  actorIsProtectedOwner?: boolean;
  selectionMode?: "user" | "role";
  showResetToRole?: boolean;
}) {
  const ctx = usePermissions();
  const effectiveActorPerms = actorPermissions ?? ctx.permissions;
  const isOwnerActor =
    actorIsProtectedOwner ??
    Boolean(ctx.user?.isProtectedOwner || ctx.user?.isSuperAdmin);

  const uniqueRole = useMemo(() => [...new Set(rolePermissions)], [rolePermissions]);
  const uniqueGrants = useMemo(() => [...new Set(grants)], [grants]);
  const uniqueDenials = useMemo(() => [...new Set(denials)], [denials]);

  const roleSet = useMemo(() => new Set(uniqueRole), [uniqueRole]);
  const grantSet = useMemo(() => new Set(uniqueGrants), [uniqueGrants]);
  const denialSet = useMemo(() => new Set(uniqueDenials), [uniqueDenials]);
  const actorPermSet = useMemo(
    () => new Set(effectiveActorPerms),
    [effectiveActorPerms],
  );

  const allRegisteredPermIds = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const mod of modules) {
      for (const permId of Object.values(mod.actions)) {
        if (permId && !seen.has(permId)) {
          seen.add(permId);
          out.push(permId);
        }
      }
    }
    return out;
  }, [modules]);

  const canActorGrant = (permId: string): boolean => {
    if (disabled) return false;
    if (PROTECTED_SYSTEM_PERMS.has(permId)) return false;
    if (isOwnerActor) return true;
    // Delegated administrators cannot grant permissions outside their own effective scope
    // and cannot grant protected IAM ownership/role management via bulk assignment
    if (!actorPermSet.has(permId)) return false;
    if (
      permId === "iam.roles.manage" ||
      permId === "iam.permissions.manage" ||
      permId === "iam.users.suspend" ||
      permId === "iam.sessions.revoke"
    ) {
      return false;
    }
    return true;
  };

  const isEffective = (permId: string): boolean =>
    !denialSet.has(permId) && (roleSet.has(permId) || grantSet.has(permId));

  const togglePermission = (permId: string) => {
    if (!canActorGrant(permId)) return;
    const currentlyAllowed = isEffective(permId);
    const nextGrants = new Set(uniqueGrants);
    const nextDenials = new Set(uniqueDenials);

    if (currentlyAllowed) {
      nextGrants.delete(permId);
      if (roleSet.has(permId)) {
        nextDenials.add(permId);
      }
    } else {
      nextDenials.delete(permId);
      if (!roleSet.has(permId)) {
        nextGrants.add(permId);
      }
    }
    onChange({
      permissionGrants: [...nextGrants],
      permissionDenials: [...nextDenials],
    });
  };

  // Global Select All:
  // - Selects all applicable permissions the acting admin is authorized to grant.
  // - Prevents duplicates.
  // - Preserves existing inherited permissions & explicit denial rules.
  // - Never grants protected system-level privileges or non-delegable permissions.
  const handleGlobalSelectAll = () => {
    if (disabled) return;
    const nextGrants = new Set(uniqueGrants);
    const nextDenials = new Set(uniqueDenials);
    for (const permId of allRegisteredPermIds) {
      if (!canActorGrant(permId)) continue;
      if (selectionMode === "user" && permId.startsWith("iam.") && !isOwnerActor) {
        continue;
      }
      if (denialSet.has(permId)) continue;
      if (!roleSet.has(permId)) {
        nextGrants.add(permId);
      }
    }
    onChange({
      permissionGrants: [...nextGrants],
      permissionDenials: [...nextDenials],
    });
  };

  // Global Clear All:
  // - Deselects all editable explicit selections across all modules.
  // - Preserves non-editable/protected permissions, inherited role permissions, and explicit denial rules.
  const handleGlobalClearAll = () => {
    if (disabled) return;
    const nextGrants = new Set<string>();
    for (const permId of uniqueGrants) {
      if (!canActorGrant(permId)) {
        nextGrants.add(permId);
      }
    }
    onChange({
      permissionGrants: [...nextGrants],
      permissionDenials: [...uniqueDenials],
    });
  };

  // Individual Module Select All toggle:
  // - Checked/Indeterminate -> Checked: selects all grantable non-denied permissions in that module
  //   (in role mode there are no denials; in user mode preserves protected/other modules).
  // - Checked -> Unchecked: deselects all editable selections in that module while preserving
  //   protected, inherited, and other-module permissions.
  const toggleModuleSelectAll = (mod: IamModuleDef, currentlyAllSelected: boolean) => {
    if (disabled) return;
    const modPerms = [...new Set(Object.values(mod.actions).filter(Boolean) as string[])];
    const nextGrants = new Set(uniqueGrants);
    const nextDenials = new Set(uniqueDenials);

    if (currentlyAllSelected) {
      for (const permId of modPerms) {
        if (!canActorGrant(permId)) continue;
        nextGrants.delete(permId);
      }
    } else {
      for (const permId of modPerms) {
        if (!canActorGrant(permId)) continue;
        if (denialSet.has(permId)) continue;
        if (!roleSet.has(permId)) {
          nextGrants.add(permId);
        }
      }
    }

    onChange({
      permissionGrants: [...nextGrants],
      permissionDenials: [...nextDenials],
    });
  };

  const resetAllToRoleDefaults = () => {
    if (disabled) return;
    onChange({ permissionGrants: [], permissionDenials: [] });
  };

  const inheritedActiveCount = allRegisteredPermIds.filter(
    (p) => roleSet.has(p) && !denialSet.has(p),
  ).length;
  const explicitGrantCount = uniqueGrants.filter(
    (p) => !roleSet.has(p) && !denialSet.has(p) && allRegisteredPermIds.includes(p),
  ).length;
  const protectedCount = allRegisteredPermIds.filter((p) => !canActorGrant(p)).length;
  const effectiveCount = allRegisteredPermIds.filter((p) => isEffective(p)).length;
  const displayedSelectedCount =
    selectionMode === "role" ? explicitGrantCount : effectiveCount;

  return (
    <div className="space-y-3">
      {/* Section Header + Global Select All / Clear All */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/80 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
            MODULE PERMISSIONS ({displayedSelectedCount} SELECTED)
          </p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={disabled}
              onClick={handleGlobalSelectAll}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/50 bg-primary/10 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
            >
              <CheckSquare className="size-3" />
              Select All
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={handleGlobalClearAll}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Square className="size-3" />
              Clear All
            </button>
            {showResetToRole && selectionMode === "user" ? (
              <button
                type="button"
                disabled={disabled}
                onClick={resetAllToRoleDefaults}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] font-medium hover:bg-muted disabled:opacity-50"
              >
                <RotateCcw className="size-3" />
                Reset to Role Defaults
              </button>
            ) : null}
          </div>
        </div>

        {/* Distinct Breakdown Counts */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {selectionMode === "user" ? (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-sky-300">
                Inherited: {inheritedActiveCount}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                Explicit Grants: {explicitGrantCount}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-destructive">
                Denials: {uniqueDenials.length}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                Effective: {effectiveCount}
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
              Effective Role Permissions: {effectiveCount}
            </span>
          )}
          {protectedCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
              <Lock className="size-2.5" />
              Restricted: {protectedCount}
            </span>
          ) : null}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        {selectionMode === "user" ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-sky-400" />
              Inherited from role
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-emerald-400" />
              Explicit user grant
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-destructive" />
              Explicit denial (overrides role)
            </span>
          </>
        ) : null}
        <span className="inline-flex items-center gap-1 text-amber-400">
          <ShieldAlert className="size-3" />
          * Sensitive permissions require confirmation before saving
        </span>
      </div>

      {/* Module Permission Cards with Top-Right Module Select All Checkbox */}
      <div className="grid gap-3 md:grid-cols-2">
        {modules.map((mod) => {
          const actionEntries = Object.entries(mod.actions).filter(
            (entry): entry is [string, string] => Boolean(entry[1]),
          );
          const grantableForBulk = actionEntries
            .map(([, permId]) => permId)
            .filter((permId) => canActorGrant(permId) && !denialSet.has(permId));

          const selectableUninherited = grantableForBulk.filter(
            (permId) => !roleSet.has(permId),
          );
          const allEffective =
            grantableForBulk.length > 0 &&
            grantableForBulk.every((permId) => isEffective(permId));
          const someEffective =
            grantableForBulk.some((permId) => isEffective(permId)) && !allEffective;
          const modEffectiveCount = actionEntries.filter(([, p]) =>
            isEffective(p),
          ).length;

          const bulkDisabled =
            disabled ||
            (selectionMode === "role"
              ? grantableForBulk.length === 0
              : grantableForBulk.length === 0 ||
                (selectableUninherited.length === 0 && !allEffective));

          return (
            <div
              key={mod.id}
              className="flex flex-col justify-between rounded-xl border bg-card p-3.5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs font-semibold text-foreground">
                        {mod.label}
                      </h4>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {modEffectiveCount}/{actionEntries.length}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {mod.description}
                    </p>
                  </div>

                  <ModuleSelectAllCheckbox
                    checked={allEffective}
                    indeterminate={someEffective}
                    disabled={bulkDisabled}
                    label={mod.label}
                    onChange={() => toggleModuleSelectAll(mod, allEffective)}
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {actionEntries.map(([actionKey, permId]) => {
                    const checked = isEffective(permId);
                    const inRole = roleSet.has(permId);
                    const isGrant = grantSet.has(permId);
                    const isDenied = denialSet.has(permId);
                    const sensitive = isSensitivePerm(permId);
                    const editable = canActorGrant(permId);

                    const chipStyle = isDenied
                      ? "border-destructive/60 bg-destructive/10 text-destructive"
                      : isGrant && selectionMode === "user"
                        ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300"
                        : inRole
                          ? "border-sky-500/40 bg-sky-500/10 text-sky-200"
                          : checked
                            ? "border-primary/60 bg-primary/10 text-foreground"
                            : "border-border/80 text-muted-foreground hover:bg-muted/40";

                    return (
                      <label
                        key={permId}
                        title={`${permId}${sensitive ? " (Sensitive)" : ""}${!editable ? " (Restricted)" : ""}`}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${
                          editable ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                        } ${chipStyle}`}
                      >
                        <input
                          type="checkbox"
                          disabled={!editable}
                          checked={checked}
                          onChange={() => togglePermission(permId)}
                          className="accent-primary"
                        />
                        <span>{ACTION_LABELS[actionKey] || actionKey}</span>
                        {sensitive ? (
                          <span className="text-[10px] text-amber-400">*</span>
                        ) : null}
                        {selectionMode === "user" && (isDenied || isGrant || inRole) ? (
                          <span className="text-[9px] font-semibold uppercase opacity-80">
                            {isDenied ? "Deny" : isGrant ? "Grant" : "Role"}
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
