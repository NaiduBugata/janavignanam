import { useCallback, useEffect, useState } from "react";
import { Archive, Pencil, RotateCcw, Search, X } from "lucide-react";
import { officeDataApi } from "./officeDataApi";
import type { CustomRecordItem } from "./officeDataTypes";
import { CustomDynamicFormFields } from "./CustomDynamicForm";

export function CustomRecordsPanel({
  token,
  section,
  refreshKey,
}: {
  token: string;
  section?: string;
  refreshKey?: number;
}) {
  const [items, setItems] = useState<CustomRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<CustomRecordItem | null>(null);
  const [editValues, setEditValues] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await officeDataApi.listCustomRecords(token, {
        section,
        q: q.trim() || undefined,
        includeArchived,
      });
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load custom records.");
    } finally {
      setLoading(false);
    }
  }, [token, section, q, includeArchived]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleArchive = async (rec: CustomRecordItem) => {
    const nextArchive = !rec.isArchived;
    if (nextArchive && !window.confirm("Archive this custom record?")) return;
    try {
      await officeDataApi.archiveCustomRecord(token, rec.id, nextArchive);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError("");
    try {
      await officeDataApi.updateCustomRecord(token, editing.id, {
        values: editValues,
      });
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update record.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-display text-sm font-semibold">
            Custom Template Records
          </h4>
          <p className="text-xs text-muted-foreground">
            Structured records created from custom templates, linked to their template version.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search custom records…"
              className="h-8 rounded-lg border bg-background pl-8 pr-2.5 text-xs"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            Archived
          </label>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-4 text-xs text-muted-foreground">Loading custom records…</p>
      ) : items.length === 0 ? (
        <p className="py-4 text-xs text-muted-foreground">
          No custom template records saved in this category yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3">Template</th>
                <th className="py-2 pr-3">Values</th>
                <th className="py-2 pr-3">Location</th>
                <th className="py-2 pr-3">Created</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((rec) => {
                const summaryPairs = rec.fields
                  .slice(0, 3)
                  .map((f) => `${f.label}: ${String(rec.values[f.fieldKey] ?? "—")}`)
                  .join(" · ");
                return (
                  <tr key={rec.id} className="border-b last:border-0">
                    <td className="py-2.5 pr-3">
                      <p className="font-medium">{rec.templateName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        v{rec.templateVersion}
                        {rec.canonicalRecordId ? ` · Linked (${rec.targetModule})` : ""}
                      </p>
                    </td>
                    <td className="max-w-md py-2.5 pr-3 text-muted-foreground">
                      {summaryPairs || JSON.stringify(rec.values).slice(0, 120)}
                    </td>
                    <td className="py-2.5 pr-3 text-muted-foreground">
                      {[rec.villageOrGp, rec.mandalOrMunicipality, rec.assemblyConstituency]
                        .filter(Boolean)
                        .join(", ") || "—"}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">
                      {new Date(rec.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-2.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(rec);
                            setEditValues({ ...rec.values });
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                        >
                          <Pencil className="size-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleArchive(rec)}
                          className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                        >
                          {rec.isArchived ? (
                            <>
                              <RotateCcw className="size-3" />
                              Restore
                            </>
                          ) : (
                            <>
                              <Archive className="size-3" />
                              Archive
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={(e) => void saveEdit(e)}
            className="max-h-[85vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-xl border bg-card p-5"
          >
            <div className="flex items-center justify-between border-b pb-3">
              <h4 className="font-display text-sm font-semibold">
                Edit Record — {editing.templateName} (v{editing.templateVersion})
              </h4>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded p-1 hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <CustomDynamicFormFields
              fields={editing.fields}
              values={editValues}
              onChange={(k, v) =>
                setEditValues((prev) => ({ ...prev, [k]: v }))
              }
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-9 rounded-lg border px-4 text-xs hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground"
              >
                {saving ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
