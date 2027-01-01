import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import {
  ALL_VILLAGES_VALUE,
  ENTIRE_AC_VALUE,
  ENTIRE_PC_VALUE,
  GeoCascadeFilter,
  validateMandatoryGeoSelection,
} from "./GeoCascadeFilter";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import {
  emptyGeoFilter,
  formatFileSize,
  type FlexibleUploadedDocumentItem,
  type GeoFilterValue,
  type OfficeDataCatalog,
  type OfficeSectionDefinition,
} from "./officeDataTypes";
import { SpreadsheetUploadPanel } from "./SpreadsheetUploadPanel";

interface FlexibleUploadPanelProps {
  token: string;
  catalog: OfficeDataCatalog;
  section: OfficeSectionDefinition;
  categoryId: string;
  onCategoryChange: (catId: string) => void;
  onUploaded: () => void;
  onOpenDocuments: () => void;
  onOpenTemplates?: () => void;
}

interface QueuedFile {
  id: string;
  file: File;
  title: string;
  status?: "pending" | "uploading" | "success" | "failed";
  progress?: number;
  error?: string;
}

const ACCEPTED_EXTENSIONS =
  ".xlsx,.xls,.csv,.pdf,.docx,.doc,.jpg,.jpeg,.png";

const inputCls =
  "h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/25 disabled:cursor-not-allowed disabled:bg-muted/40 disabled:text-muted-foreground";

function titleFromFilename(name: string): string {
  const clean = (name || "").split(/[\\/]/).pop() || "";
  return clean.replace(/\.[^.]+$/, "") || clean;
}

