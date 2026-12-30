import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  XCircle,
} from "lucide-react";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import { GeoCascadeFilter } from "./GeoCascadeFilter";
import {
  emptyGeoFilter,
  type GeoFilterValue,
  type OfficeDataCatalog,
  type OfficeSectionDefinition,
  type StagedBatchResponse,
} from "./officeDataTypes";

interface SpreadsheetUploadPanelProps {
  token: string;
  section: OfficeSectionDefinition;
  categoryId: string;
  geography: OfficeDataCatalog["geography"];
  departments?: string[];
  onCategoryChange: (catId: string) => void;
  onCommitted: () => void;
}

const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

export function SpreadsheetUploadPanel({
  token,
  section,
  categoryId,
  geography,
  departments = [],
  onCategoryChange,
  onCommitted,
}: SpreadsheetUploadPanelProps) {
  const category = useMemo(
    () =>
      section.categories.find((c) => c.id === categoryId) ||
      section.categories[0],
    [section, categoryId],
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [defaultGeo, setDefaultGeo] = useState<GeoFilterValue>({
    ...emptyGeoFilter,
  });
  const [defaultDepartment, setDefaultDepartment] = useState("");
  const [defaultSourceAuthority, setDefaultSourceAuthority] = useState("");
  const [reportingPeriodStart, setReportingPeriodStart] = useState("");
  const [reportingPeriodEnd, setReportingPeriodEnd] = useState("");

  const [staging, setStaging] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [staged, setStaged] = useState<StagedBatchResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [selectedSheet, setSelectedSheet] = useState("");
  const [headerRowIndex, setHeaderRowIndex] = useState<number>(0);
  const [excludedRows, setExcludedRows] = useState<number[]>([]);
  const [rowOverrides, setRowOverrides] = useState<
    Record<number, Record<string, unknown>>
  >({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const buildDefaultPayload = (): Record<string, unknown> => ({
    ...defaultGeo,
    ...(defaultDepartment.trim()
      ? {
          department: defaultDepartment.trim(),
          responsibleDepartment: defaultDepartment.trim(),
        }
      : {}),
    ...(defaultSourceAuthority.trim()
      ? { sourceAuthority: defaultSourceAuthority.trim() }
      : {}),
    ...(reportingPeriodStart ? { reportingPeriodStart } : {}),
    ...(reportingPeriodEnd ? { reportingPeriodEnd } : {}),
  });

  const handleDownloadTemplate = async () => {
    setError("");
    try {
      await downloadAuthedFile(
        `/api/office-data/templates/${encodeURIComponent(section.id)}/${encodeURIComponent(category.id)}`,
        token,
        `${section.id}_${category.id}_template.xlsx`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to download template",
      );
    }
  };

  const handleStage = async () => {
    if (!file) {
      setError("Drop or browse an .xlsx, .xls, or .csv file first.");
      return;
    }
    setError("");
    setNotice("");
    setStaging(true);
    try {
      const res = await officeDataApi.stageSpreadsheet(token, file, {
        section: section.id,
        category: category.id,
        defaultLocation: buildDefaultPayload(),
      });
      setStaged(res);
      setMapping(res.columnMapping || {});
      setSelectedSheet(res.selectedWorksheet);
      const sheetMeta = res.worksheets.find(
        (w) => w.name === res.selectedWorksheet,
      );
      setHeaderRowIndex(sheetMeta?.headerRowIndex ?? 0);
      setExcludedRows([]);
      setRowOverrides({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to stage file");
    } finally {
      setStaging(false);
    }
  };

  const handleRecalculate = async (
    nextSheet = selectedSheet,
    nextHeaderIdx = headerRowIndex,
    nextMapping = mapping,
    nextExcluded = excludedRows,
    nextOverrides = rowOverrides,
  ) => {
    if (!staged) return;
    setError("");
    setStaging(true);
    try {
      const res = await officeDataApi.previewSpreadsheetBatch(
        token,
        staged.batchId,
        {
          worksheetName: nextSheet,
          headerRowIndex: nextHeaderIdx,
          columnMapping: nextMapping,
          defaultLocation: buildDefaultPayload(),
          rowOverrides: nextOverrides,
          excludedRowIndices: nextExcluded,
        },
      );
      setStaged((prev) =>
        prev
          ? {
              ...prev,
              selectedWorksheet: res.selectedWorksheet,
              columnMapping: res.columnMapping,
              summary: res.summary,
              rows: res.rows,
            }
          : prev,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to refresh preview",
      );
    } finally {
      setStaging(false);
    }
  };

  const handleCommit = async (saveMode: "valid_only" | "include_conflicts") => {
    if (!staged) return;
    setError("");
    setCommitting(true);
    try {
      const res = await officeDataApi.commitSpreadsheetBatch(
        token,
        staged.batchId,
        {
          saveMode,
          excludedRowIndices: excludedRows,
        },
      );
      setNotice(
        `Import ${res.processingStatus}: ${res.imported} saved as Pending Verification, ${res.duplicates} duplicates skipped, ${res.conflicts} conflicts flagged, ${res.failed} failed.`,
      );
      setStaged(null);
      setFile(null);
      onCommitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Commit failed");
    } finally {
      setCommitting(false);
    }
  };

  const handleCancel = async () => {
    if (!staged) return;
    try {
      await officeDataApi.cancelSpreadsheetBatch(token, staged.batchId);
    } catch {
      // ignore
    }
    setStaged(null);
    setNotice("Staged import cancelled. No records were committed.");
  };

  const activeSheetMeta = staged?.worksheets.find(
    (w) => w.name === selectedSheet,
  );

  const showReportingPeriod =
    section.id === "welfare_financial" ||
    section.id === "development_projects" ||
    section.id === "mp_activities";

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Excel & CSV Upload
            </h3>
            <p className="text-xs text-slate-500">
              Upload office workbooks (.xlsx, .xls, .csv) or download a
              category template. All rows are validated and previewed before saving.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadTemplate()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="size-3.5" />
            Download Excel Template
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Data Category
            </label>
            <select
              value={category.id}
              onChange={(e) => onCategoryChange(e.target.value)}
              className={inputCls}
            >
              {section.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Department (Optional Default)
            </label>
            <input
              type="text"
              list="od-upload-depts"
              value={defaultDepartment}
              onChange={(e) => setDefaultDepartment(e.target.value)}
              placeholder="Select or type department"
              className={inputCls}
            />
            <datalist id="od-upload-depts">
              {departments.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Source Authority (Optional Default)
            </label>
            <input
              type="text"
              value={defaultSourceAuthority}
              onChange={(e) => setDefaultSourceAuthority(e.target.value)}
              placeholder="e.g., District Administration / Dept"
              className={inputCls}
            />
          </div>
          {showReportingPeriod && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Reporting Period Start (Optional)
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
                  Reporting Period End (Optional)
                </label>
                <input
                  type="date"
                  value={reportingPeriodEnd}
                  onChange={(e) => setReportingPeriodEnd(e.target.value)}
                  className={inputCls}
                />
              </div>
            </>
          )}
        </div>

        <GeoCascadeFilter
          geography={geography}
          value={defaultGeo}
          onChange={setDefaultGeo}
          compact
          title="Geographical Scope (Default for rows without explicit location columns)"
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
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
          <FileSpreadsheet className="mb-2 size-8 text-primary" />
          <p className="text-sm font-medium text-slate-800">
            {file
              ? `Selected: ${file.name} (${Math.round(file.size / 1024)} KB)`
              : "Drag and drop Excel or CSV file here, or click to browse"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Supports .xlsx, .xls, and .csv up to 15 MB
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
            disabled={staging || !file}
            onClick={() => void handleStage()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            <Upload className="size-3.5" />
            {staging ? "Parsing & Validating…" : "Preview & Validate Import"}
          </button>
        </div>
      </div>

      {staged && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="size-5 text-primary" />
              <div>
                <h4 className="text-sm font-medium text-slate-900">
                  Preview: {staged.filename} ({staged.fileType.toUpperCase()})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Batch ID: {staged.batchId} | SHA-256:{" "}
                  {staged.fileChecksum.slice(0, 16)}…
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={staging}
                onClick={() => void handleRecalculate()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="size-3.5" />
                Re-validate Preview
              </button>
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleCancel()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 px-2.5 text-xs text-red-700 hover:bg-red-50"
              >
                <XCircle className="size-3.5" />
                Cancel Import
              </button>
            </div>
          </div>

          {staged.duplicateFileWarning && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertTriangle className="size-4 shrink-0" />
              A file with this identical SHA-256 checksum was previously
              imported ({staged.duplicateFileWarning.filename}). Duplicate rows
              will be skipped automatically.
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Worksheet ({staged.worksheets.length} detected)
              </label>
              <select
                value={selectedSheet}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedSheet(next);
                  const meta = staged.worksheets.find((w) => w.name === next);
                  const hIdx = meta?.headerRowIndex ?? 0;
                  setHeaderRowIndex(hIdx);
                  void handleRecalculate(next, hIdx, {});
                }}
                className={inputCls}
              >
                {staged.worksheets.map((w) => (
                  <option key={w.name} value={w.name}>
                    {w.name} ({w.rowCount} rows)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Header Row (1-indexed)
              </label>
              <input
                type="number"
                min={1}
                value={headerRowIndex + 1}
                onChange={(e) => {
                  const idx = Math.max(0, Number(e.target.value) - 1);
                  setHeaderRowIndex(idx);
                }}
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            {[
              { label: "Total", value: staged.summary.total, cls: "bg-slate-50 text-slate-800" },
              { label: "Valid", value: staged.summary.valid, cls: "bg-emerald-50 text-emerald-700" },
              { label: "Invalid", value: staged.summary.invalid, cls: "bg-red-50 text-red-700" },
              { label: "Duplicates", value: staged.summary.duplicate, cls: "bg-amber-50 text-amber-800" },
              { label: "Conflicts", value: staged.summary.conflict, cls: "bg-rose-50 text-rose-700" },
              { label: "Unmapped Geo", value: staged.summary.unmappedLocations, cls: "bg-sky-50 text-sky-700" },
            ].map((s) => (
              <div key={s.label} className={`rounded-lg border border-slate-200 p-2.5 ${s.cls}`}>
                <p className="text-[11px] opacity-80">{s.label}</p>
                <p className="text-lg font-semibold tabular-nums">{s.value}</p>
              </div>
            ))}
          </div>

          {activeSheetMeta && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="mb-2 text-xs font-medium text-slate-700">
                Column Mapping (Adjust if needed and click Re-validate)
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {activeSheetMeta.headers.map((header) => (
                  <div key={header} className="space-y-1">
                    <span className="block truncate text-[11px] text-slate-500" title={header}>
                      {header}
                    </span>
                    <select
                      value={mapping[header] || ""}
                      onChange={(e) =>
                        setMapping((prev) => ({
                          ...prev,
                          [header]: e.target.value,
                        }))
                      }
                      className={inputCls}
                    >
                      <option value="">— Ignore column —</option>
                      {section.fields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-600">
                <tr>
                  <th className="p-2">Exclude</th>
                  <th className="p-2">Row</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Location</th>
                  <th className="p-2">Mapped Fields Preview</th>
                  <th className="p-2">Validation / Conflicts</th>
                </tr>
              </thead>
              <tbody>
                {staged.rows.slice(0, 150).map((row) => {
                  const isExcluded = excludedRows.includes(row.rowIndex);
                  return (
                    <tr
                      key={row.rowIndex}
                      className={`border-t border-slate-200 ${isExcluded ? "opacity-40" : ""}`}
                    >
                      <td className="p-2">
                        <input
                          type="checkbox"
                          checked={isExcluded}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...excludedRows, row.rowIndex]
                              : excludedRows.filter((i) => i !== row.rowIndex);
                            setExcludedRows(next);
                          }}
                          aria-label={`Exclude row ${row.rowNumber}`}
                        />
                      </td>
                      <td className="p-2 tabular-nums">{row.rowNumber}</td>
                      <td className="p-2">
                        <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] font-medium">
                          {row.status}
                        </span>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={String(
                            rowOverrides[row.rowIndex]?.assemblyConstituency ??
                              row.normalized.assemblyConstituency ??
                              "",
                          )}
                          placeholder="Constituency"
                          onChange={(e) =>
                            setRowOverrides((prev) => ({
                              ...prev,
                              [row.rowIndex]: {
                                ...(prev[row.rowIndex] || {}),
                                assemblyConstituency: e.target.value,
                              },
                            }))
                          }
                          className="h-7 w-28 rounded border border-slate-200 bg-white px-1.5 text-[11px]"
                        />
                      </td>
                      <td className="p-2 max-w-xs truncate">
                        {Object.entries(row.normalized)
                          .filter(
                            ([k, v]) =>
                              k !== "category" &&
                              k !== "isConfidential" &&
                              v !== null &&
                              v !== undefined &&
                              v !== "",
                          )
                          .slice(0, 4)
                          .map(([k, v]) => `${k}: ${String(v)}`)
                          .join(" | ")}
                      </td>
                      <td className="p-2 text-[11px]">
                        {row.errors.length > 0 && (
                          <span className="text-red-700">
                            {row.errors.join("; ")}
                          </span>
                        )}
                        {row.conflictingFields?.length ? (
                          <span className="text-rose-700">
                            Conflicts:{" "}
                            {row.conflictingFields
                              .map((c) => `${c.label} (${c.existingValue} vs ${c.incomingValue})`)
                              .join(", ")}
                          </span>
                        ) : null}
                        {row.warnings.length > 0 && row.errors.length === 0 && (
                          <span className="text-amber-700">
                            {row.warnings.join("; ")}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={committing || staged.summary.valid === 0}
              onClick={() => void handleCommit("valid_only")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              <CheckCircle2 className="size-3.5" />
              {committing
                ? "Importing…"
                : `Confirm & Save ${staged.summary.valid} Valid Rows`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
