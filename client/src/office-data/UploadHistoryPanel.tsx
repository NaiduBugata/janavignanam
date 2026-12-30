import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { usePermissions } from "@/iam/PermissionsContext";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import type { UploadBatchHistoryItem } from "./officeDataTypes";

interface UploadHistoryPanelProps {
  token: string;
  refreshSignal: number;
  onRetried: () => void;
}

export function UploadHistoryPanel({
  token,
  refreshSignal,
  onRetried,
}: UploadHistoryPanelProps) {
  const { hasPermission } = usePermissions();
  const canUpload = hasPermission("office_data.upload");
  const canExport = hasPermission("office_data.export");

  const [rows, setRows] = useState<UploadBatchHistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [sectionFilter, setSectionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retryingId, setRetryingId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await officeDataApi.getUploadHistory(token, {
        page,
        limit: 20,
        section: sectionFilter || undefined,
      });
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load upload history",
      );
    } finally {
      setLoading(false);
    }
  }, [token, page, sectionFilter]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleRetry = async (batchId: string) => {
    setRetryingId(batchId);
    setError("");
    setNotice("");
    try {
      const res = await officeDataApi.retryBatch(token, batchId);
      setNotice(
        `Idempotent retry completed (${res.processingStatus}): ${res.imported} new rows imported.`,
      );
      await load();
      onRetried();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div>
          <h3 className="font-display text-base font-semibold">
            Upload History & Batch Audit
          </h3>
          <p className="text-xs text-muted-foreground">
            Track every uploaded workbook batch, inspect source files, export
            failed rows, and safely retry failed processing idempotently.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={sectionFilter}
            onChange={(e) => {
              setSectionFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border bg-background px-2.5 text-xs"
          >
            <option value="">All Sections</option>
            <option value="constituency_location">Constituency & Location</option>
            <option value="representatives_officials">
              Representatives & Officials
            </option>
            <option value="welfare_financial">Welfare & Financial</option>
            <option value="development_projects">Development & Projects</option>
            <option value="mp_activities">MP Office Activities</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs hover:bg-muted"
          >
            <RefreshCw className="size-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-muted/50 text-muted-foreground">
            <tr>
              <th className="p-3">Batch / File</th>
              <th className="p-3">Section / Category</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Total</th>
              <th className="p-3 text-right">Imported</th>
              <th className="p-3 text-right">Dup</th>
              <th className="p-3 text-right">Conflict</th>
              <th className="p-3 text-right">Failed</th>
              <th className="p-3">Uploaded By</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={10} className="p-6 text-center text-muted-foreground">
                  Loading upload batches…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={10} className="p-6 text-center text-muted-foreground">
                  No upload batches recorded yet.
                </td>
              </tr>
            ) : (
              rows.map((b) => (
                <tr key={b.id} className="border-b last:border-0 hover:bg-muted/20">
                  <td className="p-3">
                    <p className="font-medium">{b.filename}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {b.file_type.toUpperCase()} • {b.id.slice(0, 8)} •{" "}
                      {new Date(b.created_at).toLocaleString()}
                    </p>
                  </td>
                  <td className="p-3">
                    <p>{b.section}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {b.category}
                    </p>
                  </td>
                  <td className="p-3">
                    <span className="rounded-full border px-2 py-0.5 text-[11px]">
                      {b.processing_status}
                    </span>
                  </td>
                  <td className="p-3 text-right tabular-nums">{b.total_records}</td>
                  <td className="p-3 text-right tabular-nums font-medium text-emerald-600 dark:text-emerald-400">
                    {b.imported_records}
                  </td>
                  <td className="p-3 text-right tabular-nums">{b.duplicate_records}</td>
                  <td className="p-3 text-right tabular-nums text-rose-600 dark:text-rose-400">
                    {b.conflict_records}
                  </td>
                  <td className="p-3 text-right tabular-nums text-destructive">
                    {b.failed_records}
                  </td>
                  <td className="p-3 text-[11px]">{b.uploaded_by}</td>
                  <td className="p-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      {b.source_document_id && (
                        <button
                          type="button"
                          onClick={() =>
                            void downloadAuthedFile(
                              `/api/office-data/documents/${encodeURIComponent(b.source_document_id!)}/download`,
                              token,
                              b.filename,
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
                          Source
                        </button>
                      )}
                      {canExport && b.failed_records > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void downloadAuthedFile(
                              `/api/office-data/uploads/history/${encodeURIComponent(b.id)}/failed-rows?format=xlsx`,
                              token,
                              `${b.filename}_failed_rows.xlsx`,
                            ).catch((err) =>
                              setError(
                                err instanceof Error
                                  ? err.message
                                  : "Failed-row export error",
                              ),
                            )
                          }
                          className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                        >
                          <Download className="size-3" />
                          Errors
                        </button>
                      )}
                      {canUpload && b.processing_status !== "cancelled" && (
                        <button
                          type="button"
                          disabled={retryingId === b.id}
                          onClick={() => void handleRetry(b.id)}
                          className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted disabled:opacity-50"
                        >
                          <RefreshCw className="size-3" />
                          {retryingId === b.id ? "Retrying…" : "Retry"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Total batches: {total}</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border px-2.5 py-1 disabled:opacity-50"
          >
            Previous
          </button>
          <span className="py-1">Page {page}</span>
          <button
            type="button"
            disabled={page * 20 >= total}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border px-2.5 py-1 disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
