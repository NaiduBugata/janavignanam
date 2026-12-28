import { useCallback, useEffect, useState } from "react";
import { Copy, Lock, Pencil, Plus, ShieldAlert, ShieldOff } from "lucide-react";
import { iamApi } from "./iamApi";
import type { IamModuleDef, IamRoleItem } from "./iamTypes";
import { isSensitivePerm } from "./permissions";

export function IamRolesTab({
  token,
  canManage,
}: {
  token: string;
  canManage: boolean;
}) {
  const [systemRoles, setSystemRoles] = useState<IamRoleItem[]>([]);
  const [customRoles, setCustomRoles] = useState<IamRoleItem[]>([]);
  const [modules, setModules] = useState<IamModuleDef[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [formOpen, setFormOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<IamRoleItem | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const [selectedPerms, setSelectedPerms] = useState<string[]>(["dashboard.view"]);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [rolesRes, regRes] = await Promise.all([
        iamApi.listRoles(token),
        iamApi.getRegistry(token),
      ]);
      setSystemRoles(rolesRes.system);
      setCustomRoles(rolesRes.custom);
      setModules(regRes.modules);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load roles.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditingRole(null);
    setRoleName("");
    setRoleDesc("");
    setSelectedPerms(["dashboard.view"]);
    setFormOpen(true);
    setNotice("");
  };

  const openEdit = (role: IamRoleItem) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleDesc(role.description);
    setSelectedPerms([...role.permissions]);
    setFormOpen(true);
    setNotice("");
  };

  const togglePerm = (permId: string) => {
    setSelectedPerms((curr) =>
      curr.includes(permId) ? curr.filter((p) => p !== permId) : [...curr, permId],
    );
  };

  const saveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (
      editingRole &&
      editingRole.userCount > 0 &&
      !window.confirm(
        `Modifying "${editingRole.name}" will immediately affect ${editingRole.userCount} assigned user(s). Proceed?`,
      )
    ) {
      return;
    }

    setSaving(true);
    try {
      if (editingRole) {
        await iamApi.updateRole(token, editingRole.id, {
          name: roleName,
          description: roleDesc,
          permissions: selectedPerms,
          confirmAffectedUsers: editingRole.userCount > 0,
        });
        setNotice(`Updated custom role "${roleName}".`);
      } else {
        await iamApi.createRole(token, {
          name: roleName,
          description: roleDesc,
          permissions: selectedPerms,
        });
        setNotice(`Created custom role "${roleName}".`);
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save role.");
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (role: IamRoleItem) => {
    setError("");
    setNotice("");
    try {
      const created = await iamApi.duplicateRole(token, role.id);
      setNotice(`Duplicated role as "${created.name}".`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not duplicate role.");
    }
  };

  const handleDeactivate = async (role: IamRoleItem) => {
    if (
      !window.confirm(
        `Deactivate custom role "${role.name}"? Roles assigned to active users cannot be deactivated until reassigned.`,
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await iamApi.deactivateRole(token, role.id);
      setNotice(`Deactivated role "${role.name}".`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not deactivate role.");
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Loading workspace roles…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Workspace Roles</h2>
          <p className="text-sm text-muted-foreground">
            Built-in roles preserve system boundaries. Create custom roles for specific staff operations.
          </p>
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="size-4" />
            Create Custom Role
          </button>
        ) : null}
      </div>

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

      {formOpen ? (
        <form
          onSubmit={(e) => void saveRole(e)}
          className="space-y-4 rounded-xl border bg-card p-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold">
              {editingRole ? `Edit Custom Role: ${editingRole.name}` : "New Custom Role"}
            </h3>
            {editingRole && editingRole.userCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
                <ShieldAlert className="size-3.5" />
                Affects {editingRole.userCount} user(s)
              </span>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Role Name *
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                placeholder="e.g., Grievance Coordinator"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Description
              </label>
              <input
                type="text"
                value={roleDesc}
                onChange={(e) => setRoleDesc(e.target.value)}
                className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                placeholder="Responsibilities for this role"
              />
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Module Permissions ({selectedPerms.length} selected)
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              {modules.map((mod) => (
                <div key={mod.id} className="rounded-lg border bg-background/60 p-3">
                  <p className="text-xs font-semibold text-foreground">{mod.label}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {Object.entries(mod.actions).map(([actionKey, permId]) => {
                      const checked = selectedPerms.includes(permId);
                      const sensitive = isSensitivePerm(permId);
                      return (
                        <label
                          key={permId}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-xs ${
                            checked
                              ? "border-primary/60 bg-primary/10 text-foreground"
                              : "text-muted-foreground"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePerm(permId)}
                            className="accent-primary"
                          />
                          <span>{actionKey}</span>
                          {sensitive ? (
                            <span className="text-[10px] text-amber-400">*</span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="h-9 rounded-lg border px-4 text-xs font-medium hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {saving ? "Saving…" : editingRole ? "Save Role Changes" : "Create Custom Role"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Custom Roles */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          Custom Workspace Roles ({customRoles.length})
        </h3>
        {customRoles.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {customRoles.map((role) => (
              <div key={role.id} className="rounded-xl border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-medium text-foreground">{role.name}</h4>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          role.isActive
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {role.isActive ? "Active" : "Inactive"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {role.description || "Custom workspace role"}
                    </p>
                  </div>
                  <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">
                    {role.userCount} user{role.userCount === 1 ? "" : "s"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {role.permissions.length} permissions configured
                </p>
                {canManage ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(role)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs hover:bg-muted"
                    >
                      <Pencil className="size-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDuplicate(role)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs hover:bg-muted"
                    >
                      <Copy className="size-3" />
                      Duplicate
                    </button>
                    {role.isActive ? (
                      <button
                        type="button"
                        onClick={() => void handleDeactivate(role)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs text-destructive hover:bg-destructive/10"
                      >
                        <ShieldOff className="size-3" />
                        Deactivate
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            No custom roles created yet. Duplicate a built-in role or click Create Custom Role.
          </div>
        )}
      </section>

      {/* Built-in System Roles */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          Built-In Role Presets ({systemRoles.length})
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          {systemRoles.map((role) => (
            <div key={role.id} className="rounded-xl border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-medium text-foreground">{role.name}</h4>
                    {role.isProtected ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                        <Lock className="size-2.5" />
                        Protected
                      </span>
                    ) : (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                        System Preset
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {role.description}
                  </p>
                </div>
                <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">
                  {role.userCount} user{role.userCount === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <span>{role.permissions.length} default permissions</span>
                {canManage && !role.isProtected ? (
                  <button
                    type="button"
                    onClick={() => void handleDuplicate(role)}
                    className="inline-flex h-7 items-center gap-1 rounded border px-2 text-xs text-foreground hover:bg-muted"
                  >
                    <Copy className="size-3" />
                    Duplicate to Custom
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
