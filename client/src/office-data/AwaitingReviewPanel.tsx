import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Layers,
  MapPin,
  RefreshCw,
} from "lucide-react";
import { GeoCascadeFilter } from "./GeoCascadeFilter";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import {
  classificationBadgeClass,
  emptyGeoFilter,
  formatClassificationLabel,
  formatFileSize,
  formatProcessingLabel,
  processingBadgeClass,
  type DetectedDocumentGroup,
  type DocumentPreviewResponse,
  type ExistingImportModule,
  type GeoFilterValue,
  type LocationAssignmentStatus,
  type OfficeDataCatalog,
  type OfficeDocumentItem,
  type OfficeSectionId,
} from "./officeDataTypes";

type ReviewFilter =
  | "all"
  | "category_suggested"
  | "review_required"
  | "uncategorized"
  | "extraction_failed";

export function AwaitingReviewPanel({
  token,
  catalog,
  refreshSignal = 0,
  onReviewed,
  onOpenDocumentDetail,
}: {
  token: string;
  catalog: OfficeDataCatalog;
  refreshSignal?: number;
  onReviewed: () => void;
  onOpenDocumentDetail: (docId: string) => void;
}) {
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [rows, setRows] = useState<OfficeDocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Selection & bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkSection, setBulkSection] = useState<OfficeSectionId>("official_documents");
  const [bulkCategory, setBulkCategory] = useState("");
  const [bulkLocMode, setBulkLocMode] = useState<LocationAssignmentStatus>("assigned");
  const [bulkGeo, setBulkGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [bulkBusy, setBulkBusy] = useState(false);

  // Expanded single document editor state
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<DocumentPreviewResponse | null>(null);
  const [editSection, setEditSection] = useState<OfficeSectionId>("official_documents");
  const [editCategory, setEditCategory] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editLocMode, setEditLocMode] = useState<LocationAssignmentStatus>("unassigned");
  const [editGeo, setEditGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(new Set());
  const [savingSingle, setSavingSingle] = useState(false);
  const [importingGroupId, setImportingGroupId] = useState<string | null>(null);

  const sectionDef = (id?: string | null) =>
    catalog.sections.find((s) => s.id === id) || catalog.sections[0];

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params: Record<string, string | number | boolean | undefined> = {
        limit: 50,
      };
      if (filter === "extraction_failed") {
        params.processingStatus = "extraction_failed";
      } else if (filter === "all") {
        params.classificationStatus = "awaiting_review";
      } else {
        params.classificationStatus = filter;
      }
      const res = await officeDataApi.listDocuments(token, params);
      setRows(res.rows || []);
      setSelectedIds(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load review queue.");
    } finally {
      setLoading(false);
    }
  }, [token, filter]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue, refreshSignal]);

  const openExpand = async (doc: OfficeDocumentItem) => {
    if (expandedId === doc.id) {
      setExpandedId(null);
      setPreviewData(null);
      return;
    }
    setExpandedId(doc.id);
    setPreviewData(null);
    const sec = sectionDef(doc.suggestedSection || doc.targetSection || "official_documents");
    setEditSection(sec.id);
    const suggestedCat =
      doc.suggestedSection === sec.id ? doc.suggestedCategory : undefined;
    setEditCategory(
      suggestedCat || doc.targetCategory || sec.categories[0]?.id || "",
    );
    setEditTitle(doc.title);

    const loc = doc.suggestedLocation;
    const initMode: LocationAssignmentStatus =
      doc.assemblyConstituency || loc?.assemblyConstituency
        ? "assigned"
        : doc.locationAssignmentStatus === "parliamentary_wide" ||
            loc?.locationAssignmentStatus === "parliamentary_wide"
          ? "parliamentary_wide"
          : "unassigned";
    setEditLocMode(initMode);
    setEditGeo({
      ...emptyGeoFilter,
      assemblyConstituency:
        doc.assemblyConstituency || loc?.assemblyConstituency || "",
      mandalOrMunicipality:
        doc.mandalOrMunicipality || loc?.mandalOrMunicipality || "",
      villageOrGp: doc.villageOrGp || loc?.villageOrGp || "",
    });
    setSelectedGroups(
      new Set((doc.detectedGroups || []).map((g) => g.groupId)),
    );

    try {
      const p = await officeDataApi.getDocumentPreview(token, doc.id);
      setPreviewData(p);
    } catch {
      // ignore optional preview failure
    }
  };

  const handleBulkAction = async (
    action: "confirm_suggested" | "assign_category" | "assign_location" | "archive",
  ) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    setBulkBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await officeDataApi.bulkReviewDocuments(token, {
        documentIds: ids,
        action,
        targetSection: action === "assign_category" ? bulkSection : undefined,
        targetCategory:
          action === "assign_category" && bulkCategory ? bulkCategory : undefined,
        assemblyConstituency:
          action === "assign_location" && bulkLocMode === "assigned"
            ? bulkGeo.assemblyConstituency || null
            : undefined,
        mandalOrMunicipality:
          action === "assign_location" && bulkLocMode === "assigned"
            ? bulkGeo.mandalOrMunicipality || null
            : undefined,
        villageOrGp:
          action === "assign_location" && bulkLocMode === "assigned"
            ? bulkGeo.villageOrGp || null
            : undefined,
        locationAssignmentStatus:
          action === "assign_location" ? bulkLocMode : undefined,
      });
      setNotice(
        `Updated ${res.updatedCount} document(s)${res.failed.length ? ` (${res.failed.length} skipped)` : ""}.`,
      );
      await loadQueue();
      onReviewed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk review action failed.");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSingleSave = async (
    doc: OfficeDocumentItem,
    action: "confirm" | "leave_uncategorized" | "archive",
  ) => {
    setError("");
    setNotice("");
    if (action === "confirm") {
      if (editLocMode === "unassigned") {
        setError(
          "Please select Entire Parliamentary Constituency or assign an Assembly Constituency, Mandal, and Village before approving.",
        );
        return;
      }
      if (editLocMode === "assigned") {
        const ac = (editGeo.assemblyConstituency || "").trim();
        const mandal = (editGeo.mandalOrMunicipality || "").trim();
        const village = (editGeo.villageOrGp || editGeo.wardOrSecretariat || "").trim();
        if (!ac) {
          setError("Please select an assembly constituency.");
          return;
        }
        if (ac !== "Entire Parliamentary Constituency" && !mandal) {
          setError("Please select a mandal or municipality.");
          return;
        }
        if (
          ac !== "Entire Parliamentary Constituency" &&
          mandal !== "Entire Assembly Constituency" &&
          !village
        ) {
          setError("Please select a village or applicable geographical scope.");
          return;
        }
      }
    }
    setSavingSingle(true);
    try {
      const groupsToLink = (doc.detectedGroups || [])
        .filter((g) => selectedGroups.has(g.groupId))
        .map((g) => ({
          section: g.suggestedSection,
          category: g.suggestedCategory,
          targetModule: g.suggestedTargetModule,
          worksheetName: g.worksheetName,
        }));
      await officeDataApi.reviewDocument(token, doc.id, {
        action,
        targetSection: editSection,
        targetCategory: editCategory || undefined,
        title: editTitle.trim() || doc.title,
        locationAssignmentStatus: editLocMode,
        assemblyConstituency:
          editLocMode === "assigned" ? editGeo.assemblyConstituency || null : null,
        mandalOrMunicipality:
          editLocMode === "assigned" ? editGeo.mandalOrMunicipality || null : null,
        villageOrGp:
          editLocMode === "assigned" ? editGeo.villageOrGp || null : null,
        linkGroups: groupsToLink,
      });
      setNotice(
        action === "archive"
          ? `Archived "${doc.title}".`
          : action === "leave_uncategorized"
            ? `Saved location/notes for "${doc.title}" and kept in Uncategorized.`
            : `Categorized "${doc.title}" under ${sectionDef(editSection).label}.`,
      );
      setExpandedId(null);
      await loadQueue();
      onReviewed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save review decision.");
    } finally {
      setSavingSingle(false);
    }
  };

  const handleImportGroupToModule = async (
    docId: string,
    grp: DetectedDocumentGroup,
  ) => {
    if (!grp.suggestedTargetModule || !previewData) return;
    setImportingGroupId(grp.groupId);
    setError("");
    setNotice("");
    try {
      const ws = (previewData.worksheets || []).find(
        (w) => w.name === grp.worksheetName,
      );
      const rowsToImport = ws
        ? ws.rows.map((r) => r.values)
        : (previewData.candidates || []).map((c) => c.fields);
      if (!rowsToImport.length) {
        throw new Error("No extractable rows found in this worksheet/group.");
      }
      const res = await officeDataApi.importToModule(token, {
        targetModule: grp.suggestedTargetModule as ExistingImportModule,
        rows: rowsToImport,
        sourceDocumentId: docId,
      });
      setNotice(
        `Imported ${res.imported} row(s) from "${grp.worksheetName || grp.title}" into ${grp.suggestedTargetModule} (${res.duplicates} duplicates skipped).`,
      );
      onReviewed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Module import failed.");
    } finally {
      setImportingGroupId(null);
    }
  };

  const bulkSecObj = sectionDef(bulkSection);
  const editSecObj = sectionDef(editSection);

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold text-foreground">
            Documents Awaiting Review ({rows.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Confirm or adjust auto-suggested categories, assign locations, and route mixed workbooks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", "All Awaiting"],
              ["category_suggested", "Suggested"],
              ["review_required", "Mixed Workbooks"],
              ["uncategorized", "Uncategorized"],
              ["extraction_failed", "Extraction Failed"],
            ] as Array<[ReviewFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                filter === id
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-muted/40 text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadQueue()}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className="size-3" />
          </button>
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              {selectedIds.size} document(s) selected
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkAction("confirm_suggested")}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                <CheckCircle2 className="size-3.5" />
                Confirm All Suggestions
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkAction("archive")}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-muted px-3 font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
              >
                <Archive className="size-3.5" />
                Archive Selected
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-card p-2.5">
              <div className="min-w-[150px] flex-1">
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                  Assign Category Section
                </label>
                <select
                  value={bulkSection}
                  onChange={(e) => {
                    const sec = sectionDef(e.target.value);
                    setBulkSection(sec.id);
                    setBulkCategory(sec.categories[0]?.id || "");
                  }}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-xs text-foreground"
                >
                  {catalog.sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-[150px] flex-1">
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                  Subcategory
                </label>
                <select
                  value={bulkCategory || bulkSecObj.categories[0]?.id || ""}
                  onChange={(e) => setBulkCategory(e.target.value)}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-xs text-foreground"
                >
                  {bulkSecObj.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkAction("assign_category")}
                className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                Apply Category
              </button>
            </div>

            <div className="space-y-2 rounded-lg border border-border bg-card p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  value={bulkLocMode}
                  onChange={(e) =>
                    setBulkLocMode(e.target.value as LocationAssignmentStatus)
                  }
                  className="h-8 rounded border border-border bg-background px-2 text-xs text-foreground"
                >
                  <option value="assigned">Specific Location (Palnadu)</option>
                  <option value="parliamentary_wide">
                    Entire Parliamentary Constituency
                  </option>
                  <option value="unassigned">Leave Location Unassigned</option>
                </select>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkAction("assign_location")}
                  className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  Apply Location
                </button>
              </div>
              {bulkLocMode === "assigned" && (
                <GeoCascadeFilter
                  geography={catalog.geography}
                  value={bulkGeo}
                  onChange={setBulkGeo}
                  mode="select"
                  compact
                />
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          Loading review queue…
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
          No documents are waiting for review in this view.
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={rows.length > 0 && selectedIds.size === rows.length}
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedIds(new Set(rows.map((r) => r.id)));
                } else {
                  setSelectedIds(new Set());
                }
              }}
            />
            <span>Select all in list</span>
          </div>

          {rows.map((doc) => {
            const isOpen = expandedId === doc.id;
            const suggestedSecLabel = doc.suggestedSection
              ? sectionDef(doc.suggestedSection).label
              : "Uncategorized";
            const locText = doc.assemblyConstituency
              ? [
                  doc.assemblyConstituency,
                  doc.mandalOrMunicipality,
                  doc.villageOrGp,
                ]
                  .filter(Boolean)
                  .join(" → ")
              : doc.locationAssignmentStatus === "parliamentary_wide"
                ? "Entire Parliamentary Constituency"
                : doc.suggestedLocation?.assemblyConstituency
                  ? `Suggested: ${[
                      doc.suggestedLocation.assemblyConstituency,
                      doc.suggestedLocation.mandalOrMunicipality,
                      doc.suggestedLocation.villageOrGp,
                    ]
                      .filter(Boolean)
                      .join(" → ")}`
                  : "Location unassigned";

            return (
              <div
                key={doc.id}
                className="rounded-xl border border-border bg-muted/15 text-xs transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(doc.id)}
                      onChange={(e) => {
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(doc.id);
                          else next.delete(doc.id);
                          return next;
                        });
                      }}
                      className="mt-1 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">
                        {doc.title}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {doc.originalFilename} · {doc.fileType.toUpperCase()} ·{" "}
                        {formatFileSize(doc.fileSize)}
                        {" · "}Suggested: <strong className="text-foreground">{suggestedSecLabel}</strong>
                        {doc.suggestedSubcategory ? ` (${doc.suggestedSubcategory})` : ""}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${processingBadgeClass(doc.processingStatus)}`}
                        >
                          {formatProcessingLabel(doc.processingStatus)}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${classificationBadgeClass(doc.classificationStatus)}`}
                        >
                          {formatClassificationLabel(doc.classificationStatus)}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[10px] text-muted-foreground">
                          <MapPin className="size-2.5" />
                          {locText}
                        </span>
                        {(doc.detectedGroups || []).length > 1 && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
                            <Layers className="size-2.5" />
                            {doc.detectedGroups?.length} groups detected
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthedFile(
                          `/api/office-data/documents/${encodeURIComponent(doc.id)}/download`,
                          token,
                          doc.originalFilename,
                        )
                      }
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
                      title="Download original file"
                    >
                      <Download className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDocumentDetail(doc.id)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
                      title="Full document preview"
                    >
                      <Eye className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void openExpand(doc)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-[11px] font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      Review
                      {isOpen ? (
                        <ChevronUp className="size-3.5" />
                      ) : (
                        <ChevronDown className="size-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="space-y-3 border-t border-border bg-card/60 p-4">
                    {doc.classificationReason && (
                      <p className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                        Analysis note: {doc.classificationReason}
                      </p>
                    )}

                    <div className="grid gap-3 md:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                          Document Title
                        </label>
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                          Confirmed Primary Category
                        </label>
                        <select
                          value={editSection}
                          onChange={(e) => {
                            const nextSec = sectionDef(e.target.value);
                            setEditSection(nextSec.id);
                            setEditCategory(nextSec.categories[0]?.id || "");
                          }}
                          className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                        >
                          {catalog.sections.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                          Subcategory
                        </label>
                        <select
                          value={editCategory || editSecObj.categories[0]?.id || ""}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                        >
                          {editSecObj.categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-foreground">
                          Geographical Association
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              ["unassigned", "Unassigned"],
                              ["parliamentary_wide", "Entire Parliamentary Constituency"],
                              ["assigned", "Assembly / Mandal / Village"],
                            ] as Array<[LocationAssignmentStatus, string]>
                          ).map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setEditLocMode(mode)}
                              className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                                editLocMode === mode
                                  ? "bg-primary text-primary-foreground"
                                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      {editLocMode === "assigned" && (
                        <GeoCascadeFilter
                          token={token}
                          geography={catalog.geography}
                          value={editGeo}
                          onChange={setEditGeo}
                          mode="select"
                          compact
                        />
                      )}
                    </div>

                    {(doc.detectedGroups || []).length > 0 && (
                      <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                        <p className="text-[11px] font-semibold text-foreground">
                          Detected Worksheets / Data Groups (single original file preserved)
                        </p>
                        {(doc.detectedGroups || []).map((grp) => (
                          <div
                            key={grp.groupId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                          >
                            <label className="flex items-start gap-2">
                              <input
                                type="checkbox"
                                checked={selectedGroups.has(grp.groupId)}
                                onChange={(e) => {
                                  setSelectedGroups((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(grp.groupId);
                                    else next.delete(grp.groupId);
                                    return next;
                                  });
                                }}
                                className="mt-0.5"
                              />
                              <div>
                                <p className="font-medium text-foreground">
                                  {grp.title} → {sectionDef(grp.suggestedSection).label} (
                                  {grp.suggestedCategoryLabel})
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {grp.reason}
                                  {grp.sampleHeaders.length
                                    ? ` · Columns: ${grp.sampleHeaders.slice(0, 5).join(", ")}`
                                    : ""}
                                </p>
                              </div>
                            </label>
                            {grp.suggestedTargetModule && (
                              <button
                                type="button"
                                disabled={importingGroupId === grp.groupId || !previewData}
                                onClick={() =>
                                  void handleImportGroupToModule(doc.id, grp)
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/40 bg-primary/15 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/25 disabled:opacity-60"
                              >
                                {importingGroupId === grp.groupId
                                  ? "Importing…"
                                  : `Import to ${grp.suggestedTargetModule}`}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={savingSingle}
                        onClick={() => void handleSingleSave(doc, "archive")}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-destructive/40 px-3 text-[11px] text-destructive hover:bg-destructive/10 disabled:opacity-60"
                      >
                        <Archive className="size-3.5" />
                        Archive Document
                      </button>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={savingSingle}
                          onClick={() =>
                            void handleSingleSave(doc, "leave_uncategorized")
                          }
                          className="h-8 rounded-lg border border-border bg-muted/40 px-3 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-60"
                        >
                          Save Location &amp; Leave Uncategorized
                        </button>
                        <button
                          type="button"
                          disabled={savingSingle}
                          onClick={() => void handleSingleSave(doc, "confirm")}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                        >
                          <CheckCircle2 className="size-3.5" />
                          {savingSingle ? "Saving…" : "Confirm Category & Organize"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
