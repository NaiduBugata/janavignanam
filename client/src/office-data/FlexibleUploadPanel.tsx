import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { GeoCascadeFilter } from "./GeoCascadeFilter";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import {
  emptyGeoFilter,
  formatFileSize,
  formatProcessingLabel,
  processingBadgeClass,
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
}

interface QueuedFile {
  id: string;
  file: File;
  title: string;
}

const ACCEPTED_EXTENSIONS =
  ".xlsx,.xls,.csv,.pdf,.docx,.doc,.jpg,.jpeg,.png";

const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#1e3a5f]/20";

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
}: FlexibleUploadPanelProps) {
  const category = useMemo(
    () =>
      section.categories.find((c) => c.id === categoryId) ||
      section.categories[0],
    [section, categoryId],
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [queuedFiles, setQueuedFiles] = useState<QueuedFile[]>([]);
  const [singleTitle, setSingleTitle] = useState("");
  const [isDragging, setIsDragging] = useState(false);

  const [department, setDepartment] = useState("");
  const [sourceAuthority, setSourceAuthority] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [geographicalScope, setGeographicalScope] = useState("");
  const [reportingPeriodStart, setReportingPeriodStart] = useState("");
  const [reportingPeriodEnd, setReportingPeriodEnd] = useState("");
  const [description, setDescription] = useState("");
  const [confidentiality, setConfidentiality] = useState("internal");

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadedResults, setUploadedResults] = useState<
    FlexibleUploadedDocumentItem[]
  >([]);
  const [showAdvancedMapper, setShowAdvancedMapper] = useState(false);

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

  const handleUpload = async () => {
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

    setError("");
    setNotice("");
    setUploading(true);
    try {
      const fd = new FormData();
      const effectiveTitles = queuedFiles.map((q, idx) =>
        queuedFiles.length === 1 && idx === 0
          ? singleTitle.trim() || q.title
          : q.title.trim() || titleFromFilename(q.file.name),
      );
      for (const item of queuedFiles) {
        fd.append("files", item.file);
      }
      fd.append("section", section.id);
      fd.append("category", category.id);
      if (queuedFiles.length === 1 && effectiveTitles[0]) {
        fd.append("title", effectiveTitles[0]);
      }
      fd.append("titles", JSON.stringify(effectiveTitles));
      if (department.trim()) fd.append("department", department.trim());
      if (sourceAuthority.trim()) {
        fd.append("sourceAuthority", sourceAuthority.trim());
      }
      if (geo.state) fd.append("state", geo.state);
      if (geo.district) fd.append("district", geo.district);
      if (geo.parliamentaryConstituency) {
        fd.append("parliamentaryConstituency", geo.parliamentaryConstituency);
      }
      if (geo.assemblyConstituency) {
        fd.append("assemblyConstituency", geo.assemblyConstituency);
      }
      if (geo.mandalOrMunicipality) {
        fd.append("mandalOrMunicipality", geo.mandalOrMunicipality);
      }
      if (geo.villageOrGp) fd.append("villageOrGp", geo.villageOrGp);
      if (geo.wardOrSecretariat) {
        fd.append("wardOrSecretariat", geo.wardOrSecretariat);
      }
      if (geographicalScope.trim()) {
        fd.append("geographicalScope", geographicalScope.trim());
      }
      if (reportingPeriodStart) {
        fd.append("reportingPeriodStart", reportingPeriodStart);
      }
      if (reportingPeriodEnd) {
        fd.append("reportingPeriodEnd", reportingPeriodEnd);
      }
      if (description.trim()) fd.append("description", description.trim());
      fd.append("confidentiality", confidentiality);

      const res = await officeDataApi.flexibleUploadDocuments(token, fd);
      setUploadedResults(res.documents || []);
      setQueuedFiles([]);
      setSingleTitle("");
      setNotice(
        `Saved ${res.uploadedCount} document${res.uploadedCount === 1 ? "" : "s"} securely. You can inspect, edit, or download them anytime in Uploaded Documents.`,
      );
      onUploaded();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to upload documents.",
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Upload Office Documents — {section.label}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Upload Excel, CSV, PDF, Word, or image files in their existing office format.
            </p>
          </div>
          {section.id !== "official_documents" && (
            <button
              type="button"
              onClick={() => void handleDownloadTemplate()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="size-3.5" />
              Download Sample Template
            </button>
          )}
        </div>

        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
          You can upload your existing office documents in any format supported below. Using the sample template is optional.
        </div>

        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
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
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Document Title {queuedFiles.length <= 1 ? "(auto-filled from filename)" : "(per-file below)"}
            </label>
            <input
              type="text"
              value={queuedFiles.length > 1 ? `${queuedFiles.length} files queued` : singleTitle}
              disabled={queuedFiles.length > 1}
              onChange={(e) => setSingleTitle(e.target.value)}
              placeholder="Auto-filled when you pick a file"
              className={`${inputCls} disabled:bg-slate-50 disabled:text-slate-500`}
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

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Department <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              type="text"
              list="flex-upload-departments"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="e.g. Rural Water Supply, DRDA"
              className={inputCls}
            />
            <datalist id="flex-upload-departments">
              {(catalog.departments || []).map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Source Authority <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              type="text"
              value={sourceAuthority}
              onChange={(e) => setSourceAuthority(e.target.value)}
              placeholder="e.g. District Collector Office, Ministry"
              className={inputCls}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Period Start <span className="font-normal text-slate-400">(opt.)</span>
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
                Period End <span className="font-normal text-slate-400">(opt.)</span>
              </label>
              <input
                type="date"
                value={reportingPeriodEnd}
                onChange={(e) => setReportingPeriodEnd(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700">
              Geographical Scope <span className="font-normal text-slate-500">(optional — can be added or updated later)</span>
            </span>
          </div>
          <GeoCascadeFilter
            geography={catalog.geography}
            value={geo}
            onChange={setGeo}
          />
          <input
            type="text"
            value={geographicalScope}
            onChange={(e) => setGeographicalScope(e.target.value)}
            placeholder="Optional multi-mandal / constituency-wide scope note (e.g. All 7 assembly constituencies)"
            className={inputCls}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Description or Remarks <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional summary, GO context, or remarks about the uploaded files..."
            className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-900 outline-none focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#1e3a5f]/20"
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
              ? "border-[#1e3a5f] bg-[#1e3a5f]/5"
              : "border-slate-300 bg-slate-50/50 hover:border-slate-400"
          }`}
        >
          <Upload className="mb-2 size-7 text-[#1e3a5f]" />
          <p className="text-sm font-medium text-slate-800">
            Drag and drop single or multiple office files here
          </p>
          <p className="mt-1 text-xs text-slate-500">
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
            className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-800 hover:bg-slate-100"
          >
            <FolderOpen className="size-3.5" />
            Browse Files
          </button>
        </div>

        {queuedFiles.length > 0 && (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-700">
              Selected Files ({queuedFiles.length})
            </p>
            <div className="space-y-2">
              {queuedFiles.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <FileText className="size-4 shrink-0 text-[#1e3a5f]" />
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
                        className="h-7 w-full rounded border border-slate-200 px-2 text-xs text-slate-900"
                      />
                    ) : (
                      <p className="truncate text-xs font-medium text-slate-800">
                        {item.file.name}
                      </p>
                    )}
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {item.file.name} · {formatFileSize(item.file.size)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeFile(item.id)}
                    aria-label={`Remove ${item.file.name}`}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <XCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0 text-emerald-700" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              onClick={onOpenDocuments}
              className="rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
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
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1e3a5f] px-5 text-xs font-medium text-white hover:bg-[#172e4c] disabled:opacity-50"
          >
            <Upload className="size-3.5" />
            {uploading
              ? "Uploading & Processing…"
              : queuedFiles.length > 1
                ? `Upload ${queuedFiles.length} Files`
                : "Upload Document"}
          </button>

          {section.id !== "official_documents" && (
            <button
              type="button"
              onClick={() => setShowAdvancedMapper((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#1e3a5f]"
            >
              <FileSpreadsheet className="size-3.5" />
              Advanced: Structured Excel Row Importer
              {showAdvancedMapper ? (
                <ChevronUp className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          )}
        </div>

        {uploadedResults.length > 0 && (
          <div className="space-y-2 border-t border-slate-200 pt-4">
            <p className="text-xs font-semibold text-slate-700">
              Latest Upload Results
            </p>
            <div className="space-y-2">
              {uploadedResults.map((doc) => (
                <div
                  key={doc.documentId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">
                      {doc.title}{" "}
                      <span className="font-normal text-slate-500">
                        ({doc.filename} · {formatFileSize(doc.fileSize)})
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      {doc.worksheetCount !== undefined
                        ? `${doc.worksheetCount} worksheet(s), ${doc.totalRowsExtracted ?? 0} row(s) preserved`
                        : `${doc.candidateCount ?? 0} structured candidate(s) extracted`}
                      {doc.extractionError ? ` — ${doc.extractionError}` : ""}
                    </p>
                    {doc.duplicateChecksumWarning && (
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-700">
                        <AlertTriangle className="size-3 shrink-0" />
                        Identical file checksum already exists: &ldquo;
                        {doc.duplicateChecksumWarning.title}&rdquo;.
                      </p>
                    )}
                  </div>
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${processingBadgeClass(doc.processingStatus)}`}
                  >
                    {formatProcessingLabel(doc.processingStatus)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {showAdvancedMapper && section.id !== "official_documents" && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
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
