import { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { iamApi } from "./iamApi";
import type { IamModuleDef, IamRoleItem, IamUserProfile } from "./iamTypes";
import { PermissionMatrix } from "./PermissionMatrix";
import { isSensitivePerm } from "./permissions";

export function IamPermissionsTab({
  token,
  selectedUserId,
  onSelectUserId,
  canManage,
}: {
  token: string;
  selectedUserId: string;
  onSelectUserId: (id: string) => void;
  canManage: boolean;
}) {
  const [users, setUsers] = useState<IamUserProfile[]>([]);
  const [modules, setModules] = useState<IamModuleDef[]>([]);
  const [allRoles, setAllRoles] = useState<IamRoleItem[]>([]);
  const [activeUser, setActiveUser] = useState<IamUserProfile | null>(null);

  const [roleId, setRoleId] = useState("");
  const [grants, setGrants] = useState<string[]>([]);
  const [denials, setDenials] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, regRes, rolesRes] = await Promise.all([
        iamApi.listUsers(token, { limit: 100 }),
        iamApi.getRegistry(token),
        iamApi.listRoles(token),
      ]);
      setUsers(uRes.items);
      setModules(regRes.modules);
      setAllRoles([...rolesRes.system, ...rolesRes.custom.filter((r) => r.isActive)]);
      if (!selectedUserId && uRes.items.length > 0) {
        onSelectUserId(uRes.items[0].id);
      }
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load permission registry.");
    } finally {
      setLoading(false);
    }
  }, [token, selectedUserId, onSelectUserId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    const match = users.find((u) => u.id === selectedUserId) || null;
    setActiveUser(match);
    if (match) {
      setRoleId(match.role);
      setGrants([...match.permissionGrants]);
      setDenials([...match.permissionDenials]);
      setDirty(false);
      setNotice("");
    }
  }, [selectedUserId, users]);

  const roleObj = allRoles.find((r) => r.id === roleId);
  const rolePermissions = roleObj?.permissions || activeUser?.rolePermissions || [];

  const handleSave = async () => {
    if (!activeUser) return;
    const newlyAddedSensitive = grants.filter(
      (p) =>
        isSensitivePerm(p) && !activeUser.effectivePermissions.includes(p),
    );
    if (
      newlyAddedSensitive.length > 0 &&
      !window.confirm(
        `You are granting sensitive permission(s): ${newlyAddedSensitive.join(", ")} to ${activeUser.name}. Confirm?`,
      )
    ) {
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const updated = await iamApi.updatePermissions(token, activeUser.id, {
        role: roleId,
        permissionGrants: grants,
        permissionDenials: denials,
      });
      setUsers((curr) => curr.map((u) => (u.id === updated.id ? updated : u)));
      setDirty(false);
      setNotice(
        `Permissions updated for ${updated.name}. Changes take effect immediately on their next request.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save permissions.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Loading permission matrix…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border bg-card p-4">
        <div className="grid flex-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              Staff Account
            </label>
            <select
              value={selectedUserId}
              onChange={(e) => onSelectUserId(e.target.value)}
              className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email}) — {u.roleName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              Base Role Preset
            </label>
            <select
              value={roleId}
              disabled={!canManage || activeUser?.isProtectedOwner}
              onChange={(e) => {
                const nextRoleId = e.target.value;
                const nextRolePerms = new Set(
                  allRoles.find((r) => r.id === nextRoleId)?.permissions || [],
                );
                setRoleId(nextRoleId);
                setGrants((curr) => curr.filter((p) => !nextRolePerms.has(p)));
                setDirty(true);
              }}
              className="h-10 w-full rounded-lg border bg-background px-3 text-sm disabled:opacity-50"
            >
              {allRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {canManage && activeUser && !activeUser.isProtectedOwner ? (
          <div className="flex items-center gap-2">
            {dirty ? (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
                Unsaved changes
              </span>
            ) : null}
            <button
              type="button"
              disabled={!dirty || saving}
              onClick={() => {
                setRoleId(activeUser.role);
                setGrants([...activeUser.permissionGrants]);
                setDenials([...activeUser.permissionDenials]);
                setDirty(false);
              }}
              className="h-10 rounded-lg border px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!dirty || saving}
              onClick={() => void handleSave()}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Save className="size-3.5" />
              {saving ? "Saving…" : "Save Permissions"}
            </button>
          </div>
        ) : null}
      </div>

      {activeUser?.isProtectedOwner ? (
        <div className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5 text-xs text-primary">
          This account holds a protected Workspace Owner role. Protected owner privileges cannot be restricted via overrides.
        </div>
      ) : null}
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

      {activeUser ? (
        <PermissionMatrix
          modules={modules}
          rolePermissions={rolePermissions}
          grants={grants}
          denials={denials}
          disabled={!canManage || activeUser.isProtectedOwner}
          onChange={(next) => {
            setGrants(next.permissionGrants);
            setDenials(next.permissionDenials);
            setDirty(true);
          }}
        />
      ) : null}
    </div>
  );
}
