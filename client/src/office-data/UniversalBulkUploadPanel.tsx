import { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Layers,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { officeDataApi } from "./officeDataApi";
import {
  classificationBadgeClass,
  formatClassificationLabel,
  formatFileSize,
  formatProcessingLabel,
  processingBadgeClass,
  type FlexibleUploadedDocumentItem,
  type OfficeDataCatalog,
  type OfficeSectionId,
} from "./officeDataTypes";

interface QueuedBulkFile {
  id: string;
  file: File;
  title: string;
}

const ACCEPTED_EXTENSIONS = ".xlsx,.xls,.csv,.pdf,.docx,.doc,.jpg,.jpeg,.png";

function titleFromFilename(name: string): string {
  const clean = (name || "").split(/[\\/]/).pop() || "";
  return clean.replace(/\.[^.]+$/, "") || clean;
}

export function UniversalBulkUploadPanel({
  token,
  catalog,
  onUploaded,
  onOpenReviewQueue,
  onInspectDocument,
}: {
  token: string;
  catalog: OfficeDataCatalog;
  onUploaded: () => void;
  onOpenReviewQueue: () => void;
  onInspectDocument?: (documentId: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [queued, setQueued] = useState<QueuedBulkFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<FlexibleUploadedDocumentItem[]>([]);

  const sectionLabel = (secId?: string | null) =>
    catalog.sections.find((s) => s.id === secId)?.label || secId || "Unassigned";

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming || []);
    if (!arr.length) return;
    setError("");
    setQueued((prev) => {
      const next = [...prev];
      for (const f of arr) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!next.some((item) => item.id === key)) {
          next.push({ id: key, file: f, title: titleFromFilename(f.name) });
        }
      }
      return next;
    });
  };

  const handleUploadAll = async () => {
    if (!queued.length) {
      setError("Select one or more office documents to upload.");
      return;
    }
    setUploading(true);
    setError("");
    setNotice("");
    try {
      const fd = new FormData();
      fd.append("autoClassify", "true");
      fd.append(
        "titles",
        JSON.stringify(queued.map((q) => q.title.trim() || q.file.name)),
      );
      for (const q of queued) {
        fd.append("files", q.file);
      }
      const res = await officeDataApi.flexibleUploadDocuments(token, fd);
      const docs = res.documents || [];
      setResults(docs);
      setQueued([]);
      setNotice(
        `${res.uploadedCount} file(s) stored safely. Review suggested categories and mixed workbooks below or in the Awaiting Review queue.`,
      );
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const handleQuickConfirm = async (item: FlexibleUploadedDocumentItem) => {
    if (!item.suggestedSection) return;
    setConfirmingId(item.documentId);
    setError("");
    try {
      const loc = item.suggestedLocation;
      await officeDataApi.reviewDocument(token, item.documentId, {
        action: "confirm",
        targetSection: item.suggestedSection as OfficeSectionId,
        targetCategory: item.suggestedCategory || undefined,
        assemblyConstituency: loc?.assemblyConstituency ?? null,
        mandalOrMunicipality: loc?.mandalOrMunicipality ?? null,
        villageOrGp: loc?.villageOrGp ?? null,
        locationAssignmentStatus: loc?.locationAssignmentStatus || "unassigned",
        linkGroups: (item.detectedGroups || []).map((g) => ({
          section: g.suggestedSection,
          category: g.suggestedCategory,
          targetModule: g.suggestedTargetModule,
          worksheetName: g.worksheetName,
        })),
      });
      setResults((prev) =>
        prev.map((r) =>
          r.documentId === item.documentId
            ? { ...r, classificationStatus: "categorized" }
            : r,
        ),
      );
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm category.");
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <h3 className="font-display text-base font-semibold text-foreground">
              Bulk Upload Mixed Office Documents
            </h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Upload any valid existing files together (XLSX, XLS, CSV, PDF, DOCX, DOC, JPG, JPEG, PNG).
            Originals save immediately without pre-selecting templates, columns, or categories.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenReviewQueue}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
        >
          Open Awaiting Review Queue
        </button>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-7 text-center transition-colors ${
          isDragging
            ? "border-primary bg-primary/10"
            : "border-border bg-muted/20 hover:border-primary/60 hover:bg-muted/35"
        }`}
      >
        <Upload className="mb-2 size-7 text-primary" />
        <p className="text-sm font-medium text-foreground">
          Drop mixed MP office files here or click to browse
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Mixed Excel workbooks, PDFs, GOs, visit notes, welfare sheets &amp; letters · Max 15 MB per file
        </p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_EXTENSIONS}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {queued.length > 0 && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">
              {queued.length} file(s) ready to upload
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQueued([])}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                Clear list
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => void handleUploadAll()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {uploading ? (
                  <>
                    <RefreshCw className="size-3.5 animate-spin" />
                    Saving &amp; Analyzing…
                  </>
                ) : (
                  <>
                    <Upload className="size-3.5" />
                    Upload &amp; Auto-Classify ({queued.length})
                  </>
                )}
              </button>
            </div>
          </div>
          <div className="max-h-48 space-y-1.5 overflow-y-auto">
            {queued.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {item.file.name.match(/\.(xlsx|xls|csv)$/i) ? (
                    <FileSpreadsheet className="size-4 shrink-0 text-emerald-400" />
                  ) : (
                    <FileText className="size-4 shrink-0 text-sky-400" />
                  )}
                  <input
                    value={item.title}
                    onChange={(e) =>
                      setQueued((prev) =>
                        prev.map((q) =>
                          q.id === item.id ? { ...q, title: e.target.value } : q,
                        ),
                      )
                    }
                    className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  />
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {formatFileSize(item.file.size)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setQueued((prev) => prev.filter((q) => q.id !== item.id))
                  }
                  className="text-muted-foreground hover:text-destructive"
                  aria-label="Remove file"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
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

      {results.length > 0 && (
        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Upload &amp; Intelligent Analysis Summary ({results.length})
          </h4>
          {results.map((r) => (
            <div
              key={r.documentId}
              className="rounded-xl border border-border bg-muted/20 p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{r.title}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {r.filename} · {r.fileType.toUpperCase()} · {formatFileSize(r.fileSize)}
                    {r.worksheetCount ? ` · ${r.worksheetCount} worksheet(s)` : ""}
                    {r.totalRowsExtracted ? ` · ${r.totalRowsExtracted} extracted rows` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${processingBadgeClass(r.processingStatus)}`}
                  >
                    {formatProcessingLabel(r.processingStatus)}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${classificationBadgeClass(r.classificationStatus)}`}
                  >
                    {formatClassificationLabel(r.classificationStatus)}
                  </span>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                <span>
                  Suggested Category:{" "}
                  <strong className="text-foreground">
                    {r.suggestedSection
                      ? `${sectionLabel(r.suggestedSection)}${r.suggestedSubcategory ? ` · ${r.suggestedSubcategory}` : ""}`
                      : "Needs manual categorization"}
                  </strong>
                  {typeof r.classificationConfidence === "number" && r.suggestedSection
                    ? ` (${r.classificationConfidence}% confidence)`
                    : ""}
                </span>
                <span>
                  Location Hint:{" "}
                  <strong className="text-foreground">
                    {r.suggestedLocation?.assemblyConstituency
                      ? [
                          r.suggestedLocation.assemblyConstituency,
                          r.suggestedLocation.mandalOrMunicipality,
                          r.suggestedLocation.villageOrGp,
                        ]
                          .filter(Boolean)
                          .join(" → ")
                      : r.suggestedLocation?.locationAssignmentStatus ===
                          "parliamentary_wide"
                        ? "Narasaraopet Parliamentary Constituency"
                        : "Unassigned (assign during review)"}
                  </strong>
                </span>
              </div>

              {r.isMixedDocument && (r.detectedGroups || []).length > 1 && (
                <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-300">
                    <Layers className="size-3.5" />
                    Mixed workbook detected ({r.detectedGroups?.length} distinct groups preserved on one original file):
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(r.detectedGroups || []).map((grp) => (
                      <span
                        key={grp.groupId}
                        className="rounded border border-border bg-card px-2 py-0.5 text-[10px] text-foreground"
                      >
                        {grp.worksheetName || grp.title} →{" "}
                        {sectionLabel(grp.suggestedSection)}
                        {grp.suggestedTargetModule ? ` (${grp.suggestedTargetModule})` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {r.duplicateChecksumWarning && (
                <p className="mt-1.5 text-[11px] text-amber-400">
                  Duplicate file notice: matches existing document &ldquo;{r.duplicateChecksumWarning.title}&rdquo;.
                </p>
              )}

              {r.extractionError && (
                <p className="mt-1.5 text-[11px] text-amber-300">
                  {r.extractionError} Original file is safely preserved and downloadable.
                </p>
              )}

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {r.classificationStatus !== "categorized" && r.suggestedSection && (
                  <button
                    type="button"
                    disabled={confirmingId === r.documentId}
                    onClick={() => void handleQuickConfirm(r)}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    <CheckCircle2 className="size-3" />
                    {confirmingId === r.documentId ? "Confirming…" : "Confirm Suggested Category"}
                  </button>
                )}
                {onInspectDocument && (
                  <button
                    type="button"
                    onClick={() => onInspectDocument(r.documentId)}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium text-foreground hover:bg-muted"
                  >
                    Open Review &amp; Details
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenReviewQueue}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-muted/40 px-2.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                >
                  Go to Review Queue
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
