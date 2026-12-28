import { useCallback, useEffect, useState } from "react";
import { Building2, Save } from "lucide-react";
import { iamApi } from "./iamApi";
import type {
  DepartmentScope,
  IamLocationHierarchy,
  IamUserProfile,
  LocationScope,
  RecordOwnershipScope,
} from "./iamTypes";
import { LocationScopeSelector } from "./LocationScopeSelector";
import { normalizeSavedLocationScope } from "./locationHierarchy";

export function IamLocationsTab({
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
  const [hierarchy, setHierarchy] = useState<IamLocationHierarchy | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [activeUser, setActiveUser] = useState<IamUserProfile | null>(null);

  const [locScope, setLocScope] = useState<LocationScope>({
    mode: "workspace",
    constituencies: [],
    mandals: [],
    villages: [],
  });
  const [deptScope, setDeptScope] = useState<DepartmentScope>({
    mode: "all",
    departments: [],
  });
  const [recordScope, setRecordScope] = useState<RecordOwnershipScope>("all");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, locRes, deptRes] = await Promise.all([
        iamApi.listUsers(token, { limit: 100 }),
        iamApi.getLocations(token),
        iamApi.getDepartments(token),
      ]);
      setUsers(uRes.items);
      setHierarchy(locRes);
      setDepartments(deptRes.departments);
      if (!selectedUserId && uRes.items.length > 0) {
        onSelectUserId(uRes.items[0].id);
      }
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load location hierarchy.");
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
      setLocScope(normalizeSavedLocationScope(match.locationScope));
      setDeptScope({
        mode: match.departmentScope.mode,
        departments: [...match.departmentScope.departments],
      });
      setRecordScope(match.recordScope);
      setNotice("");
    }
  }, [selectedUserId, users]);

  const handleSave = async () => {
    if (!activeUser) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await iamApi.updateLocations(token, activeUser.id, locScope);
      const updated = await iamApi.updateDepartments(
        token,
        activeUser.id,
        deptScope,
        recordScope,
      );
      setUsers((curr) => curr.map((u) => (u.id === updated.id ? updated : u)));
      setNotice(
        `Saved geographical, department, and record-ownership scopes for ${updated.name}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save location scope.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Loading workspace constituencies, mandals, and villages…
      </div>
    );
  }

  if (!hierarchy) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">
        <p>{error || "Could not load workspace location hierarchy."}</p>
        <button
          type="button"
          onClick={() => void loadBase()}
          className="mt-3 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border bg-card p-4">
        <div className="min-w-[260px] flex-1">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            Select User Account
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
        {canManage && activeUser && !activeUser.isProtectedOwner ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Save className="size-3.5" />
            {saving ? "Saving…" : "Save Location & Department Scope"}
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

      {activeUser ? (
        <>
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h3 className="font-display text-lg font-semibold">
              Geographical Access Hierarchy
            </h3>
            <LocationScopeSelector
              hierarchy={hierarchy}
              value={locScope}
              onChange={setLocScope}
              disabled={!canManage || activeUser.isProtectedOwner}
            />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-3 rounded-xl border bg-card p-5">
              <div className="flex items-center gap-2">
                <Building2 className="size-4 text-primary" />
                <h3 className="font-display text-lg font-semibold">
                  Department Scope
                </h3>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!canManage || activeUser.isProtectedOwner}
                  onClick={() =>
                    setDeptScope({ mode: "all", departments: [] })
                  }
                  className={`h-9 rounded-lg border px-3 text-xs font-medium ${
                    deptScope.mode === "all"
                      ? "border-primary bg-primary/10 text-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  All Departments
                </button>
                <button
                  type="button"
                  disabled={!canManage || activeUser.isProtectedOwner}
                  onClick={() =>
                    setDeptScope((d) => ({ ...d, mode: "selected" }))
                  }
                  className={`h-9 rounded-lg border px-3 text-xs font-medium ${
                    deptScope.mode === "selected"
                      ? "border-primary bg-primary/10 text-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  Restrict to Selected
                </button>
              </div>
              {deptScope.mode === "selected" ? (
                <div className="flex flex-wrap gap-2 pt-2">
                  {departments.map((dept) => {
                    const checked = deptScope.departments.includes(dept);
                    return (
                      <label
                        key={dept}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                          checked
                            ? "border-primary bg-primary/10 text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canManage || activeUser.isProtectedOwner}
                          checked={checked}
                          onChange={() =>
                            setDeptScope((d) => ({
                              ...d,
                              departments: d.departments.includes(dept)
                                ? d.departments.filter((x) => x !== dept)
                                : [...d.departments, dept],
                            }))
                          }
                          className="accent-primary"
                        />
                        {dept}
                      </label>
                    );
                  })}
                </div>
              ) : null}
            </section>

            <section className="space-y-3 rounded-xl border bg-card p-5">
              <h3 className="font-display text-lg font-semibold">
                Record Ownership Scope
              </h3>
              <div className="space-y-2">
                {[
                  {
                    id: "all" as const,
                    label: "All Authorized Records in Scope",
                    desc: "Access all records matching assigned location and department scopes.",
                  },
                  {
                    id: "assigned" as const,
                    label: "Assigned or Created Records",
                    desc: "Only records created by or explicitly assigned to this staff member.",
                  },
                  {
                    id: "own" as const,
                    label: "Own Created Records Only",
                    desc: "Strictly limited to records created by this user account.",
                  },
                ].map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs ${
                      recordScope === opt.id
                        ? "border-primary bg-primary/10"
                        : "text-muted-foreground"
                    }`}
                  >
                    <input
                      type="radio"
                      name="recordScope"
                      disabled={!canManage || activeUser.isProtectedOwner}
                      checked={recordScope === opt.id}
                      onChange={() => setRecordScope(opt.id)}
                      className="mt-0.5 accent-primary"
                    />
                    <div>
                      <p className="font-medium text-foreground">{opt.label}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {opt.desc}
                      </p>
                    </div>
                  </label>
                ))}
              </div>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
