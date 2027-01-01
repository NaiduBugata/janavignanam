import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { usePermissions } from "@/iam/PermissionsContext";
import { DocumentDetailModal } from "./DocumentDetailModal";
import { GeoCascadeFilter } from "./GeoCascadeFilter";
import { UploadHistoryPanel } from "./UploadHistoryPanel";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import { getOrFetchCatalogSummary } from "./officeDataCache";
import {
  classificationBadgeClass,
  emptyGeoFilter,
  formatClassificationLabel,
  formatFileSize,
  formatProcessingLabel,
  processingBadgeClass,
  type GeoFilterValue,
  type OfficeDataCatalog,
  type OfficeDocumentItem,
  type OfficeSectionId,
} from "./officeDataTypes";

interface UploadedDocumentsPanelProps {
  token: string;
  catalog?: OfficeDataCatalog | null;
  sectionId?: OfficeSectionId;
  adminMode?: boolean;
  refreshSignal?: number;
  onMutated?: () => void;
}

const inputCls =
  "h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25";

export function UploadedDocumentsPanel({
  token,
  catalog: catalogProp,
  sectionId,
  adminMode = false,
  refreshSignal = 0,
  onMutated,
}: UploadedDocumentsPanelProps) {
  const { hasPermission, hasAnyPermission, user } = usePermissions();
  const canUpdate = hasPermission("office_data.update");
  const canUpload = hasPermission("office_data.upload");
  const canDelete = hasAnyPermission([
    "office_data.documents.delete",
    "office_data.archive",
  ]);
  const canRestore =
    Boolean(user?.isSuperAdmin) ||
    hasAnyPermission(["office_data.documents.restore", "office_data.archive"]);

  const [fetchedCatalog, setFetchedCatalog] = useState<OfficeDataCatalog | null>(
    null,
  );
  const catalog = catalogProp || fetchedCatalog;

  const [scopeAllSections, setScopeAllSections] = useState(
    adminMode || !sectionId,
  );
  const [sectionFilter, setSectionFilter] = useState<string>(
    adminMode ? "all" : sectionId || "all",
  );
  const [categoryFilter, setCategoryFilter] = useState("");
  const [fileTypeFilter, setFileTypeFilter] = useState("");
  const [processingFilter, setProcessingFilter] = useState("");
  const [q, setQ] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [uploadedByFilter, setUploadedByFilter] = useState("");
  const [workspaceFilter, setWorkspaceFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [deletedView, setDeletedView] = useState<"active" | "deleted" | "all">(
    "active",
  );
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<OfficeDocumentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [uploaders, setUploaders] = useState<string[]>([]);
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const [modalDocId, setModalDocId] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<"view" | "update" | "versions">(
    "view",
  );
  const [confirmDeleteDoc, setConfirmDeleteDoc] =
    useState<OfficeDocumentItem | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!adminMode && sectionId && !scopeAllSections) {
      setSectionFilter(sectionId);
    } else if (!adminMode && scopeAllSections) {
      setSectionFilter("all");
    }
    setCategoryFilter("");
    setPage(1);
  }, [sectionId, scopeAllSections, adminMode]);

  useEffect(() => {
    if (catalogProp) return;
    let cancelled = false;
    getOrFetchCatalogSummary(token, () =>
      officeDataApi.getCatalog(token, "summary"),
    )
      .then((res) => {
        if (!cancelled) setFetchedCatalog(res);
      })
      .catch(() => {
        // catalog optional for table listing
      });
    return () => {
      cancelled = true;
    };
  }, [token, catalogProp]);

  const abortRef = useRef<AbortController | null>(null);

  const loadDocuments = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError("");
    try {
      const effectiveSection = adminMode
        ? sectionFilter || "all"
        : scopeAllSections
          ? "all"
          : sectionId || "all";
      const res = await officeDataApi.listDocuments(
        token,
        {
          section: effectiveSection,
          category: categoryFilter || undefined,
          fileType: fileTypeFilter || undefined,
          processingStatus: processingFilter || undefined,
          q: q.trim() || undefined,
          state: geo.state || undefined,
          district: geo.district || undefined,
          parliamentaryConstituency: geo.parliamentaryConstituency || undefined,
          assemblyConstituency: geo.assemblyConstituency || undefined,
          mandalOrMunicipality: geo.mandalOrMunicipality || undefined,
          villageOrGp: geo.villageOrGp || undefined,
          wardOrSecretariat: geo.wardOrSecretariat || undefined,
          uploadedBy: uploadedByFilter.trim() || undefined,
          workspaceId: workspaceFilter || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          includeDeleted: canRestore && deletedView === "all",
          onlyDeleted: canRestore && deletedView === "deleted",
          page,
          limit: 20,
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      setRows(res.rows || []);
      setTotal(res.total || 0);
      setTotalPages(res.totalPages || 1);
      setUploaders(res.uploaders || []);
      setWorkspaces(res.workspaces || []);
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load uploaded documents.",
      );
    } finally {
      if (!ctrl.signal.aborted) {
        setLoading(false);
      }
    }
  }, [
    token,
    adminMode,
    sectionFilter,
    scopeAllSections,
    sectionId,
    categoryFilter,
    fileTypeFilter,
    processingFilter,
    q,
    geo,
    uploadedByFilter,
    workspaceFilter,
    dateFrom,
    dateTo,
    canRestore,
    deletedView,
    page,
  ]);

  useEffect(() => {
    void loadDocuments();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadDocuments, refreshSignal]);

  const availableCategories = useMemo(() => {
    if (!catalog) return [];
    const targetSec = adminMode
      ? sectionFilter
      : scopeAllSections
        ? "all"
        : sectionId;
    if (!targetSec || targetSec === "all") {
      return catalog.sections.flatMap((s) =>
        s.categories.map((c) => ({ ...c, sectionLabel: s.shortLabel })),
      );
    }
    const sec = catalog.sections.find((s) => s.id === targetSec);
    return (sec?.categories || []).map((c) => ({
      ...c,
      sectionLabel: sec?.shortLabel || "",
    }));
  }, [catalog, adminMode, sectionFilter, scopeAllSections, sectionId]);

  const handleReset = () => {
    setCategoryFilter("");
    setFileTypeFilter("");
    setProcessingFilter("");
    setQ("");
    setGeo({ ...emptyGeoFilter });
    setUploadedByFilter("");
    setWorkspaceFilter("");
    setDateFrom("");
    setDateTo("");
    setDeletedView("active");
    if (adminMode) setSectionFilter("all");
    setPage(1);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteDoc) return;
    setDeleting(true);
    setError("");
    try {
      await officeDataApi.deleteDocument(
        token,
        confirmDeleteDoc.id,
        deleteReason,
      );
      setNotice(`Removed "${confirmDeleteDoc.title}" from active documents.`);
      setConfirmDeleteDoc(null);
      setDeleteReason("");
      await loadDocuments();
      onMutated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete document.",
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleRestore = async (doc: OfficeDocumentItem) => {
    setError("");
    try {
      await officeDataApi.restoreDocument(
        token,
        doc.id,
        "Restored by administrator",
      );
      setNotice(`Restored "${doc.title}" cleanly.`);
      await loadDocuments();
      onMutated?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to restore document.",
      );
    }
  };

  const sectionLabelFor = (secId?: string) =>
    catalog?.sections.find((s) => s.id === secId)?.shortLabel ||
    secId ||
    "Official Documents";

  const categoryLabelFor = (catId?: string | null) => {
    if (!catId) return "—";
    for (const s of catalog?.sections || []) {
      const found = s.categories.find((c) => c.id === catId);
      if (found) return found.label;
    }
    return catId.replace(/_/g, " ");
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              {adminMode
                ? "Office Data Documents (Synchronized with Upload Portal)"
                : "Uploaded Documents"}
            </h3>
            <p className="text-xs text-slate-500">
              {total} document{total === 1 ? "" : "s"} found in persistent repository.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!adminMode && sectionId && (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setScopeAllSections(false)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    !scopeAllSections
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  This Section
                </button>
                <button
                  type="button"
                  onClick={() => setScopeAllSections(true)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    scopeAllSections
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  All Sections
                </button>
              </div>
            )}
            {!adminMode && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
                  showHistory
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <History className="size-3.5" />
                {showHistory ? "Hide History" : "Upload History"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadDocuments()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="size-3.5" />
              Reset
            </button>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Search title, filename, text, remarks…"
              className={`${inputCls} pl-8`}
            />
          </div>

          {adminMode && (
            <select
              value={sectionFilter}
              onChange={(e) => {
                setSectionFilter(e.target.value);
                setCategoryFilter("");
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="all">All 6 Sections</option>
              {(catalog?.sections || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          )}

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className={inputCls}
          >
            <option value="">All categories</option>
            {availableCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            value={fileTypeFilter}
            onChange={(e) => {
              setFileTypeFilter(e.target.value);
              setPage(1);
            }}
            className={inputCls}
          >
            <option value="">All file types</option>
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="xls">Excel (.xls)</option>
            <option value="csv">CSV</option>
            <option value="pdf">PDF</option>
            <option value="docx">Word (.docx)</option>
            <option value="doc">Word (.doc)</option>
            <option value="image">Image (JPG / PNG)</option>
          </select>

          {adminMode && (
            <select
              value={processingFilter}
              onChange={(e) => {
                setProcessingFilter(e.target.value);
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="">All processing statuses</option>
              <option value="uploaded">Uploaded</option>
              <option value="processing">Processing</option>
              <option value="extraction_completed">Extraction completed</option>
              <option value="review_required">Review required</option>
              <option value="extraction_failed">Extraction failed</option>
            </select>
          )}

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            title="Uploaded from date"
            className={inputCls}
          />

          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            title="Uploaded to date"
            className={inputCls}
          />

          {(adminMode || uploaders.length > 0) && (
            <select
              value={uploadedByFilter}
              onChange={(e) => {
                setUploadedByFilter(e.target.value);
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="">All uploaders</option>
              {uploaders.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          )}

          {adminMode && user?.isSuperAdmin && workspaces.length > 0 && (
            <select
              value={workspaceFilter}
              onChange={(e) => {
                setWorkspaceFilter(e.target.value);
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="">Current Workspace ({user.workspaceId})</option>
              <option value="all">All Workspaces</option>
              {workspaces.map((w) => (
                <option key={w} value={w}>
                  Workspace: {w}
                </option>
              ))}
            </select>
          )}

          {canRestore && (
            <select
              value={deletedView}
              onChange={(e) => {
                setDeletedView(e.target.value as "active" | "deleted" | "all");
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="active">Active documents only</option>
              <option value="deleted">Deleted documents (for restore)</option>
              <option value="all">Active + Deleted documents</option>
            </select>
          )}
        </div>

        {catalog && (
          <GeoCascadeFilter
            token={token}
            geography={catalog.geography}
            value={geo}
            mode="filter"
            onChange={(next) => {
              setGeo(next);
              setPage(1);
            }}
          />
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {confirmDeleteDoc && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-3">
          <p className="text-xs font-semibold text-rose-900">
            Delete Document: {confirmDeleteDoc.title}
          </p>
          <p className="text-xs text-rose-800">
            This performs a safe soft-delete: the document is removed from active lists and future reports while preserving audit history so an administrator can restore it.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Optional deletion reason"
              className={`${inputCls} max-w-sm`}
            />
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex h-9 items-center rounded-lg bg-rose-700 px-3.5 text-xs font-medium text-white hover:bg-rose-800 disabled:opacity-50"
            >
              {deleting ? "Deleting…" : "Confirm Delete"}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteDoc(null);
                setDeleteReason("");
              }}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {showHistory ? (
        <UploadHistoryPanel
          token={token}
          refreshSignal={refreshSignal}
          onRetried={() => {
            void loadDocuments();
            onMutated?.();
          }}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Loading uploaded documents…
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No uploaded documents match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Document Name</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Location</th>
                  <th className="px-3 py-2.5">Uploaded</th>
                  {adminMode && <th className="px-3 py-2.5">Status</th>}
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((doc) => {
                  const geoLabel =
                    [
                      doc.assemblyConstituency,
                      doc.mandalOrMunicipality,
                      doc.villageOrGp,
                      doc.geographicalScope,
                    ]
                      .filter(Boolean)
                      .join(" / ") ||
                    (doc.locationAssignmentStatus === "parliamentary_wide"
                      ? "Entire Parliamentary Constituency"
                      : "Unassigned");
                  return (
                    <tr
                      key={doc.id}
                      className={
                        doc.isDeleted ? "bg-rose-50/40" : "hover:bg-slate-50"
                      }
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-start gap-2">
                          <FileText className="mt-0.5 size-4 shrink-0 text-[#1e3a5f]" />
                          <div className="min-w-0">
                            <p className="max-w-[240px] truncate font-medium text-slate-900">
                              {doc.title}
                            </p>
                            <p className="max-w-[240px] truncate text-[11px] text-slate-500">
                              {doc.originalFilename} · {doc.fileType?.toUpperCase()} ·{" "}
                              {formatFileSize(doc.fileSize)} · v{doc.documentVersion}
                              {doc.isDeleted ? " · Deleted" : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-slate-800">
                          {categoryLabelFor(
                            doc.targetCategory || doc.documentCategory,
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {sectionLabelFor(doc.targetSection || doc.section)}
                        </p>
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2.5 text-slate-700">
                        {geoLabel}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                        {doc.uploadedAt
                          ? new Date(doc.uploadedAt).toLocaleDateString()
                          : "—"}
                      </td>
                      {adminMode && (
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${processingBadgeClass(doc.processingStatus)}`}
                            >
                              {formatProcessingLabel(doc.processingStatus)}
                            </span>
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${classificationBadgeClass(doc.classificationStatus)}`}
                            >
                              {formatClassificationLabel(doc.classificationStatus)}
                            </span>
                          </div>
                        </td>
                      )}
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="View / Preview"
                            onClick={() => {
                              setModalDocId(doc.id);
                              setModalMode("view");
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Eye className="size-3" />
                            View
                          </button>
                          {canUpdate && !doc.isDeleted && (
                            <button
                              type="button"
                              title="Update / Replace"
                              onClick={() => {
                                setModalDocId(doc.id);
                                setModalMode("update");
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Edit3 className="size-3" />
                              Update
                            </button>
                          )}
                          <button
                            type="button"
                            title="Download original"
                            onClick={() =>
                              void downloadAuthedFile(
                                `/api/office-data/documents/${encodeURIComponent(doc.id)}/download`,
                                token,
                                doc.originalFilename || `${doc.title}.${doc.fileType}`,
                              )
                            }
                            className="inline-flex h-7 items-center rounded border border-slate-200 bg-white px-2 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <Download className="size-3" />
                          </button>
                          {doc.isDeleted && canRestore ? (
                            <button
                              type="button"
                              title="Restore document"
                              onClick={() => void handleRestore(doc)}
                              className="inline-flex h-7 items-center gap-1 rounded bg-emerald-700 px-2 text-[11px] font-medium text-white hover:bg-emerald-800"
                            >
                              <RotateCcw className="size-3" />
                              Restore
                            </button>
                          ) : canDelete && !doc.isDeleted ? (
                            <button
                              type="button"
                              title="Delete document"
                              onClick={() => setConfirmDeleteDoc(doc)}
                              className="inline-flex h-7 items-center rounded border border-rose-200 bg-rose-50 px-2 text-[11px] text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
        </div>
      )}

      {modalDocId && catalog && (
        <DocumentDetailModal
          token={token}
          documentId={modalDocId}
          initialMode={modalMode}
          catalog={catalog}
          canUpdate={canUpdate}
          canUpload={canUpload}
          canDelete={canDelete}
          canRestore={canRestore}
          onClose={() => setModalDocId(null)}
          onMutated={() => {
            void loadDocuments();
            onMutated?.();
          }}
        />
      )}
    </div>
  );
}
