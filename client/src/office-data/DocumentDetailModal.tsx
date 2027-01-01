import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  ALL_VILLAGES_VALUE,
  ENTIRE_AC_VALUE,
  ENTIRE_PC_VALUE,
  GeoCascadeFilter,
  validateMandatoryGeoSelection,
} from "./GeoCascadeFilter";
import {
  downloadAuthedFile,
  fetchAuthedBlobUrl,
  officeDataApi,
} from "./officeDataApi";
import {
  classificationBadgeClass,
  emptyGeoFilter,
  formatClassificationLabel,
  formatFileSize,
  formatProcessingLabel,
  processingBadgeClass,
  type DocumentPreviewResponse,
  type GeoFilterValue,
  type OfficeDataCatalog,
  type OfficeSectionId,
} from "./officeDataTypes";

interface DocumentDetailModalProps {
  token: string;
  documentId: string;
  initialMode?: "view" | "update" | "versions";
  catalog: OfficeDataCatalog;
  canUpdate: boolean;
  canUpload: boolean;
  canDelete: boolean;
  canRestore: boolean;
  onClose: () => void;
  onMutated: () => void;
}

const inputCls =
  "h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25";

export function DocumentDetailModal({
  token,
  documentId,
  initialMode = "view",
  catalog,
  canUpdate,
  canUpload,
  canDelete,
  canRestore,
  onClose,
  onMutated,
}: DocumentDetailModalProps) {
  const [tab, setTab] = useState<"view" | "update" | "versions">(initialMode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<DocumentPreviewResponse | null>(null);

  // Excel preview selectors
  const [sheetIdx, setSheetIdx] = useState(0);
  const [viewModeExcel, setViewModeExcel] = useState<"full" | "tables">("full");

  // Inline binary preview (PDF / Image)
  const [inlinePreviewUrl, setInlinePreviewUrl] = useState<string | null>(null);
  const [inlineLoading, setInlineLoading] = useState(false);

  // Editable metadata state
  const [title, setTitle] = useState("");
  const [targetSection, setTargetSection] =
    useState<OfficeSectionId>("official_documents");
  const [targetCategory, setTargetCategory] = useState("");
  const [issuingDepartment, setIssuingDepartment] = useState("");
  const [issuingAuthority, setIssuingAuthority] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geographicalScope, setGeographicalScope] = useState("");
  const [reportingPeriodStart, setReportingPeriodStart] = useState("");
  const [reportingPeriodEnd, setReportingPeriodEnd] = useState("");
  const [documentSummary, setDocumentSummary] = useState("");
  const [confidentiality, setConfidentiality] = useState("internal");
  const [extractedText, setExtractedText] = useState("");
  const [processingStatus, setProcessingStatus] = useState("uploaded");
  const [changeSummary, setChangeSummary] = useState("");
  const [saving, setSaving] = useState(false);

  // Replace file state
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replacementFile, setReplacementFile] = useState<File | null>(null);
  const [replaceNotes, setReplaceNotes] = useState("");
  const [replacing, setReplacing] = useState(false);

  // Delete confirmation state
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);

  const fixedState =
    catalog.geography.fixedScope?.state || "Andhra Pradesh";
  const fixedPc =
    catalog.geography.fixedScope?.parliamentaryConstituency || "Narasaraopet";

  const hydrateFromDetail = useCallback((data: DocumentPreviewResponse) => {
    setDetail(data);
    const d = data.document;
    setTitle(d.title || "");
    const sec = (d.targetSection || d.section || "official_documents") as OfficeSectionId;
    setTargetSection(sec);
    setTargetCategory(d.targetCategory || d.documentCategory || "");
    setIssuingDepartment(d.issuingDepartment || "");
    setIssuingAuthority(d.issuingAuthority || "");
    setGeo({
      state: d.state || fixedState,
      district: d.district || "",
      parliamentaryConstituency: d.parliamentaryConstituency || fixedPc,
      assemblyConstituency:
        d.assemblyConstituency ||
        (d.locationAssignmentStatus === "parliamentary_wide" ? ENTIRE_PC_VALUE : ""),
      mandalOrMunicipality: d.mandalOrMunicipality || "",
      villageOrGp: d.villageOrGp || "",
      wardOrSecretariat: d.wardOrSecretariat || "",
    });
    setGeoError(null);
    setGeographicalScope(d.geographicalScope || "");
    setReportingPeriodStart(d.reportingPeriodStart || "");
    setReportingPeriodEnd(d.reportingPeriodEnd || "");
    setDocumentSummary(d.documentSummary || "");
    setConfidentiality(d.confidentiality || "internal");
    setExtractedText(d.extractedText || "");
    setProcessingStatus(d.processingStatus || "uploaded");
    setSheetIdx(0);
  }, [fixedPc, fixedState]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    officeDataApi
      .getDocumentPreview(token, documentId)
      .then((res) => {
        if (!cancelled) hydrateFromDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load document preview.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, documentId, hydrateFromDetail]);

  // Load inline authenticated PDF/image preview blob when needed
  const previewFileType = (detail?.document.fileType || "").toLowerCase();
  const previewDocVersion = detail?.document.documentVersion ?? 0;

  useEffect(() => {
    if (!previewDocVersion || (previewFileType !== "pdf" && previewFileType !== "image")) {
      return;
    }
    let revokedUrl: string | null = null;
    let cancelled = false;
    setInlineLoading(true);
    fetchAuthedBlobUrl(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/inline`,
      token,
    )
      .then((res) => {
        if (cancelled) {
          URL.revokeObjectURL(res.url);
          return;
        }
        revokedUrl = res.url;
        setInlinePreviewUrl(res.url);
      })
      .catch(() => {
        if (!cancelled) setInlinePreviewUrl(null);
      })
      .finally(() => {
        if (!cancelled) setInlineLoading(false);
      });
    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [token, documentId, previewFileType, previewDocVersion]);

  const activeSectionDef =
    catalog.sections.find((s) => s.id === targetSection) || catalog.sections[0];

  const handleSaveUpdate = async () => {
    if (!detail) return;
    setError("");
    setNotice("");
    setGeoError(null);
    const geoMsg = validateMandatoryGeoSelection(geo);
    if (geoMsg) {
      setGeoError(geoMsg);
      setError(geoMsg);
      return;
    }

    const derivedScope =
      geo.assemblyConstituency === ENTIRE_PC_VALUE
        ? ENTIRE_PC_VALUE
        : geo.mandalOrMunicipality === ENTIRE_AC_VALUE
          ? `${geo.assemblyConstituency} (${ENTIRE_AC_VALUE})`
          : geo.villageOrGp === ALL_VILLAGES_VALUE
            ? `${geo.assemblyConstituency} / ${geo.mandalOrMunicipality} (${ALL_VILLAGES_VALUE})`
            : geographicalScope.trim() || null;

    setSaving(true);
    try {
      const updated = await officeDataApi.updateDocument(token, documentId, {
        title: title.trim() || detail.document.title,
        targetSection,
        targetCategory:
          targetCategory || activeSectionDef.categories[0]?.id || undefined,
        issuingDepartment: issuingDepartment.trim() || null,
        issuingAuthority: issuingAuthority.trim() || null,
        state: catalog.geography.fixedScope?.state || "Andhra Pradesh",
        district: geo.district || null,
        parliamentaryConstituency:
          catalog.geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
        assemblyConstituency: geo.assemblyConstituency || null,
        mandalOrMunicipality: geo.mandalOrMunicipality || null,
        villageOrGp: geo.villageOrGp || null,
        wardOrSecretariat: geo.wardOrSecretariat || null,
        geographicalScope: derivedScope,
        strictGeo: true,
        reportingPeriodStart: reportingPeriodStart || null,
        reportingPeriodEnd: reportingPeriodEnd || null,
        documentSummary: documentSummary.trim() || null,
        confidentiality,
        extractedText: extractedText || null,
        processingStatus,
        changeSummary: changeSummary.trim() || "Updated document details",
      });
      hydrateFromDetail(updated);
      setChangeSummary("");
      setNotice("Changes saved successfully.");
      onMutated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update document.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReplaceFile = async () => {
    if (!replacementFile) return;
    setReplacing(true);
    setError("");
    setNotice("");
    try {
      const updated = await officeDataApi.replaceDocumentFile(
        token,
        documentId,
        replacementFile,
        replaceNotes,
      );
      hydrateFromDetail(updated);
      setReplacementFile(null);
      setReplaceNotes("");
      setNotice("Changes saved successfully.");
      onMutated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to replace document file.",
      );
    } finally {
      setReplacing(false);
    }
  };

  const handleSoftDelete = async () => {
    setDeleting(true);
    setError("");
    try {
      await officeDataApi.deleteDocument(token, documentId, deleteReason);
      onMutated();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete document.",
      );
      setDeleting(false);
    }
  };

  const handleRestore = async () => {
    setError("");
    setNotice("");
    try {
      const restored = await officeDataApi.restoreDocument(
        token,
        documentId,
        "Restored by administrator",
      );
      hydrateFromDetail(restored);
      setNotice("Document restored to active status.");
      onMutated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to restore document.",
      );
    }
  };

  const doc = detail?.document;
  const activeSheet = detail?.worksheets?.[sheetIdx] || detail?.worksheets?.[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="jv-unified-office flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="size-4 text-[#1e3a5f]" />
              <h3 className="truncate font-display text-base font-semibold text-slate-900">
                {doc?.title || "Document Preview"}
              </h3>
              {doc && (
                <>
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${processingBadgeClass(doc.processingStatus)}`}
                  >
                    {formatProcessingLabel(doc.processingStatus)}
                  </span>
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${classificationBadgeClass(doc.classificationStatus)}`}
                  >
                    {formatClassificationLabel(doc.classificationStatus)}
                  </span>
                </>
              )}
              {doc?.isDeleted && (
                <span className="inline-flex rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-800">
                  Soft Deleted
                </span>
              )}
            </div>
            {doc && (
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {doc.originalFilename} · {doc.fileType?.toUpperCase()} ·{" "}
                {formatFileSize(doc.fileSize)} · v{doc.documentVersion} · Uploaded by{" "}
                {doc.uploadedBy}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close document preview"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setTab("view")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium ${
                tab === "view"
                  ? "bg-[#1e3a5f] text-white"
                  : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              <Eye className="size-3.5" />
              View &amp; Preview
            </button>
            {canUpdate && !doc?.isDeleted && (
              <button
                type="button"
                onClick={() => setTab("update")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium ${
                  tab === "update"
                    ? "bg-[#1e3a5f] text-white"
                    : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                }`}
              >
                <Edit3 className="size-3.5" />
                Update &amp; Replace
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab("versions")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium ${
                tab === "versions"
                  ? "bg-[#1e3a5f] text-white"
                  : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              <History className="size-3.5" />
              Versions ({detail?.fileVersions?.length ? detail.fileVersions.length + 1 : doc?.documentVersion || 1})
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {doc && (
              <button
                type="button"
                onClick={() =>
                  void downloadAuthedFile(
                    `/api/office-data/documents/${encodeURIComponent(doc.id)}/download`,
                    token,
                    doc.originalFilename || `${doc.title}.${doc.fileType}`,
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Download className="size-3.5" />
                Download Original
              </button>
            )}
            {doc?.isDeleted && canRestore ? (
              <button
                type="button"
                onClick={() => void handleRestore()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <RotateCcw className="size-3.5" />
                Restore Document
              </button>
            ) : canDelete && !doc?.isDeleted ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="size-3.5" />
                Delete
              </button>
            ) : null}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <XCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading document details and content preview…
            </div>
          ) : !detail || !doc ? null : (
            <>
              {confirmDeleteOpen && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-3">
                  <p className="text-xs font-semibold text-rose-900">
                    Confirm Soft Deletion
                  </p>
                  <p className="text-xs text-rose-800">
                    This removes &ldquo;{doc.title}&rdquo; from active lists and excludes it from future briefing generation while preserving audit history so an administrator can restore it later.
                  </p>
                  <input
                    type="text"
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    placeholder="Reason for deleting (optional)"
                    className={inputCls}
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleSoftDelete()}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-rose-700 px-3 text-xs font-medium text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      {deleting ? "Deleting…" : "Confirm Delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {tab === "view" && (
                <div className="space-y-4">
                  {/* Metadata Grid */}
                  <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="text-[11px] text-slate-500">Section &amp; Category</p>
                      <p className="font-medium text-slate-900">
                        {catalog.sections.find((s) => s.id === (doc.targetSection || doc.section))?.label || doc.section}{" "}
                        · {(doc.targetCategory || doc.documentCategory || "").replace(/_/g, " ")}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Geographical Scope</p>
                      <p className="font-medium text-slate-900">
                        {[
                          doc.assemblyConstituency,
                          doc.mandalOrMunicipality,
                          doc.villageOrGp,
                          doc.geographicalScope,
                        ]
                          .filter(Boolean)
                          .join(" / ") || "Workspace-wide (unspecified)"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Department / Authority</p>
                      <p className="font-medium text-slate-900">
                        {[doc.issuingDepartment, doc.issuingAuthority]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Reporting Period</p>
                      <p className="font-medium text-slate-900">
                        {doc.reportingPeriodStart || doc.reportingPeriodEnd
                          ? `${doc.reportingPeriodStart || "…"} to ${doc.reportingPeriodEnd || "…"}`
                          : "—"}
                      </p>
                    </div>
                  </div>

                  {doc.documentSummary && (
                    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700">
                      <span className="font-semibold text-slate-900">Description / Remarks: </span>
                      {doc.documentSummary}
                    </div>
                  )}

                  {doc.geoDiscrepancy?.hasDiscrepancy && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
                      <span className="font-semibold">Location Discrepancy Flagged for Admin Review: </span>
                      {doc.geoDiscrepancy.reason}
                    </div>
                  )}

                  {doc.extractionError && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      {doc.extractionError}
                    </div>
                  )}

                  {/* Excel / CSV Preview Table */}
                  {(doc.fileType === "xlsx" || doc.fileType === "xls" || doc.fileType === "csv") && (
                    <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">
                            Spreadsheet Preview ({detail.worksheets.length} worksheet{detail.worksheets.length === 1 ? "" : "s"})
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            Original worksheet names, column headers, extra columns, and row values preserved.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {detail.worksheets.length > 1 && (
                            <select
                              value={sheetIdx}
                              onChange={(e) => setSheetIdx(Number(e.target.value))}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                            >
                              {detail.worksheets.map((ws, idx) => (
                                <option key={ws.name + idx} value={idx}>
                                  {ws.name} ({ws.totalRows} rows)
                                </option>
                              ))}
                            </select>
                          )}
                          {activeSheet && activeSheet.tables.length > 1 && (
                            <select
                              value={viewModeExcel}
                              onChange={(e) =>
                                setViewModeExcel(e.target.value as "full" | "tables")
                              }
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                            >
                              <option value="full">Full Sheet View</option>
                              <option value="tables">
                                Detected Tables ({activeSheet.tables.length})
                              </option>
                            </select>
                          )}
                        </div>
                      </div>

                      {!activeSheet || activeSheet.rows.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No table rows available to preview in-browser. You can download the original file above.
                        </p>
                      ) : viewModeExcel === "tables" && activeSheet.tables.length > 0 ? (
                        <div className="space-y-4">
                          {activeSheet.tables.map((tbl) => (
                            <div
                              key={tbl.tableIndex}
                              className="rounded-lg border border-slate-200 overflow-hidden"
                            >
                              <div className="bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-700">
                                Table {tbl.tableIndex}
                                {tbl.title ? `: ${tbl.title}` : ""} ({tbl.rows.length} rows)
                              </div>
                              <div className="max-h-72 overflow-auto">
                                <table className="w-full text-left text-xs">
                                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                                    <tr>
                                      <th className="px-2.5 py-1.5 font-medium text-slate-500">#</th>
                                      {tbl.headers.map((h) => (
                                        <th key={h} className="whitespace-nowrap px-2.5 py-1.5 font-semibold text-slate-700">
                                          {h}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {tbl.rows.slice(0, 100).map((r) => (
                                      <tr key={r.rowNumber}>
                                        <td className="px-2.5 py-1.5 text-slate-400">{r.rowNumber}</td>
                                        {tbl.headers.map((h) => (
                                          <td key={h} className="max-w-[240px] truncate px-2.5 py-1.5 text-slate-800">
                                            {r.values[h] || "—"}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
                          <table className="w-full text-left text-xs">
                            <thead className="sticky top-0 bg-slate-100 border-b border-slate-200">
                              <tr>
                                <th className="px-2.5 py-2 font-medium text-slate-500">Row</th>
                                {activeSheet.headers.map((h) => (
                                  <th key={h} className="whitespace-nowrap px-2.5 py-2 font-semibold text-slate-700">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {activeSheet.rows.slice(0, 150).map((r) => (
                                <tr key={r.rowNumber} className="hover:bg-slate-50">
                                  <td className="px-2.5 py-1.5 text-slate-400">{r.rowNumber}</td>
                                  {activeSheet.headers.map((h) => (
                                    <td key={h} className="max-w-[240px] truncate px-2.5 py-1.5 text-slate-800">
                                      {r.values[h] || "—"}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {activeSheet.totalRows > 150 && (
                            <p className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                              Showing first 150 of {activeSheet.totalRows} rows. Download original file for the complete workbook.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Inline PDF Preview */}
                  {doc.fileType === "pdf" && (
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800">
                        PDF Document Preview
                      </div>
                      {inlineLoading ? (
                        <div className="py-12 text-center text-xs text-slate-500">
                          Loading PDF preview…
                        </div>
                      ) : inlinePreviewUrl ? (
                        <iframe
                          src={inlinePreviewUrl}
                          title={doc.title}
                          className="h-[460px] w-full bg-slate-100"
                        />
                      ) : (
                        <div className="p-4 text-xs text-slate-500">
                          Inline PDF viewer unavailable; use Download Original above.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Inline Image Preview */}
                  {doc.fileType === "image" && (
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800">
                        Image Preview
                      </div>
                      <div className="flex justify-center bg-slate-100 p-4">
                        {inlineLoading ? (
                          <p className="text-xs text-slate-500">Loading image…</p>
                        ) : inlinePreviewUrl ? (
                          <img
                            src={inlinePreviewUrl}
                            alt={doc.title}
                            className="max-h-[440px] rounded border border-slate-200 object-contain bg-white"
                          />
                        ) : (
                          <p className="text-xs text-slate-500">Image preview unavailable.</p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Linked Records & Detected Worksheet Groups */}
                  {((doc.detectedGroups && doc.detectedGroups.length > 0) ||
                    (detail?.links && detail.links.length > 0)) && (
                    <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-xs">
                      <h4 className="font-semibold text-slate-900">
                        Category Links &amp; Detected Data Groups
                      </h4>
                      {detail?.links && detail.links.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {detail.links.map((lnk) => (
                            <span
                              key={lnk.id}
                              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700"
                            >
                              {lnk.section}
                              {lnk.worksheet_name ? ` · Sheet: ${lnk.worksheet_name}` : ""}
                              {lnk.target_module ? ` → ${lnk.target_module}` : ""}
                              {lnk.record_id ? ` (#${lnk.record_id.slice(0, 8)})` : ""}
                            </span>
                          ))}
                        </div>
                      )}
                      {doc.detectedGroups && doc.detectedGroups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {doc.detectedGroups.map((g) => (
                            <span
                              key={g.groupId}
                              className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300"
                            >
                              {g.title} → {g.suggestedCategoryLabel}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Word / Extracted Text & Tables */}
                  {doc.extractedText && (
                    <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Extracted Text &amp; Content
                      </h4>
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-800">
                        {doc.extractedText}
                      </pre>
                    </div>
                  )}

                  {detail.pages.some((p) => p.tables?.length > 0) && (
                    <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Extracted Document Tables
                      </h4>
                      {detail.pages.map((p) =>
                        p.tables.map((tbl, tIdx) => (
                          <div key={`${p.pageNumber}-${tIdx}`} className="overflow-x-auto rounded border border-slate-200">
                            <table className="w-full text-left text-xs">
                              <tbody className="divide-y divide-slate-100">
                                {tbl.map((row, rIdx) => (
                                  <tr key={rIdx} className={rIdx === 0 ? "bg-slate-100 font-semibold" : ""}>
                                    {row.map((cell, cIdx) => (
                                      <td key={cIdx} className="px-2.5 py-1.5 text-slate-800">
                                        {cell}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )),
                      )}
                    </div>
                  )}
                </div>
              )}

              {tab === "update" && canUpdate && !doc.isDeleted && (
                <div className="space-y-5">
                  <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Document Title
                      </label>
                      <input
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Section
                      </label>
                      <select
                        value={targetSection}
                        onChange={(e) => {
                          const nextSec = e.target.value as OfficeSectionId;
                          setTargetSection(nextSec);
                          const def = catalog.sections.find((s) => s.id === nextSec);
                          setTargetCategory(def?.categories[0]?.id || "");
                        }}
                        className={inputCls}
                      >
                        {catalog.sections.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Category
                      </label>
                      <select
                        value={targetCategory}
                        onChange={(e) => setTargetCategory(e.target.value)}
                        className={inputCls}
                      >
                        {activeSectionDef.categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Department
                      </label>
                      <input
                        type="text"
                        value={issuingDepartment}
                        onChange={(e) => setIssuingDepartment(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Source Authority
                      </label>
                      <input
                        type="text"
                        value={issuingAuthority}
                        onChange={(e) => setIssuingAuthority(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Processing Status
                      </label>
                      <select
                        value={processingStatus}
                        onChange={(e) => setProcessingStatus(e.target.value)}
                        className={inputCls}
                      >
                        <option value="uploaded">Uploaded</option>
                        <option value="processing">Processing</option>
                        <option value="extraction_completed">Extraction completed</option>
                        <option value="review_required">Review required</option>
                        <option value="extraction_failed">Extraction failed</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Reporting Period Start
                      </label>
                      <input
                        type="date"
                        value={reportingPeriodStart}
                        onChange={(e) => setReportingPeriodStart(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Reporting Period End
                      </label>
                      <input
                        type="date"
                        value={reportingPeriodEnd}
                        onChange={(e) => setReportingPeriodEnd(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Confidentiality
                      </label>
                      <select
                        value={confidentiality}
                        onChange={(e) => setConfidentiality(e.target.value)}
                        className={inputCls}
                      >
                        {catalog.statuses.confidentiality.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {lvl.replace("_", " ")}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                    <GeoCascadeFilter
                      token={token}
                      geography={catalog.geography}
                      value={geo}
                      onChange={(nextGeo) => {
                        setGeo(nextGeo);
                        setGeoError(null);
                      }}
                      mode="select"
                      validationError={geoError}
                    />
                    <input
                      type="text"
                      value={geographicalScope}
                      onChange={(e) => setGeographicalScope(e.target.value)}
                      placeholder="Optional multi-location note"
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Description / Remarks
                    </label>
                    <textarea
                      rows={2}
                      value={documentSummary}
                      onChange={(e) => setDocumentSummary(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 p-2.5 text-xs"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Extracted Text / Corrected Content
                    </label>
                    <textarea
                      rows={5}
                      value={extractedText}
                      onChange={(e) => setExtractedText(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 p-2.5 font-mono text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={changeSummary}
                      onChange={(e) => setChangeSummary(e.target.value)}
                      placeholder="Reason for update (audit log)"
                      className={`${inputCls} max-w-xs`}
                    />
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveUpdate()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1e3a5f] px-4 text-xs font-medium text-white hover:bg-[#172e4c] disabled:opacity-50"
                    >
                      <Save className="size-3.5" />
                      {saving ? "Saving…" : "Save Changes"}
                    </button>
                  </div>

                  {canUpload && (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-900">
                          Replace Original File (Creates Version v{doc.documentVersion + 1})
                        </h4>
                        <p className="text-[11px] text-slate-600">
                          Previous file version is preserved in version history. Replacement file is re-extracted automatically.
                        </p>
                      </div>
                      <input
                        ref={replaceInputRef}
                        type="file"
                        accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,.jpg,.jpeg,.png"
                        onChange={(e) =>
                          setReplacementFile(e.target.files?.[0] || null)
                        }
                        className="block text-xs text-slate-700"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={replaceNotes}
                          onChange={(e) => setReplaceNotes(e.target.value)}
                          placeholder="Replacement note (optional)"
                          className={`${inputCls} max-w-xs`}
                        />
                        <button
                          type="button"
                          disabled={!replacementFile || replacing}
                          onClick={() => void handleReplaceFile()}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1e3a5f] bg-white px-4 text-xs font-medium text-[#1e3a5f] hover:bg-[#1e3a5f]/5 disabled:opacity-50"
                        >
                          <Upload className="size-3.5" />
                          {replacing ? "Replacing…" : "Replace File"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === "versions" && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-900">
                      File Version History
                    </h4>
                    <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/60 px-4 py-2.5 text-xs">
                        <div>
                          <span className="font-semibold text-slate-900">
                            v{doc.documentVersion} (Current)
                          </span>{" "}
                          — {doc.originalFilename} ({formatFileSize(doc.fileSize)})
                          <p className="text-[11px] text-slate-500">
                            Checksum: {doc.fileChecksum?.slice(0, 12)}… · Updated{" "}
                            {new Date(doc.updatedAt).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadAuthedFile(
                              `/api/office-data/documents/${encodeURIComponent(doc.id)}/download`,
                              token,
                              doc.originalFilename,
                            )
                          }
                          className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 text-[11px] font-medium"
                        >
                          <Download className="size-3" />
                          Download
                        </button>
                      </div>
                      {detail.fileVersions.map((fv) => (
                        <div
                          key={fv.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                        >
                          <div>
                            <span className="font-medium text-slate-900">
                              v{fv.version_number}
                            </span>{" "}
                            — {fv.original_filename} ({formatFileSize(fv.file_size)})
                            <p className="text-[11px] text-slate-500">
                              Uploaded by {fv.uploaded_by} ·{" "}
                              {new Date(fv.created_at).toLocaleString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthedFile(
                                `/api/office-data/documents/${encodeURIComponent(doc.id)}/versions/${fv.version_number}/download`,
                                token,
                                fv.original_filename,
                              )
                            }
                            className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 text-[11px] font-medium"
                          >
                            <Download className="size-3" />
                            Download v{fv.version_number}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Metadata &amp; Audit Activity
                    </h4>
                    <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 text-xs">
                      {detail.auditLogs.length === 0 ? (
                        <p className="p-3 text-slate-500">No audit logs recorded.</p>
                      ) : (
                        detail.auditLogs.map((log) => (
                          <div key={log.id} className="px-4 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-800">
                                {log.action}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                {new Date(log.created_at).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600">
                              By {log.actor_name} ({log.actor_email})
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
