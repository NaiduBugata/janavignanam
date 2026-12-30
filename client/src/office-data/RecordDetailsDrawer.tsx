import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  CheckCircle2,
  Download,
  Edit3,
  History,
  RotateCcw,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import { usePermissions } from "@/iam/PermissionsContext";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import {
  formatInrDisplay,
  formatVerificationLabel,
  verificationBadgeClass,
  type OfficeRecordItem,
  type OfficeSectionDefinition,
} from "./officeDataTypes";

interface RecordDetailsDrawerProps {
  token: string;
  section: OfficeSectionDefinition;
  recordId: string;
  categoryHint?: string;
  onClose: () => void;
  onUpdated: () => void;
}

export function RecordDetailsDrawer({
  token,
  section,
  recordId,
  categoryHint,
  onClose,
  onUpdated,
}: RecordDetailsDrawerProps) {
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission("office_data.update");
  const canVerify = hasPermission("office_data.verify");
  const canArchive = hasPermission("office_data.archive");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [record, setRecord] = useState<OfficeRecordItem | null>(null);
  const [sources, setSources] = useState<Array<Record<string, unknown>>>([]);
  const [versions, setVersions] = useState<Array<Record<string, unknown>>>([]);
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [conflicts, setConflicts] = useState<Array<Record<string, unknown>>>([]);

  const [editing, setEditing] = useState(false);
  const [draftValues, setDraftValues] = useState<Record<string, unknown>>({});
  const [changeSummary, setChangeSummary] = useState("");
  const [verifyNotes, setVerifyNotes] = useState("");
  const [conflictReasons, setConflictReasons] = useState<Record<string, string>>(
    {},
  );
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await officeDataApi.getRecordDetails(
        token,
        section.id,
        recordId,
        categoryHint,
      );
      setRecord(res.record);
      setDraftValues(res.record);
      setSources(res.sources || []);
      setVersions(res.versions || []);
      setLogs(res.verificationLogs || []);
      setConflicts(res.conflicts || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load details");
    } finally {
      setLoading(false);
    }
  }, [token, section.id, recordId, categoryHint]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveEdit = async () => {
    if (!record) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await officeDataApi.updateRecord(token, section.id, record.id, {
        category: record.category,
        data: draftValues,
        changeSummary: changeSummary.trim() || "Updated via record drawer",
      });
      setEditing(false);
      setNotice("Record updated and saved as new version.");
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyAction = async (action: "verify" | "reject" | "submit") => {
    if (!record) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await officeDataApi.verifyRecord(token, section.id, record.id, {
        action,
        category: record.category,
        notes: verifyNotes.trim() || undefined,
      });
      setVerifyNotes("");
      setNotice(`Action "${action}" recorded.`);
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification action failed");
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!record) return;
    setSaving(true);
    setError("");
    try {
      await officeDataApi.archiveRecord(token, section.id, record.id, {
        archive: !record.isArchived,
        category: record.category,
      });
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Archive failed");
    } finally {
      setSaving(false);
    }
  };

  const handleResolveConflict = async (
    conflictId: string,
    choice: "keep_existing" | "accept_incoming",
  ) => {
    const reason = (conflictReasons[conflictId] || "").trim();
    if (!reason) {
      setError("Enter a resolution reason before resolving a conflict.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await officeDataApi.resolveConflict(token, conflictId, {
        choice,
        reason,
      });
      setNotice("Conflict resolved and verified.");
      await load();
      onUpdated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Conflict resolution failed",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-3xl flex-col border-l bg-background shadow-2xl">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div>
            <h3 className="font-display text-lg font-semibold">
              Record Details & Evidence
            </h3>
            <p className="text-xs text-muted-foreground">
              {section.label} | ID: {recordId}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border p-1.5 hover:bg-muted"
            aria-label="Close details"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {loading ? (
            <p className="text-muted-foreground">Loading record details…</p>
          ) : error && !record ? (
            <p className="text-destructive">{error}</p>
          ) : record ? (
            <>
              {error && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
                  {error}
                </div>
              )}
              {notice && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-700 dark:text-emerald-300">
                  {notice}
                </div>
              )}

              {/* Status & Actions Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${verificationBadgeClass(record.verificationStatus)}`}
                  >
                    {formatVerificationLabel(record.verificationStatus)}
                  </span>
                  <span className="text-muted-foreground">
                    v{record.version} | Category: {record.category}
                  </span>
                  {record.isConfidential && (
                    <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                      Confidential
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setEditing((v) => !v)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                    >
                      <Edit3 className="size-3.5" />
                      {editing ? "Cancel Edit" : "Edit"}
                    </button>
                  )}
                  {section.id === "official_documents" && (
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthedFile(
                          `/api/office-data/documents/${encodeURIComponent(record.id)}/download`,
                          token,
                          String(record.originalFilename || "document"),
                        ).catch((err) =>
                          setError(
                            err instanceof Error
                              ? err.message
                              : "Download failed",
                          ),
                        )
                      }
                      className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                    >
                      <Download className="size-3.5" />
                      Download Original
                    </button>
                  )}
                  {canArchive && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleArchiveToggle()}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                    >
                      {record.isArchived ? (
                        <>
                          <RotateCcw className="size-3.5" />
                          Restore
                        </>
                      ) : (
                        <>
                          <Archive className="size-3.5" />
                          Archive
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Open Conflicts Section */}
              {conflicts.filter((c) => c.status === "open").length > 0 && (
                <div className="space-y-3 rounded-xl border border-rose-500/40 bg-rose-500/5 p-4">
                  <div className="flex items-center gap-2 font-semibold text-rose-700 dark:text-rose-300">
                    <ShieldAlert className="size-4" />
                    Open Data Conflicts Requiring Human Resolution
                  </div>
                  {conflicts
                    .filter((c) => c.status === "open")
                    .map((conflict) => {
                      const cId = String(conflict.id);
                      const fields = Array.isArray(conflict.conflicting_fields)
                        ? (conflict.conflicting_fields as Array<{
                            field: string;
                            label: string;
                            existingValue: unknown;
                            incomingValue: unknown;
                          }>)
                        : [];
                      return (
                        <div
                          key={cId}
                          className="space-y-2 rounded-lg border bg-background p-3"
                        >
                          <table className="w-full text-left text-[11px]">
                            <thead>
                              <tr className="border-b text-muted-foreground">
                                <th className="py-1">Field</th>
                                <th className="py-1">Existing Value</th>
                                <th className="py-1">Incoming Source Value</th>
                              </tr>
                            </thead>
                            <tbody>
                              {fields.map((cf) => (
                                <tr key={cf.field} className="border-b last:border-0">
                                  <td className="py-1.5 font-medium">{cf.label}</td>
                                  <td className="py-1.5">
                                    {String(cf.existingValue ?? "—")}
                                  </td>
                                  <td className="py-1.5 font-medium text-primary">
                                    {String(cf.incomingValue ?? "—")}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={conflictReasons[cId] || ""}
                              onChange={(e) =>
                                setConflictReasons((prev) => ({
                                  ...prev,
                                  [cId]: e.target.value,
                                }))
                              }
                              placeholder="Mandatory reason for resolution (e.g., Verified against latest GO)"
                              className="h-8 flex-1 rounded-lg border bg-background px-2.5 text-xs"
                            />
                            {canVerify && (
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void handleResolveConflict(
                                      cId,
                                      "keep_existing",
                                    )
                                  }
                                  className="h-8 rounded-lg border px-2.5 text-xs font-medium hover:bg-muted"
                                >
                                  Keep Existing
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void handleResolveConflict(
                                      cId,
                                      "accept_incoming",
                                    )
                                  }
                                  className="h-8 rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                                >
                                  Accept Incoming
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}

              {/* Structured Fields View or Edit */}
              <div className="rounded-xl border bg-card p-4 space-y-3">
                <h4 className="font-semibold text-sm">Structured Fields</h4>
                {editing ? (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {section.fields
                        .filter(
                          (f) =>
                            !f.categories ||
                            f.categories.length === 0 ||
                            f.categories.includes(record.category),
                        )
                        .map((f) => {
                          const v = draftValues[f.key];
                          return (
                            <div key={f.key}>
                              <label className="mb-1 block text-[11px] text-muted-foreground">
                                {f.label}
                              </label>
                              {f.type === "select" && f.options?.length ? (
                                <select
                                  value={v == null ? "" : String(v)}
                                  onChange={(e) =>
                                    setDraftValues((prev) => ({
                                      ...prev,
                                      [f.key]: e.target.value,
                                    }))
                                  }
                                  className="h-8 w-full rounded-lg border bg-background px-2 text-xs"
                                >
                                  <option value="">Select</option>
                                  {f.options.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              ) : f.type === "textarea" ? (
                                <textarea
                                  rows={2}
                                  value={v == null ? "" : String(v)}
                                  onChange={(e) =>
                                    setDraftValues((prev) => ({
                                      ...prev,
                                      [f.key]: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded-lg border bg-background p-2 text-xs"
                                />
                              ) : (
                                <input
                                  type={f.type === "date" ? "date" : "text"}
                                  value={v == null ? "" : String(v)}
                                  onChange={(e) =>
                                    setDraftValues((prev) => ({
                                      ...prev,
                                      [f.key]: e.target.value,
                                    }))
                                  }
                                  className="h-8 w-full rounded-lg border bg-background px-2 text-xs"
                                />
                              )}
                            </div>
                          );
                        })}
                    </div>
                    <input
                      type="text"
                      value={changeSummary}
                      onChange={(e) => setChangeSummary(e.target.value)}
                      placeholder="Change summary for version audit log"
                      className="h-8 w-full rounded-lg border bg-background px-2.5 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        className="h-8 rounded-lg border px-3 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveEdit()}
                        className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground"
                      >
                        {saving ? "Saving…" : "Save Changes"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {section.fields
                      .filter(
                        (f) =>
                          !f.categories ||
                          f.categories.length === 0 ||
                          f.categories.includes(record.category),
                      )
                      .map((f) => {
                        const raw = record[f.key];
                        const display =
                          f.isMonetary
                            ? formatInrDisplay(raw)
                            : raw === null || raw === undefined || raw === ""
                              ? "—"
                              : Array.isArray(raw)
                                ? raw.join(", ") || "—"
                                : String(raw);
                        return (
                          <div key={f.key} className="border-b pb-1.5">
                            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                              {f.label}
                            </p>
                            <p className="mt-0.5 font-medium break-words">
                              {display}
                            </p>
                          </div>
                        );
                      })}
                    {Array.isArray(record.coveredVillages) &&
                      record.coveredVillages.length > 0 && (
                        <div className="sm:col-span-2 border-b pb-1.5">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            Covered Villages (Multi-Village Project)
                          </p>
                          <p className="mt-0.5 font-medium">
                            {(record.coveredVillages as string[]).join(", ")}
                          </p>
                        </div>
                      )}
                  </div>
                )}
              </div>

              {/* Verification Actions */}
              {!record.isArchived && (canVerify || record.verificationStatus === "draft") && (
                <div className="rounded-xl border bg-card p-4 space-y-2">
                  <h4 className="font-semibold text-sm">
                    Verification Workflow
                  </h4>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={verifyNotes}
                      onChange={(e) => setVerifyNotes(e.target.value)}
                      placeholder="Verification / rejection remarks (optional)"
                      className="h-8 flex-1 rounded-lg border bg-background px-2.5 text-xs"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {record.verificationStatus === "draft" && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleVerifyAction("submit")}
                          className="h-8 rounded-lg border px-3 text-xs font-medium hover:bg-muted"
                        >
                          Submit for Verification
                        </button>
                      )}
                      {canVerify &&
                        record.verificationStatus !== "verified" &&
                        record.verificationStatus !== "conflict_detected" && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleVerifyAction("verify")}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="size-3.5" />
                            Verify Record
                          </button>
                        )}
                      {canVerify && record.verificationStatus !== "rejected" && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleVerifyAction("reject")}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-destructive/40 px-3 text-xs font-medium text-destructive hover:bg-destructive/10"
                        >
                          <XCircle className="size-3.5" />
                          Reject
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Source Traceability */}
              <div className="rounded-xl border bg-card p-4 space-y-2">
                <h4 className="font-semibold text-sm">
                  Source Evidence & Traceability ({sources.length})
                </h4>
                {sources.length === 0 ? (
                  <p className="text-muted-foreground">
                    No external source document linked.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {sources.map((src) => (
                      <div
                        key={String(src.id)}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 p-2.5"
                      >
                        <div>
                          <p className="font-medium">
                            {String(src.source_type || "").toUpperCase()} —{" "}
                            {String(
                              src.document_title ||
                                src.original_filename ||
                                "Manual Entry",
                            )}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {src.worksheet_name
                              ? `Sheet: ${src.worksheet_name} | Row: ${src.excel_row_number}`
                              : src.pdf_page_number
                                ? `Page: ${src.pdf_page_number}`
                                : ""}{" "}
                            | Authority: {String(src.source_authority || "—")} |
                            By: {String(src.recorded_by || "—")}
                          </p>
                        </div>
                        {Boolean(src.source_document_id) && (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthedFile(
                                `/api/office-data/documents/${encodeURIComponent(String(src.source_document_id))}/download`,
                                token,
                                String(src.document_filename || "source"),
                              ).catch((err) =>
                                setError(
                                  err instanceof Error
                                    ? err.message
                                    : "Download failed",
                                ),
                              )
                            }
                            className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                          >
                            <Download className="size-3" />
                            Source File
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Version History & Verification Logs */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border bg-card p-4 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <History className="size-4 text-primary" />
                    Version History ({versions.length})
                  </div>
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {versions.map((v) => (
                      <div key={String(v.id)} className="border-b pb-1.5 text-[11px]">
                        <p className="font-medium">
                          v{String(v.version_number)} —{" "}
                          {String(v.change_summary || "Snapshot")}
                        </p>
                        <p className="text-muted-foreground">
                          {String(v.changed_by)} •{" "}
                          {new Date(String(v.created_at)).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border bg-card p-4 space-y-2">
                  <div className="font-semibold">
                    Verification Audit Trail ({logs.length})
                  </div>
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {logs.map((l) => (
                      <div key={String(l.id)} className="border-b pb-1.5 text-[11px]">
                        <p className="font-medium">
                          {String(l.action)}: {String(l.from_status || "new")} →{" "}
                          {String(l.to_status)}
                        </p>
                        {Boolean(l.notes) && (
                          <p className="text-muted-foreground">{String(l.notes)}</p>
                        )}
                        <p className="text-muted-foreground">
                          {String(l.actor_email)} •{" "}
                          {new Date(String(l.created_at)).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
