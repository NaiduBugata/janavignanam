import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  Download,
  Eye,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { usePermissions } from "@/iam/PermissionsContext";
import { GeoCascadeFilter } from "./GeoCascadeFilter";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import { RecordDetailsDrawer } from "./RecordDetailsDrawer";
import {
  emptyGeoFilter,
  formatInrDisplay,
  formatVerificationLabel,
  verificationBadgeClass,
  type GeoFilterValue,
  type OfficeDataCatalog,
  type OfficeRecordItem,
  type OfficeSectionDefinition,
} from "./officeDataTypes";

interface StoredRecordsPanelProps {
  token: string;
  catalog: OfficeDataCatalog;
  section: OfficeSectionDefinition;
  selectedCategory: string;
  onCategoryChange: (catId: string) => void;
  refreshSignal: number;
  onMutated: () => void;
}

const inputCls =
  "h-9 w-full rounded-lg border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring";

export function StoredRecordsPanel({
  token,
  catalog,
  section,
  selectedCategory,
  onCategoryChange,
  refreshSignal,
  onMutated,
}: StoredRecordsPanelProps) {
  const { hasPermission } = usePermissions();
  const canVerify = hasPermission("office_data.verify");
  const canExport = hasPermission("office_data.export");

  const [q, setQ] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [verificationStatus, setVerificationStatus] = useState("");
  const [department, setDepartment] = useState("");
  const [scheme, setScheme] = useState("");
  const [fundingAuthority, setFundingAuthority] = useState("");
  const [financialYear, setFinancialYear] = useState("");
  const [projectStatus, setProjectStatus] = useState("");
  const [uploadedBy, setUploadedBy] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState("updatedAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const [rows, setRows] = useState<OfficeRecordItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [exportColumns, setExportColumns] = useState<string[]>([]);

  const tableFields = useMemo(() => {
    const preferred = section.fields.filter((f) => f.showInTable);
    return (preferred.length ? preferred : section.fields).slice(0, 6);
  }, [section]);

  useEffect(() => {
    setPage(1);
    setSelectedIds([]);
    setExportColumns(tableFields.map((f) => f.key));
  }, [section.id, tableFields]);

  const buildFilterParams = useCallback(
    (pageOverride?: number) => ({
      section: section.id,
      category: selectedCategory || undefined,
      q: q.trim() || undefined,
      state: geo.state.trim() || undefined,
      district: geo.district.trim() || undefined,
      parliamentaryConstituency: geo.parliamentaryConstituency.trim() || undefined,
      assemblyConstituency: geo.assemblyConstituency.trim() || undefined,
      mandalOrMunicipality: geo.mandalOrMunicipality.trim() || undefined,
      villageOrGp: geo.villageOrGp.trim() || undefined,
      wardOrSecretariat: geo.wardOrSecretariat.trim() || undefined,
      verificationStatus: verificationStatus || undefined,
      department: department.trim() || undefined,
      scheme: scheme.trim() || undefined,
      fundingAuthority: fundingAuthority.trim() || undefined,
      financialYear: financialYear.trim() || undefined,
      projectStatus: projectStatus || undefined,
      uploadedBy: uploadedBy.trim() || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      includeArchived: includeArchived ? "true" : undefined,
      page: pageOverride ?? page,
      limit: 20,
      sortBy,
      sortDir,
    }),
    [
      section.id,
      selectedCategory,
      q,
      geo,
      verificationStatus,
      department,
      scheme,
      fundingAuthority,
      financialYear,
      projectStatus,
      uploadedBy,
      dateFrom,
      dateTo,
      includeArchived,
      page,
      sortBy,
      sortDir,
    ],
  );

  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError("");
    try {
      const res = await officeDataApi.listRecords(
        token,
        buildFilterParams(),
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      setRows(res.rows);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to fetch records");
    } finally {
      if (!ctrl.signal.aborted) {
        setLoading(false);
      }
    }
  }, [token, buildFilterParams]);

  useEffect(() => {
    void load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load, refreshSignal]);

  const resetAllFilters = () => {
    onCategoryChange("");
    setQ("");
    setGeo({ ...emptyGeoFilter });
    setVerificationStatus("");
    setDepartment("");
    setScheme("");
    setFundingAuthority("");
    setFinancialYear("");
    setProjectStatus("");
    setUploadedBy("");
    setDateFrom("");
    setDateTo("");
    setIncludeArchived(false);
    setPage(1);
  };

  const handleBulkVerify = async () => {
    if (!selectedIds.length) return;
    setError("");
    setNotice("");
    try {
      const res = await officeDataApi.bulkVerify(token, {
        section: section.id,
        ids: selectedIds,
      });
      setNotice(
        `Verified ${res.verifiedCount} record(s).${res.skipped.length ? ` Skipped ${res.skipped.length}.` : ""}`,
      );
      setSelectedIds([]);
      await load();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk verify failed");
    }
  };

  const handleExport = async (format: "xlsx" | "csv" | "pdf") => {
    setError("");
    try {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(buildFilterParams(1))) {
        if (v !== undefined && v !== "" && k !== "page" && k !== "limit") {
          params.set(k, String(v));
        }
      }
      params.set("format", format);
      if (exportColumns.length > 0) {
        params.set("columns", ["category", ...exportColumns].join(","));
      }
      if (selectedIds.length > 0) {
        params.set("selectedIds", selectedIds.join(","));
      }
      await downloadAuthedFile(
        `/api/office-data/export?${params.toString()}`,
        token,
        `office_data_${section.id}.${format}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    }
  };

  const hasDeptFilter =
    section.id === "representatives_officials" ||
    section.id === "welfare_financial" ||
    section.id === "development_projects" ||
    section.id === "mp_activities" ||
    section.id === "official_documents";
  const hasSchemeFilter =
    section.id === "welfare_financial" ||
    section.id === "development_projects";

  return (
    <div className="space-y-4">
      {/* Search & Category Controls */}
      <div className="rounded-xl border bg-card p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative lg:col-span-2">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder={`Search ${section.label.toLowerCase()}…`}
              className="h-9 w-full rounded-lg border bg-background pl-8 pr-3 text-xs outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <select
              value={selectedCategory}
              onChange={(e) => {
                onCategoryChange(e.target.value);
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="">All Categories ({section.categories.length})</option>
              {section.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <select
              value={verificationStatus}
              onChange={(e) => {
                setVerificationStatus(e.target.value);
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="">All Verification Statuses</option>
              {catalog.statuses.verification.map((st) => (
                <option key={st} value={st}>
                  {formatVerificationLabel(st)}
                </option>
              ))}
            </select>
          </div>
        </div>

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

        {/* Category-specific filters */}
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6">
          {hasDeptFilter && (
            <input
              type="text"
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setPage(1);
              }}
              placeholder="Department"
              className={inputCls}
            />
          )}
          {hasSchemeFilter && (
            <>
              <input
                type="text"
                value={scheme}
                onChange={(e) => {
                  setScheme(e.target.value);
                  setPage(1);
                }}
                placeholder="Scheme name"
                className={inputCls}
              />
              <input
                type="text"
                value={fundingAuthority}
                onChange={(e) => {
                  setFundingAuthority(e.target.value);
                  setPage(1);
                }}
                placeholder="Funding authority"
                className={inputCls}
              />
            </>
          )}
          {section.id === "welfare_financial" && (
            <input
              type="text"
              value={financialYear}
              onChange={(e) => {
                setFinancialYear(e.target.value);
                setPage(1);
              }}
              placeholder="FY (e.g. 2025-26)"
              className={inputCls}
            />
          )}
          {section.id === "development_projects" && (
            <select
              value={projectStatus}
              onChange={(e) => {
                setProjectStatus(e.target.value);
                setPage(1);
              }}
              className={inputCls}
            >
              <option value="">All Project Statuses</option>
              {catalog.statuses.project.map((ps) => (
                <option key={ps} value={ps}>
                  {ps}
                </option>
              ))}
            </select>
          )}
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            title="Date from"
            className={inputCls}
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            title="Date to"
            className={inputCls}
          />
          <input
            type="text"
            value={uploadedBy}
            onChange={(e) => {
              setUploadedBy(e.target.value);
              setPage(1);
            }}
            placeholder="Uploaded by"
            className={inputCls}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => {
                  setIncludeArchived(e.target.checked);
                  setPage(1);
                }}
              />
              Show Archived
            </label>
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 hover:bg-muted"
            >
              <RotateCcw className="size-3" />
              Clear & Reset Filters
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canVerify && selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => void handleBulkVerify()}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
              >
                <CheckSquare className="size-3.5" />
                Verify Selected ({selectedIds.length})
              </button>
            )}
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() => setShowColumnPicker((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                >
                  <SlidersHorizontal className="size-3.5" />
                  Export Columns
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("xlsx")}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                >
                  <Download className="size-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("csv")}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                >
                  <Download className="size-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("pdf")}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 hover:bg-muted"
                >
                  <Download className="size-3.5" />
                  PDF
                </button>
              </>
            )}
          </div>
        </div>

        {showColumnPicker && (
          <div className="rounded-lg border bg-muted/20 p-3 text-xs">
            <p className="mb-2 font-medium">
              Select Columns for Export ({exportColumns.length} selected):
            </p>
            <div className="flex flex-wrap gap-2">
              {section.fields.map((f) => {
                const checked = exportColumns.includes(f.key);
                return (
                  <label
                    key={f.key}
                    className="inline-flex items-center gap-1 rounded border bg-background px-2 py-1 text-[11px]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setExportColumns((prev) =>
                          e.target.checked
                            ? [...prev, f.key]
                            : prev.filter((k) => k !== f.key),
                        );
                      }}
                    />
                    {f.label}
                  </label>
                );
              })}
            </div>
          </div>
        )}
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

      {/* Records Data Table */}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-muted/50 text-muted-foreground">
            <tr>
              <th className="p-3 w-8">
                <input
                  type="checkbox"
                  checked={
                    rows.length > 0 &&
                    rows.every((r) => selectedIds.includes(r.id))
                  }
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedIds(rows.map((r) => r.id));
                    } else {
                      setSelectedIds([]);
                    }
                  }}
                  aria-label="Select all visible rows"
                />
              </th>
              <th
                className="p-3 cursor-pointer"
                onClick={() => {
                  setSortBy("category");
                  setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                }}
              >
                Category
              </th>
              {tableFields.map((f) => (
                <th key={f.key} className="p-3">
                  {f.label}
                </th>
              ))}
              <th
                className="p-3 cursor-pointer"
                onClick={() => {
                  setSortBy("verificationStatus");
                  setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                }}
              >
                Verification
              </th>
              <th
                className="p-3 cursor-pointer"
                onClick={() => {
                  setSortBy("updatedAt");
                  setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                }}
              >
                Updated
              </th>
              <th className="p-3 text-right">Details</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={tableFields.length + 5}
                  className="p-8 text-center text-muted-foreground"
                >
                  Loading records from database…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td
                  colSpan={tableFields.length + 5}
                  className="p-8 text-center text-muted-foreground"
                >
                  No records match the current filters.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  className="border-b last:border-0 hover:bg-muted/20"
                >
                  <td className="p-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(row.id)}
                      onChange={(e) => {
                        setSelectedIds((prev) =>
                          e.target.checked
                            ? [...prev, row.id]
                            : prev.filter((id) => id !== row.id),
                        );
                      }}
                      aria-label={`Select record ${row.id}`}
                    />
                  </td>
                  <td className="p-3 font-medium">
                    {section.categories.find((c) => c.id === row.category)
                      ?.label || row.category}
                  </td>
                  {tableFields.map((f) => {
                    const val = row[f.key];
                    const txt = f.isMonetary
                      ? formatInrDisplay(val)
                      : val === null || val === undefined || val === ""
                        ? "—"
                        : Array.isArray(val)
                          ? val.join(", ")
                          : String(val);
                    return (
                      <td key={f.key} className="p-3 max-w-[180px] truncate">
                        {txt}
                      </td>
                    );
                  })}
                  <td className="p-3">
                    <span
                      className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${verificationBadgeClass(row.verificationStatus)}`}
                    >
                      {formatVerificationLabel(row.verificationStatus)}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap text-[11px] text-muted-foreground">
                    {row.updatedAt
                      ? new Date(row.updatedAt).toLocaleDateString()
                      : "—"}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={() => setActiveRecordId(row.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] hover:bg-muted"
                    >
                      <Eye className="size-3" />
                      Open
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          Showing {rows.length} of {total} database record(s)
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border px-2.5 py-1 disabled:opacity-50"
          >
            Previous
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border px-2.5 py-1 disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>

      {activeRecordId && (
        <RecordDetailsDrawer
          token={token}
          section={section}
          recordId={activeRecordId}
          categoryHint={
            rows.find((r) => r.id === activeRecordId)?.category || undefined
          }
          onClose={() => setActiveRecordId(null)}
          onUpdated={() => {
            void load();
            onMutated();
          }}
        />
      )}
    </div>
  );
}
