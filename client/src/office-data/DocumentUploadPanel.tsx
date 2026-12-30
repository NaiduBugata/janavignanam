import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileText, ShieldAlert, Upload } from "lucide-react";
import { officeDataApi } from "./officeDataApi";
import { GeoCascadeFilter } from "./GeoCascadeFilter";
import {
  emptyGeoFilter,
  type DocumentUploadResponse,
  type ExtractedCandidate,
  type GeoFilterValue,
  type OfficeDataCatalog,
  type OfficeSectionDefinition,
} from "./officeDataTypes";

interface DocumentUploadPanelProps {
  token: string;
  catalog: OfficeDataCatalog;
  section: OfficeSectionDefinition;
  categoryId: string;
  onCommitted: () => void;
}

const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

export function DocumentUploadPanel({
  token,
  catalog,
  section,
  categoryId,
  onCommitted,
}: DocumentUploadPanelProps) {
  const docSection =
    catalog.sections.find((s) => s.id === "official_documents") || section;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [docCategory, setDocCategory] = useState(
    section.id === "official_documents" ? categoryId : "supporting_document",
  );
  const [title, setTitle] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [issuingAuthority, setIssuingAuthority] = useState("");
  const [issuingDepartment, setIssuingDepartment] = useState("");
  const [documentDate, setDocumentDate] = useState("");
  const [confidentiality, setConfidentiality] = useState("internal");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });

  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<DocumentUploadResponse | null>(null);
  const [selectedCandidateIndices, setSelectedCandidateIndices] = useState<
    number[]
  >([]);
  const [candidates, setCandidates] = useState<ExtractedCandidate[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const handleUpload = async () => {
    if (!file) {
      setError("Drop or browse a PDF, DOCX, JPG, or PNG file.");
      return;
    }
    setError("");
    setNotice("");
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("documentCategory", docCategory);
      if (title.trim()) fd.append("title", title.trim());
      if (referenceNumber.trim())
        fd.append("referenceNumber", referenceNumber.trim());
      if (issuingAuthority.trim())
        fd.append("issuingAuthority", issuingAuthority.trim());
      if (issuingDepartment.trim())
        fd.append("issuingDepartment", issuingDepartment.trim());
      if (documentDate) fd.append("documentDate", documentDate);
      fd.append("confidentiality", confidentiality);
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
      if (section.id !== "official_documents") {
        fd.append("targetSection", section.id);
        fd.append("targetCategory", categoryId);
      }

      const res = await officeDataApi.uploadDocument(token, fd);
      setResult(res);
      setCandidates(res.extraction.candidates || []);
      setSelectedCandidateIndices(
        (res.extraction.candidates || []).map((_, idx) => idx),
      );
      setNotice(
        `Document stored securely (${res.documentId.slice(0, 8)}). Review extracted text and candidate records below before saving.`,
      );
      onCommitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Document upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleCommitCandidates = async () => {
    if (!result) return;
    const picked = candidates.filter((_, idx) =>
      selectedCandidateIndices.includes(idx),
    );
    if (!picked.length) {
      setError("Select at least one extracted record candidate to save.");
      return;
    }
    setError("");
    setCommitting(true);
    try {
      const res = await officeDataApi.commitDocumentCandidates(
        token,
        result.documentId,
        picked,
      );
      setNotice(
        `Saved ${res.created.length} structured record(s) as Pending Verification linked to this document.${res.errors.length ? ` (${res.errors.length} failed validation)` : ""}`,
      );
      setResult(null);
      setCandidates([]);
      setFile(null);
      onCommitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save candidates");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="border-b border-slate-200 pb-3">
          <h3 className="font-display text-base font-semibold text-slate-900">
            PDF & Official Document Upload
          </h3>
          <p className="text-xs text-slate-500">
            Supports digital & scanned PDFs (with OCR fallback), DOCX, JPG, and
            PNG. Original documents are retained securely; extracted records
            require human confirmation.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Document Category
            </label>
            <select
              value={docCategory}
              onChange={(e) => setDocCategory(e.target.value)}
              className={inputCls}
            >
              {docSection.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Confidentiality Classification
            </label>
            <select
              value={confidentiality}
              onChange={(e) => setConfidentiality(e.target.value)}
              className={inputCls}
            >
              {catalog.statuses.confidentiality.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Document Title (Optional)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Auto-detected if blank"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Reference / GO Number
            </label>
            <input
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Source / Issuing Authority
            </label>
            <input
              type="text"
              value={issuingAuthority}
              onChange={(e) => setIssuingAuthority(e.target.value)}
              placeholder="e.g., District Collector / Ministry"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Department
            </label>
            <input
              type="text"
              list="od-doc-depts"
              value={issuingDepartment}
              onChange={(e) => setIssuingDepartment(e.target.value)}
              placeholder="Select or type department"
              className={inputCls}
            />
            <datalist id="od-doc-depts">
              {(catalog.departments || []).map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Document Date
            </label>
            <input
              type="date"
              value={documentDate}
              onChange={(e) => setDocumentDate(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>

        <GeoCascadeFilter
          geography={catalog.geography}
          value={geo}
          onChange={setGeo}
          compact
          title="Document Geographical Scope"
        />

        {/* Drag and Drop / Browse Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) setFile(dropped);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
            isDragging
              ? "border-primary bg-primary/5"
              : "border-slate-300 bg-slate-50/70 hover:border-primary/60 hover:bg-slate-50"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.jpg,.jpeg,.png"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
          <FileText className="mb-2 size-8 text-primary" />
          <p className="text-sm font-medium text-slate-800">
            {file
              ? `Selected: ${file.name} (${Math.round(file.size / 1024)} KB)`
              : "Drag and drop PDF, DOCX, JPG, or PNG here, or click to browse"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Maximum file size 15 MB
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            <CheckCircle2 className="size-4 shrink-0" />
            {notice}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={uploading || !file}
            onClick={() => void handleUpload()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            <Upload className="size-3.5" />
            {uploading
              ? "Uploading & Extracting…"
              : "Upload Document & Extract"}
          </button>
        </div>
      </div>

      {result && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="size-5 text-primary" />
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Extraction Preview (Human Review Required)
                </h4>
                <p className="text-xs text-slate-500">
                  Status: {result.extraction.status} | Confidence:{" "}
                  {result.extraction.confidence}% | Pages:{" "}
                  {result.extraction.pageCount}{" "}
                  {result.extraction.scannedDetected ? "| Scanned PDF" : ""}{" "}
                  {result.extraction.ocrUsed ? "| OCR Applied" : ""}
                </p>
              </div>
            </div>
            {result.duplicateChecksumWarning && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] text-amber-800">
                <AlertTriangle className="size-3.5" />
                Checksum matches existing doc:{" "}
                {result.duplicateChecksumWarning.title}
              </span>
            )}
          </div>

          {result.extraction.errorMessage && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <ShieldAlert className="size-4 shrink-0" />
              {result.extraction.errorMessage}
            </div>
          )}

          {result.extraction.extractedTextPreview && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Extracted Text (Stored separately from verified structured records)
              </label>
              <pre className="max-h-44 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] whitespace-pre-wrap text-slate-800">
                {result.extraction.extractedTextPreview}
              </pre>
            </div>
          )}

          {candidates.length > 0 ? (
            <div className="space-y-3">
              <p className="text-xs font-medium text-slate-700">
                Extracted Record Candidates ({candidates.length}) — Review before
                saving as Pending Verification:
              </p>
              <div className="space-y-2">
                {candidates.map((cand, idx) => {
                  const checked = selectedCandidateIndices.includes(idx);
                  return (
                    <div
                      key={idx}
                      className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedCandidateIndices((prev) =>
                                e.target.checked
                                  ? [...prev, idx]
                                  : prev.filter((x) => x !== idx),
                              );
                            }}
                          />
                          <span>
                            {cand.section} / {cand.category}
                          </span>
                        </label>
                        <span className="text-[11px] text-slate-500">
                          Page {cand.pageNumber} | Confidence: {cand.confidence}%
                        </span>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {Object.entries(cand.fields).map(([k, v]) => (
                          <div key={k}>
                            <span className="text-[10px] text-slate-500">
                              {k}
                            </span>
                            <input
                              type="text"
                              value={v == null ? "" : String(v)}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCandidates((prev) =>
                                  prev.map((item, cIdx) =>
                                    cIdx === idx
                                      ? {
                                          ...item,
                                          fields: {
                                            ...item.fields,
                                            [k]: val,
                                          },
                                        }
                                      : item,
                                  ),
                                );
                              }}
                              className="h-7 w-full rounded border border-slate-200 bg-white px-2 text-xs text-slate-900"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={committing || selectedCandidateIndices.length === 0}
                  onClick={() => void handleCommitCandidates()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  <CheckCircle2 className="size-3.5" />
                  {committing
                    ? "Saving…"
                    : `Save ${selectedCandidateIndices.length} Candidate(s)`}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              No tabular/structured rows were automatically extracted from this
              document. The document is safely stored in Official Documents and
              can be linked to any manual record.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