export function FlexibleUploadPanel({
  token,
  catalog,
  section,
  categoryId,
  onCategoryChange,
  onUploaded,
  onOpenDocuments,
  onOpenTemplates,
}: FlexibleUploadPanelProps) {
  const category = useMemo(
    () =>
      section.categories.find((c) => c.id === categoryId) ||
      section.categories[0],
    [section, categoryId],
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef(false);
  const [queuedFiles, setQueuedFiles] = useState<QueuedFile[]>([]);
  const [singleTitle, setSingleTitle] = useState("");
  const [isDragging, setIsDragging] = useState(false);

  const [showAdvancedMapper, setShowAdvancedMapper] = useState(false);
  const [showAdditionalDetails, setShowAdditionalDetails] = useState(false);
  const [department, setDepartment] = useState("");
  const [sourceAuthority, setSourceAuthority] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [reportingPeriodStart, setReportingPeriodStart] = useState("");
  const [reportingPeriodEnd, setReportingPeriodEnd] = useState("");
  const [description, setDescription] = useState("");
  const [confidentiality, setConfidentiality] = useState("internal");

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [geoError, setGeoError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [duplicateWarnings, setDuplicateWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming || []);
    if (!arr.length) return;
    setError("");
    setQueuedFiles((prev) => {
      const merged = [...prev];
      for (const f of arr) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!merged.some((m) => m.id === key)) {
          merged.push({
            id: key,
            file: f,
            title: titleFromFilename(f.name),
          });
        }
      }
      if (merged.length === 1 && !singleTitle.trim()) {
        setSingleTitle(merged[0].title);
      } else if (prev.length === 0 && merged.length === 1) {
        setSingleTitle(merged[0].title);
      }
      return merged;
    });
  };

  const removeFile = (id: string) => {
    setQueuedFiles((prev) => {
      const next = prev.filter((f) => f.id !== id);
      if (next.length === 1) {
        setSingleTitle(next[0].title);
      } else if (next.length === 0) {
        setSingleTitle("");
      }
      return next;
    });
  };

  const handleDownloadTemplate = async () => {
    setError("");
    try {
      await downloadAuthedFile(
        `/api/office-data/templates/${encodeURIComponent(section.id)}/${encodeURIComponent(category.id)}`,
        token,
        `${section.id}_${category.id}_sample_template.xlsx`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to download sample template.",
      );
    }
  };

  const uploadSingleQueued = async (
    item: QueuedFile,
    resolvedTitle: string,
  ): Promise<FlexibleUploadedDocumentItem | null> => {
    setQueuedFiles((prev) =>
      prev.map((q) =>
        q.id === item.id ? { ...q, status: "uploading", progress: 35, error: undefined } : q,
      ),
    );
    try {
      const fd = new FormData();
      fd.append("files", item.file);
      fd.append("section", section.id);
      fd.append("category", category.id);
      fd.append("title", resolvedTitle);
      fd.append("titles", JSON.stringify([resolvedTitle]));
      if (department.trim()) fd.append("department", department.trim());
      if (sourceAuthority.trim()) fd.append("sourceAuthority", sourceAuthority.trim());
      fd.append("strictGeo", "true");
      fd.append(
        "state",
        catalog.geography.fixedScope?.state || "Andhra Pradesh",
      );
      fd.append(
        "parliamentaryConstituency",
        catalog.geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
      );
      if (geo.district) fd.append("district", geo.district);
      fd.append("assemblyConstituency", geo.assemblyConstituency);
      if (geo.mandalOrMunicipality) {
        fd.append("mandalOrMunicipality", geo.mandalOrMunicipality);
      }
      if (geo.villageOrGp) fd.append("villageOrGp", geo.villageOrGp);
      if (geo.wardOrSecretariat) {
        fd.append("wardOrSecretariat", geo.wardOrSecretariat);
      }
      if (geo.assemblyConstituency === ENTIRE_PC_VALUE) {
        fd.append("geographicalScope", ENTIRE_PC_VALUE);
      } else if (geo.mandalOrMunicipality === ENTIRE_AC_VALUE) {
        fd.append("geographicalScope", ENTIRE_AC_VALUE);
      } else if (geo.villageOrGp === ALL_VILLAGES_VALUE) {
        fd.append("geographicalScope", "All Villages within selected Mandal");
      }
      if (reportingPeriodStart) fd.append("reportingPeriodStart", reportingPeriodStart);
      if (reportingPeriodEnd) fd.append("reportingPeriodEnd", reportingPeriodEnd);
      if (description.trim()) fd.append("description", description.trim());
      fd.append("confidentiality", confidentiality);

      const res = await officeDataApi.flexibleUploadDocuments(
        token,
        fd,
        (pct) => {
          setQueuedFiles((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, progress: pct } : q)),
          );
        },
      );
      setQueuedFiles((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: "success", progress: 100 } : q,
        ),
      );
      return res.documents?.[0] || null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed.";
      setQueuedFiles((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: "failed", progress: 0, error: msg } : q,
        ),
      );
      return null;
    }
  };

  const handleUpload = async () => {
    const geoValidation = validateMandatoryGeoSelection(geo);
    if (geoValidation) {
      setGeoError(geoValidation);
      setError(geoValidation);
      return;
    }
    setGeoError(null);
    if (!queuedFiles.length) {
      setError("Drop or browse at least one supported document to upload.");
      return;
    }
    if (
      reportingPeriodStart &&
      reportingPeriodEnd &&
      reportingPeriodStart > reportingPeriodEnd
    ) {
      setError("Reporting period start date cannot be after end date.");
      return;
    }

    if (uploadingRef.current) return;
    uploadingRef.current = true;
    setError("");
    setNotice("");
    setUploading(true);
    try {
      const pending = queuedFiles
        .map((item, idx) => ({ item, idx }))
        .filter(({ item }) => item.status !== "success");

      const results: FlexibleUploadedDocumentItem[] = [];
      const CONCURRENCY = Math.min(3, Math.max(1, pending.length));
      let cursor = 0;

      const worker = async () => {
        while (cursor < pending.length) {
          const current = pending[cursor++];
          if (!current) break;
          const resolvedTitle =
            queuedFiles.length === 1 && current.idx === 0
              ? singleTitle.trim() || current.item.title
              : current.item.title.trim() ||
                titleFromFilename(current.item.file.name);
          const doc = await uploadSingleQueued(current.item, resolvedTitle);
          if (doc) results.push(doc);
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

      if (results.length > 0) {
        const dups = results
          .filter((d) => d.duplicateChecksumWarning)
          .map(
            (d) =>
              `"${d.title}" matches existing file "${d.duplicateChecksumWarning?.title}".`,
          );
        setDuplicateWarnings(dups);
        onUploaded();
      }
      setQueuedFiles((prev) => {
        const remaining = prev.filter((q) => q.status === "failed");
        if (remaining.length === 0 && results.length > 0) {
          setSingleTitle("");
          setNotice(
            results.length === 1
              ? "Document uploaded successfully."
              : `${results.length} documents uploaded successfully.`,
          );
        } else if (remaining.length > 0 && results.length > 0) {
          setNotice(
            `${results.length} document${results.length === 1 ? "" : "s"} uploaded successfully.`,
          );
          setError(`${remaining.length} file(s) failed to upload. Use Retry next to the failed file.`);
        } else if (remaining.length > 0) {
          setError(`${remaining.length} file(s) failed to upload. Use Retry next to the failed file.`);
        }
        return remaining;
      });
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  const handleRetryFile = async (item: QueuedFile) => {
    setUploading(true);
    setError("");
    try {
      const doc = await uploadSingleQueued(
        item,
        item.title.trim() || titleFromFilename(item.file.name),
      );
      if (doc) {
        if (doc.duplicateChecksumWarning) {
          setDuplicateWarnings((prev) => [
            `"${doc.title}" matches existing file "${doc.duplicateChecksumWarning?.title}".`,
            ...prev,
          ]);
        }
        setQueuedFiles((prev) => prev.filter((q) => q.id !== item.id));
        setNotice("Document uploaded successfully.");
        onUploaded();
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-foreground">
              Upload Office Documents — {section.label}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              You can upload existing office documents in their current format. Using a sample or custom template is optional.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {section.id !== "official_documents" && (
              <button
                type="button"
                onClick={() => void handleDownloadTemplate()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <Download className="size-3.5" />
                Download Sample Template
              </button>
            )}
            {onOpenTemplates && (
              <button
                type="button"
                onClick={onOpenTemplates}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <FileSpreadsheet className="size-3.5" />
                Create Template
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">
              Data Category
            </label>
            <select
              value={category.id}
              onChange={(e) => onCategoryChange(e.target.value)}
              className={inputCls}
            >
              {section.categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-foreground">
              Document Title {queuedFiles.length <= 1 ? "(auto-filled from filename)" : "(per-file below)"}
            </label>
            <input
              type="text"
              value={queuedFiles.length > 1 ? `${queuedFiles.length} files queued` : singleTitle}
              disabled={queuedFiles.length > 1}
              onChange={(e) => setSingleTitle(e.target.value)}
              placeholder="Auto-filled when you pick a file"
              className={inputCls}
            />
          </div>
        </div>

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

        <div>
          <label className="mb-1 block text-xs font-medium text-foreground">
            Remarks <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional remarks or context about the uploaded files…"
            className="w-full rounded-lg border border-border bg-background p-2.5 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
          />
        </div>

        {/* Multi-file Drag & Drop / Browse Area */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files?.length) {
              addFiles(e.dataTransfer.files);
            }
          }}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
            isDragging
              ? "border-primary bg-primary/10"
              : "border-border bg-muted/20 hover:border-primary/50"
          }`}
        >
          <Upload className="mb-2 size-7 text-primary" />
          <p className="text-sm font-medium text-foreground">
            Drag and drop single or multiple office files here
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Supported: XLSX, XLS, CSV, PDF, DOCX, DOC, JPG, JPEG, PNG (up to 15 MB per file)
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_EXTENSIONS}
            onChange={(e) => {
              if (e.target.files?.length) {
                addFiles(e.target.files);
                e.target.value = "";
              }
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-4 text-xs font-medium text-foreground hover:bg-muted"
          >
            <FolderOpen className="size-3.5" />
            Browse Files
          </button>
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowAdditionalDetails((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {showAdditionalDetails ? (
              <ChevronUp className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
            Additional Details (Department, Source Authority, Period, Confidentiality)
          </button>
          {showAdditionalDetails && (
            <div className="mt-2.5 grid gap-3 rounded-lg border border-border bg-muted/20 p-3 md:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                  Department (optional)
                </label>
                <input
                  type="text"
                  list="flex-upload-departments"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g. Rural Water Supply"
                  className={inputCls}
                />
                <datalist id="flex-upload-departments">
                  {(catalog.departments || []).map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                  Source Authority (optional)
                </label>
                <input
                  type="text"
                  value={sourceAuthority}
                  onChange={(e) => setSourceAuthority(e.target.value)}
                  placeholder="e.g. District Collector Office"
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                    Period Start
                  </label>
                  <input
                    type="date"
                    value={reportingPeriodStart}
                    onChange={(e) => setReportingPeriodStart(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                    Period End
                  </label>
                  <input
                    type="date"
                    value={reportingPeriodEnd}
                    onChange={(e) => setReportingPeriodEnd(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
          )}
        </div>

        {queuedFiles.length > 0 && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <p className="text-xs font-semibold text-foreground">
              Selected Files ({queuedFiles.length})
            </p>
            <div className="space-y-2">
              {queuedFiles.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2"
                >
                  <FileText className="size-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    {queuedFiles.length > 1 ? (
                      <input
                        type="text"
                        value={item.title}
                        onChange={(e) =>
                          setQueuedFiles((prev) =>
                            prev.map((q) =>
                              q.id === item.id
                                ? { ...q, title: e.target.value }
                                : q,
                            ),
                          )
                        }
                        placeholder="Document title"
                        className="h-7 w-full rounded border border-border bg-background px-2 text-xs text-foreground"
                      />
                    ) : (
                      <p className="truncate text-xs font-medium text-foreground">
                        {item.file.name}
                      </p>
                    )}
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {item.file.name} · {formatFileSize(item.file.size)}
                      {item.status === "uploading" ? " · Uploading…" : ""}
                      {item.status === "success" ? " · Uploaded" : ""}
                      {item.status === "failed" && item.error ? ` · Failed: ${item.error}` : ""}
                    </p>
                    {item.status === "uploading" && (
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
                      </div>
                    )}
                  </div>
                  {item.status === "failed" && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => void handleRetryFile(item)}
                      className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
                    >
                      <RefreshCw className="size-3" />
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeFile(item.id)}
                    aria-label={`Remove ${item.file.name}`}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <XCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              onClick={onOpenDocuments}
              className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
            >
              View Uploaded Documents
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={uploading || !queuedFiles.length}
            onClick={() => void handleUpload()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Upload className="size-3.5" />
            {uploading
              ? "Uploading…"
              : queuedFiles.length > 1
                ? `Upload ${queuedFiles.length} Files`
                : "Upload Document"}
          </button>

          {section.id !== "official_documents" && (
            <button
              type="button"
              onClick={() => setShowAdvancedMapper((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-primary"
            >
              <FileSpreadsheet className="size-3.5" />
              Structured Excel Row Importer
              {showAdvancedMapper ? (
                <ChevronUp className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          )}
        </div>

        {duplicateWarnings.length > 0 && (
          <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            {duplicateWarnings.map((w, idx) => (
              <p key={idx} className="flex items-center gap-1.5">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>{w}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      {showAdvancedMapper && section.id !== "official_documents" && (
        <div className="rounded-xl border border-border bg-card p-3">
          <SpreadsheetUploadPanel
            token={token}
            section={section}
            categoryId={category.id}
            geography={catalog.geography}
            departments={catalog.departments}
            onCategoryChange={onCategoryChange}
            onCommitted={onUploaded}
          />
        </div>
      )}
    </div>
  );
}
