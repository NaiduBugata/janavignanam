import { RotateCcw, ShieldAlert } from "lucide-react";
import type { IamModuleDef } from "./iamTypes";
import { isSensitivePerm } from "./permissions";

const ACTION_COLUMNS: Array<{ key: string; label: string }> = [
  { key: "view", label: "View" },
  { key: "create", label: "Create" },
  { key: "update", label: "Edit" },
  { key: "update_own", label: "Edit Own" },
  { key: "delete", label: "Delete" },
  { key: "approve", label: "Approve" },
  { key: "assign", label: "Assign" },
  { key: "upload", label: "Upload" },
  { key: "download", label: "Download" },
  { key: "export", label: "Export" },
  { key: "share", label: "Share" },
  { key: "confidential", label: "Confidential" },
  { key: "history", label: "History" },
];

export function PermissionMatrix({
  modules,
  rolePermissions,
  grants,
  denials,
  onChange,
  disabled = false,
}: {
  modules: IamModuleDef[];
  rolePermissions: string[];
  grants: string[];
  denials: string[];
  onChange: (next: { permissionGrants: string[]; permissionDenials: string[] }) => void;
  disabled?: boolean;
}) {
  const roleSet = new Set(rolePermissions);
  const grantSet = new Set(grants);
  const denialSet = new Set(denials);

  const isEffective = (permId: string) =>
    !denialSet.has(permId) && (roleSet.has(permId) || grantSet.has(permId));

  const togglePermission = (permId: string) => {
    if (disabled) return;
    const currentlyAllowed = isEffective(permId);
    const nextGrants = new Set(grants);
    const nextDenials = new Set(denials);

    if (currentlyAllowed) {
      // Turning OFF
      nextGrants.delete(permId);
      if (roleSet.has(permId)) {
        nextDenials.add(permId);
      }
    } else {
      // Turning ON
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

  const selectSafeModulePerms = (mod: IamModuleDef) => {
    if (disabled) return;
    const nextGrants = new Set(grants);
    const nextDenials = new Set(denials);
    for (const permId of Object.values(mod.actions)) {
      if (!permId) continue;
      // Do not grant sensitive permissions via bulk module select unless already inherited from role
      if (isSensitivePerm(permId) && !roleSet.has(permId)) continue;
      nextDenials.delete(permId);
      if (!roleSet.has(permId)) nextGrants.add(permId);
    }
    onChange({
      permissionGrants: [...nextGrants],
      permissionDenials: [...nextDenials],
    });
  };

  const clearModulePerms = (mod: IamModuleDef) => {
    if (disabled) return;
    const nextGrants = new Set(grants);
    const nextDenials = new Set(denials);
    for (const permId of Object.values(mod.actions)) {
      if (!permId) continue;
      nextGrants.delete(permId);
      if (roleSet.has(permId)) nextDenials.add(permId);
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

  const effectiveCount = modules.reduce((acc, mod) => {
    return (
      acc +
      Object.values(mod.actions).filter((permId) => permId && isEffective(permId))
        .length
    );
  }, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-sky-400" />
            Role inherited
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-emerald-400" />
            Explicit grant
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-destructive" />
            Explicit denial (overrides role)
          </span>
          <span className="inline-flex items-center gap-1 text-amber-400">
            <ShieldAlert className="size-3.5" />
            Sensitive permissions require individual selection
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-medium text-foreground">
            Effective: {effectiveCount} permissions
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={resetAllToRoleDefaults}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
          >
            <RotateCcw className="size-3" />
            Reset to Role Defaults
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[920px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b bg-muted/40 text-muted-foreground">
              <th className="p-3 font-semibold">Module</th>
              {ACTION_COLUMNS.map((col) => (
                <th key={col.key} className="p-2 text-center font-semibold">
                  {col.label}
                </th>
              ))}
              <th className="p-3 text-right font-semibold">Quick</th>
            </tr>
          </thead>
          <tbody>
            {modules.map((mod) => (
              <tr key={mod.id} className="border-b last:border-0 hover:bg-muted/20">
                <td className="p-3">
                  <p className="font-medium text-foreground">{mod.label}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {mod.description}
                  </p>
                </td>
                {ACTION_COLUMNS.map((col) => {
                  const permId = mod.actions[col.key];
                  if (!permId) {
                    return (
                      <td
                        key={col.key}
                        className="p-2 text-center text-[11px] text-muted-foreground/40"
                      >
                        N/A
                      </td>
                    );
                  }
                  const inRole = roleSet.has(permId);
                  const isGrant = grantSet.has(permId);
                  const isDenied = denialSet.has(permId);
                  const checked = isEffective(permId);
                  const sensitive = isSensitivePerm(permId);
                  const stateTag = isDenied
                    ? "Denied"
                    : isGrant
                      ? "Grant"
                      : inRole
                        ? "Role"
                        : "";
                  const ringColor = isDenied
                    ? "border-destructive/60 bg-destructive/10"
                    : isGrant
                      ? "border-emerald-500/60 bg-emerald-500/10"
                      : inRole
                        ? "border-sky-500/40 bg-sky-500/5"
                        : "border-transparent";

                  return (
                    <td key={col.key} className="p-1.5 text-center">
                      <label
                        title={`${permId}${sensitive ? " (Sensitive)" : ""}`}
                        className={`inline-flex cursor-pointer flex-col items-center gap-0.5 rounded-md border px-1.5 py-1 ${ringColor}`}
                      >
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked}
                          onChange={() => togglePermission(permId)}
                          className="accent-primary"
                        />
                        {stateTag ? (
                          <span
                            className={`text-[9px] font-semibold uppercase ${
                              isDenied
                                ? "text-destructive"
                                : isGrant
                                  ? "text-emerald-400"
                                  : "text-sky-400"
                            }`}
                          >
                            {stateTag}
                          </span>
                        ) : sensitive ? (
                          <span className="text-[9px] text-amber-400">Sens</span>
                        ) : null}
                      </label>
                    </td>
                  );
                })}
                <td className="p-2 text-right whitespace-nowrap">
                  <div className="inline-flex gap-1">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => selectSafeModulePerms(mod)}
                      className="rounded border px-2 py-1 text-[11px] hover:bg-muted disabled:opacity-50"
                      title="Select standard non-sensitive permissions for this module"
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => clearModulePerms(mod)}
                      className="rounded border px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-50"
                    >
                      Clear
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
