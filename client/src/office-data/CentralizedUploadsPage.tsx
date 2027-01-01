import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  Building2,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HeartHandshake,
  Landmark,
  Layers,
  MapPin,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Table2,
  Upload,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { usePermissions } from "@/iam/PermissionsContext";
import { GrievanceUploadWorkflow } from "@/components/GrievanceUploadWorkflow";
import { CaseRecordForm } from "@/CaseRecordForm";
import { EventRecordForm } from "@/EventRecordForm";
import { SimpleRecordForm } from "@/SimpleRecordForm";
import { addBirthday, importBirthdays } from "@/mediasphere/services/birthdaysApi";
import { importVisits, templateUrl as visitsTemplateUrl } from "@/mediasphere/services/visitsApi";
import { CustomDynamicForm } from "./CustomDynamicForm";
import { CustomRecordsPanel } from "./CustomRecordsPanel";
import { CustomTemplateBuilder } from "./CustomTemplateBuilder";
import { DynamicManualForm } from "./DynamicManualForm";
import { FlexibleUploadPanel } from "./FlexibleUploadPanel";
import {
  ALL_VILLAGES_VALUE,
  ENTIRE_AC_VALUE,
  ENTIRE_PC_VALUE,
  GeoCascadeFilter,
  validateMandatoryGeoSelection,
} from "./GeoCascadeFilter";
import { officeDataApi } from "./officeDataApi";
import {
  getOrFetchCatalogSummary,
  getOrFetchCustomTemplates,
  invalidateCustomTemplatesCache,
  invalidateGeoClientCache,
  peekCachedCatalogSummary,
  peekCachedCustomTemplates,
} from "./officeDataCache";
import {
  emptyGeoFilter,
  type CustomTemplateItem,
  type ExistingImportModule,
  type GeoFilterValue,
  type ModuleImportResult,
  type OfficeDataCatalog,
  type OfficeSectionId,
} from "./officeDataTypes";
import { StoredRecordsPanel } from "./StoredRecordsPanel";
import { UploadedDocumentsPanel } from "./UploadedDocumentsPanel";

type PrimaryUploadSubtab =
  | "constituency_location"
  | "representatives_officials"
  | "welfare_financial"
  | "mp_activities"
  | "official_documents"
  | "existing_modules";

type ActionSubtab =
  | "upload"
  | "manual"
  | "documents"
  | "records"
  | "templates";

const PRIMARY_SUBTABS: Array<{
  id: PrimaryUploadSubtab;
  label: string;
  icon: typeof MapPin;
}> = [
  { id: "constituency_location", label: "Constituency & Location", icon: MapPin },
  { id: "representatives_officials", label: "Representatives & Officials", icon: Users },
  { id: "welfare_financial", label: "Welfare & Financial Data", icon: Landmark },
  { id: "mp_activities", label: "MP Office Activities", icon: Activity },
  { id: "official_documents", label: "Official Documents", icon: FileText },
  { id: "existing_modules", label: "Existing Module Imports", icon: Layers },
];

const EXISTING_MODULES: Array<{
  id: ExistingImportModule;
  label: string;
  icon: typeof MessageSquareWarning;
  officeSection: OfficeSectionId;
}> = [
  {
    id: "grievances",
    label: "Grievances",
    icon: MessageSquareWarning,
    officeSection: "official_documents",
  },
  {
    id: "projects",
    label: "Projects & Reports",
    icon: Building2,
    officeSection: "development_projects",
  },
  {
    id: "events",
    label: "Events & Follow-ups",
    icon: HeartHandshake,
    officeSection: "welfare_financial",
  },
  {
    id: "schedules",
    label: "Schedule & Visits",
    icon: CalendarClock,
    officeSection: "mp_activities",
  },
  {
    id: "birthdays",
    label: "Birthday Wishes",
    icon: Users,
    officeSection: "representatives_officials",
  },
];

export function CentralizedUploadsPage({ token }: { token: string }) {
  const { hasPermission } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialParam = searchParams.get("section");
  const initialSubtab: PrimaryUploadSubtab =
    initialParam && PRIMARY_SUBTABS.some((s) => s.id === initialParam)
      ? (initialParam as PrimaryUploadSubtab)
      : "constituency_location";
  const initialModule = (searchParams.get("module") as ExistingImportModule) || "grievances";

  const [activeSubtab, setActiveSubtab] = useState<PrimaryUploadSubtab>(initialSubtab);
  const [activeAction, setActiveAction] = useState<ActionSubtab>("upload");
  const [selectedModule, setSelectedModule] = useState<ExistingImportModule>(
    EXISTING_MODULES.some((m) => m.id === initialModule)
      ? initialModule
      : "grievances",
  );
  const [manualMode, setManualMode] = useState<"standard" | "custom">("standard");

  const [catalog, setCatalog] = useState<OfficeDataCatalog | null>(() =>
    peekCachedCatalogSummary(token),
  );
  const [customTemplates, setCustomTemplates] = useState<CustomTemplateItem[]>(
    () => peekCachedCustomTemplates(token) || [],
  );
  const [templatesLoaded, setTemplatesLoaded] = useState(() =>
    Boolean(peekCachedCustomTemplates(token)),
  );
  const [selectedCategoryBySection, setSelectedCategoryBySection] = useState<
    Record<string, string>
  >({});
  const [loading, setLoading] = useState(() => !peekCachedCatalogSummary(token));
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const loadData = useCallback(async () => {
    if (!peekCachedCatalogSummary(token)) {
      setLoading(true);
    }
    setError("");
    try {
      const cat = await getOrFetchCatalogSummary(token, () =>
        officeDataApi.getCatalog(token, "summary"),
      );
      setCatalog(cat);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Uploads catalog.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Lazy-load custom templates only when the user visits Templates or Custom Template manual entry
  useEffect(() => {
    const needsTemplates =
      activeAction === "templates" ||
      (activeAction === "manual" && manualMode === "custom");
    if (!needsTemplates || templatesLoaded) return;
    let cancelled = false;
    void getOrFetchCustomTemplates(token, () =>
      officeDataApi.listCustomTemplates(token).then((r) => r.items || []),
    )
      .then((items) => {
        if (!cancelled) {
          setCustomTemplates(items);
          setTemplatesLoaded(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, activeAction, manualMode, templatesLoaded]);

  const refreshTemplates = useCallback(async () => {
    invalidateCustomTemplatesCache(token);
    try {
      const items = await getOrFetchCustomTemplates(token, () =>
        officeDataApi.listCustomTemplates(token).then((r) => r.items || []),
      );
      setCustomTemplates(items);
      setTemplatesLoaded(true);
    } catch {
      // ignore
    }
  }, [token]);

  const bumpRefresh = useCallback(() => {
    if (activeSubtab === "constituency_location") {
      invalidateGeoClientCache(token);
    }
    setRefreshKey((k) => k + 1);
  }, [activeSubtab, token]);

  const canUpload = hasPermission("office_data.upload");
  const canCreate = hasPermission("office_data.create");

  const currentOfficeSection = useMemo(() => {
    if (!catalog) return null;
    if (activeSubtab === "existing_modules") {
      const mod = EXISTING_MODULES.find((m) => m.id === selectedModule);
      return (
        catalog.sections.find((s) => s.id === (mod?.officeSection || "official_documents")) ||
        catalog.sections[0]
      );
    }
    return (
      catalog.sections.find((s) => s.id === activeSubtab) || catalog.sections[0]
    );
  }, [catalog, activeSubtab, selectedModule]);

  const currentCategoryId = useMemo(() => {
    if (!currentOfficeSection) return "";
    return (
      selectedCategoryBySection[currentOfficeSection.id] ||
      currentOfficeSection.categories[0]?.id ||
      ""
    );
  }, [currentOfficeSection, selectedCategoryBySection]);

  const switchPrimarySubtab = (id: PrimaryUploadSubtab) => {
    setActiveSubtab(id);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("section", id);
      return next;
    });
  };

  if (loading) {
    return (
      <div className="rounded-xl border bg-card p-8 text-sm text-muted-foreground">
        Loading Centralized Uploads workspace…
      </div>
    );
  }

  if (error || !catalog || !currentOfficeSection) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-6">
        <p className="text-sm text-destructive">{error || "Uploads catalog unavailable."}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs hover:bg-muted"
        >
          <RefreshCw className="size-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const subMeta =
    PRIMARY_SUBTABS.find((s) => s.id === activeSubtab) || PRIMARY_SUBTABS[0];

  return (
    <div className="jv-unified-office space-y-5">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          Uploads
        </h1>
      </div>

      {/* 6 Primary Category Subtabs (compact, non-truncated, no counters or descriptions) */}
      <div className="flex flex-wrap gap-2">
        {PRIMARY_SUBTABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeSubtab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchPrimarySubtab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? "border-primary bg-primary/15 text-foreground"
                  : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
              }`}
            >
              <Icon className={`size-4 shrink-0 ${active ? "text-primary" : ""}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Existing Module Selector */}
      {activeSubtab === "existing_modules" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
          <span className="px-1 text-xs font-semibold text-muted-foreground">
            Module:
          </span>
          {EXISTING_MODULES.map((mod) => {
            const Icon = mod.icon;
            const active = selectedModule === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => setSelectedModule(mod.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" />
                {mod.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Category Action Subtabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <h2 className="font-display text-lg font-semibold">
          {subMeta.label}
          {activeSubtab === "existing_modules"
            ? ` — ${EXISTING_MODULES.find((m) => m.id === selectedModule)?.label}`
            : ""}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "upload" as const, label: "Upload Files", icon: Upload, show: canUpload },
            { id: "manual" as const, label: "Manual Entry", icon: Plus, show: canCreate },
            { id: "documents" as const, label: "Uploaded Documents", icon: FolderOpen, show: true },
            { id: "records" as const, label: "Saved Records", icon: Table2, show: true },
            { id: "templates" as const, label: "Templates", icon: FileSpreadsheet, show: true },
          ]
            .filter((t) => t.show)
            .map((tab) => {
              const Icon = tab.icon;
              const active = activeAction === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveAction(tab.id)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="size-3.5" />
                  {tab.label}
                </button>
              );
            })}
        </div>
      </div>

      {activeAction === "upload" && activeSubtab !== "existing_modules" && (
        <FlexibleUploadPanel
          token={token}
          catalog={catalog}
          section={currentOfficeSection}
          categoryId={currentCategoryId}
          onCategoryChange={(catId) =>
            setSelectedCategoryBySection((prev) => ({
              ...prev,
              [currentOfficeSection.id]: catId,
            }))
          }
          onUploaded={bumpRefresh}
          onOpenDocuments={() => setActiveAction("documents")}
          onOpenTemplates={() => setActiveAction("templates")}
        />
      )}

      {activeAction === "upload" && activeSubtab === "existing_modules" && (
        <ExistingModuleUploadWorkspace
          token={token}
          catalog={catalog}
          module={selectedModule}
          officeSection={currentOfficeSection}
          categoryId={currentCategoryId}
          onCategoryChange={(catId) =>
            setSelectedCategoryBySection((prev) => ({
              ...prev,
              [currentOfficeSection.id]: catId,
            }))
          }
          onImported={bumpRefresh}
          onOpenDocuments={() => setActiveAction("documents")}
          onOpenTemplates={() => setActiveAction("templates")}
        />
      )}

      {activeAction === "manual" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
            <span className="text-xs font-semibold text-muted-foreground">
              Entry Form:
            </span>
            <button
              type="button"
              onClick={() => setManualMode("standard")}
              className={`h-8 rounded-lg border px-3 text-xs font-medium ${
                manualMode === "standard"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground"
              }`}
            >
              {activeSubtab === "existing_modules"
                ? `Canonical ${EXISTING_MODULES.find((m) => m.id === selectedModule)?.label} Form`
                : "Category Standard Form"}
            </button>
            <button
              type="button"
              onClick={() => setManualMode("custom")}
              className={`h-8 rounded-lg border px-3 text-xs font-medium ${
                manualMode === "custom"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground"
              }`}
            >
              Custom Template Form
              {templatesLoaded
                ? ` (${customTemplates.filter((t) => !t.isArchived).length})`
                : ""}
            </button>
          </div>

          {manualMode === "custom" ? (
            <CustomDynamicForm
              token={token}
              catalog={catalog}
              templates={customTemplates}
              activeSection={activeSubtab}
              onSaved={bumpRefresh}
            />
          ) : activeSubtab === "existing_modules" ? (
            <ExistingModuleManualEntry
              token={token}
              geography={catalog.geography}
              module={selectedModule}
              onSaved={bumpRefresh}
            />
          ) : (
            <DynamicManualForm
              token={token}
              geography={catalog.geography}
              section={currentOfficeSection}
              categoryId={currentCategoryId}
              onCategoryChange={(catId) =>
                setSelectedCategoryBySection((prev) => ({
                  ...prev,
                  [currentOfficeSection.id]: catId,
                }))
              }
              onSaved={bumpRefresh}
            />
          )}
        </div>
      )}

      {activeAction === "documents" && (
        <UploadedDocumentsPanel
          token={token}
          catalog={catalog}
          sectionId={
            activeSubtab === "existing_modules"
              ? undefined
              : currentOfficeSection.id
          }
          refreshSignal={refreshKey}
          onMutated={bumpRefresh}
        />
      )}

      {activeAction === "records" && (
        <div className="space-y-4">
          {activeSubtab === "existing_modules" ? (
            <CanonicalModuleRecordsPreview
              token={token}
              module={selectedModule}
              refreshKey={refreshKey}
            />
          ) : (
            <StoredRecordsPanel
              token={token}
              catalog={catalog}
              section={currentOfficeSection}
              selectedCategory={currentCategoryId}
              onCategoryChange={(catId) =>
                setSelectedCategoryBySection((prev) => ({
                  ...prev,
                  [currentOfficeSection.id]: catId,
                }))
              }
              refreshSignal={refreshKey}
              onMutated={bumpRefresh}
            />
          )}
          <CustomRecordsPanel
            token={token}
            section={
              activeSubtab === "existing_modules"
                ? "existing_modules"
                : currentOfficeSection.id
            }
            refreshKey={refreshKey}
          />
        </div>
      )}

      {activeAction === "templates" && (
        <CustomTemplateBuilder
          token={token}
          defaultSection={activeSubtab}
          onTemplateChanged={() => void refreshTemplates()}
        />
      )}
    </div>
  );
}

function ExistingModuleUploadWorkspace({
  token,
  catalog,
  module,
  officeSection,
  categoryId,
  onCategoryChange,
  onImported,
  onOpenDocuments,
  onOpenTemplates,
}: {
  token: string;
  catalog: OfficeDataCatalog;
  module: ExistingImportModule;
  officeSection: OfficeDataCatalog["sections"][number];
  categoryId: string;
  onCategoryChange: (catId: string) => void;
  onImported: () => void;
  onOpenDocuments: () => void;
  onOpenTemplates: () => void;
}) {
  const [importBusy, setImportBusy] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const [importErr, setImportErr] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [geoErr, setGeoErr] = useState<string | null>(null);
  const [docIdForExtract, setDocIdForExtract] = useState("");
  const [extractResult, setExtractResult] = useState<ModuleImportResult | null>(null);

  const handleDirectModuleFileImport = async (file: File) => {
    setImportErr("");
    setImportMsg("");
    setGeoErr(null);
    setExtractResult(null);

    const geoMsg = validateMandatoryGeoSelection(geo);
    if (geoMsg) {
      setGeoErr(geoMsg);
      setImportErr(geoMsg);
      return;
    }

    setImportBusy(true);
    try {
      if (module === "birthdays") {
        const res = await importBirthdays(file);
        setImportMsg(
          `Birthday Contacts imported: ${res.imported} added, ${res.duplicates} duplicate(s) skipped, ${res.failed} failed.`,
        );
        onImported();
        return;
      }
      if (module === "schedules" || module === "visits") {
        const res = await importVisits(file);
        setImportMsg(
          `Visits/Schedule imported from ${res.fileName}: ${res.imported} imported, ${res.duplicates} duplicate(s) skipped.`,
        );
        onImported();
        return;
      }

      const geographicalScope =
        geo.assemblyConstituency === ENTIRE_PC_VALUE
          ? ENTIRE_PC_VALUE
          : geo.mandalOrMunicipality === ENTIRE_AC_VALUE
            ? `${geo.assemblyConstituency} (${ENTIRE_AC_VALUE})`
            : geo.villageOrGp === ALL_VILLAGES_VALUE
              ? `${geo.assemblyConstituency} / ${geo.mandalOrMunicipality} (${ALL_VILLAGES_VALUE})`
              : undefined;

      // 1. Store original document safely in office_data_source_documents
      const fd = new FormData();
      fd.append("files", file);
      fd.append("section", officeSection.id);
      fd.append("category", categoryId);
      fd.append("strictGeo", "true");
      fd.append("state", catalog.geography.fixedScope?.state || "Andhra Pradesh");
      fd.append(
        "parliamentaryConstituency",
        catalog.geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
      );
      fd.append("assemblyConstituency", geo.assemblyConstituency);
      if (geo.mandalOrMunicipality) {
        fd.append("mandalOrMunicipality", geo.mandalOrMunicipality);
      }
      if (geo.villageOrGp) {
        fd.append("villageOrGp", geo.villageOrGp);
      }
      if (geo.wardOrSecretariat) {
        fd.append("wardOrSecretariat", geo.wardOrSecretariat);
      }
      if (geographicalScope) {
        fd.append("geographicalScope", geographicalScope);
      }

      const uploaded = await officeDataApi.flexibleUploadDocuments(token, fd);
      const firstDoc = uploaded.documents?.[0];
      if (!firstDoc) throw new Error("Document storage failed.");
      setDocIdForExtract(firstDoc.documentId);

      // 2. Preview extracted tables/candidates and commit to canonical module
      const preview = await officeDataApi.getDocumentPreview(
        token,
        firstDoc.documentId,
      );
      const rows: Array<Record<string, unknown>> = [];
      for (const ws of preview.worksheets || []) {
        for (const row of ws.rows || []) {
          rows.push({
            assemblyConstituency: geo.assemblyConstituency,
            mandal: geo.mandalOrMunicipality,
            village: geo.villageOrGp,
            ...row.values,
          });
        }
      }
      for (const cand of preview.candidates || []) {
        rows.push({
          assemblyConstituency: geo.assemblyConstituency,
          mandal: geo.mandalOrMunicipality,
          village: geo.villageOrGp,
          ...cand.fields,
        });
      }

      if (!rows.length) {
        setImportMsg(
          `Original document "${firstDoc.title}" was safely stored, but no tabular rows were detected for automatic import. You can inspect it in Uploaded Documents.`,
        );
        onImported();
        return;
      }

      const res = await officeDataApi.importToModule(token, {
        targetModule: module,
        rows,
        sourceDocumentId: firstDoc.documentId,
      });
      setExtractResult(res);
      setImportMsg(
        `Original file preserved & ${res.imported} record(s) imported into ${module} (${res.duplicates} duplicate(s) skipped, ${res.conflicts} conflict(s) flagged).`,
      );
      onImported();
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : "Module import failed.");
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold">
              Direct Import to Canonical Module:{" "}
              {EXISTING_MODULES.find((m) => m.id === module)?.label}
            </h3>
            <p className="text-xs text-muted-foreground">
              Upload any Excel/CSV/document file. Original files are preserved and reviewed rows update the existing canonical module without creating duplicates.
            </p>
          </div>
          {(module === "schedules" || module === "visits") && (
            <div className="flex gap-2">
              <a
                href={visitsTemplateUrl("xlsx")}
                className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs hover:bg-muted"
              >
                <Download className="size-3.5" />
                Visit Excel Template
              </a>
              <a
                href={visitsTemplateUrl("docx")}
                className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs hover:bg-muted"
              >
                <Download className="size-3.5" />
                Visit Word Template
              </a>
            </div>
          )}
        </div>

        <GeoCascadeFilter
          token={token}
          geography={catalog.geography}
          value={geo}
          onChange={(nextGeo) => {
            setGeo(nextGeo);
            setGeoErr(null);
            setImportErr("");
          }}
          mode="select"
          validationError={geoErr}
        />

        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed bg-muted/20 p-4">
          <input
            type="file"
            accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,.jpg,.jpeg,.png"
            disabled={importBusy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleDirectModuleFileImport(f);
              e.target.value = "";
            }}
            className="text-xs"
          />
          {importBusy && (
            <span className="text-xs text-muted-foreground">
              Uploading, preserving original, and importing records…
            </span>
          )}
        </div>

        {importErr && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {importErr}
          </div>
        )}
        {importMsg && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" />
              {importMsg}
            </span>
            {docIdForExtract && (
              <button
                type="button"
                onClick={onOpenDocuments}
                className="rounded border border-emerald-500/40 px-2 py-1 text-[11px] hover:bg-emerald-500/20"
              >
                View Document
              </button>
            )}
          </div>
        )}
        {extractResult && extractResult.failed.length > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
            <p className="font-semibold">Flagged / Skipped Rows:</p>
            <ul className="mt-1 list-disc pl-4 space-y-0.5">
              {extractResult.failed.slice(0, 10).map((f) => (
                <li key={`${f.row}-${f.reason}`}>
                  Row {f.row}: {f.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {module === "grievances" && (
        <div className="rounded-xl border bg-card p-5">
          <h4 className="mb-3 font-display text-sm font-semibold">
            2-Document AI Visitor Slip Scanner (Canonical Grievances)
          </h4>
          <GrievanceUploadWorkflow
            token={token}
            onSuccess={onImported}
            onCancel={() => {}}
          />
        </div>
      )}

      <FlexibleUploadPanel
        token={token}
        catalog={catalog}
        section={officeSection}
        categoryId={categoryId}
        onCategoryChange={onCategoryChange}
        onUploaded={onImported}
        onOpenDocuments={onOpenDocuments}
        onOpenTemplates={onOpenTemplates}
      />
    </div>
  );
}

function ExistingModuleManualEntry({
  token,
  geography,
  module,
  onSaved,
}: {
  token: string;
  geography: OfficeDataCatalog["geography"];
  module: ExistingImportModule;
  onSaved: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [geoErr, setGeoErr] = useState<string | null>(null);
  const [bdayForm, setBdayForm] = useState({
    name: "",
    phone: "",
    birthday: "",
    place: "",
    designation: "",
    language: "en",
  });
  const [savingBday, setSavingBday] = useState(false);

  const locationSummary = [
    geo.villageOrGp && geo.villageOrGp !== ALL_VILLAGES_VALUE
      ? geo.villageOrGp
      : "",
    geo.mandalOrMunicipality && geo.mandalOrMunicipality !== ENTIRE_AC_VALUE
      ? geo.mandalOrMunicipality
      : "",
    geo.assemblyConstituency,
  ]
    .filter(Boolean)
    .join(", ");

  const submitCanonical = async (
    targetSection: string,
    body: Record<string, string | string[]>,
  ) => {
    setError("");
    setGeoErr(null);
    const geoMsg = validateMandatoryGeoSelection(geo);
    if (geoMsg) {
      setGeoErr(geoMsg);
      setError(geoMsg);
      throw new Error(geoMsg);
    }

    const strField = (v: unknown) =>
      typeof v === "string" && v.trim() ? v.trim() : undefined;

    await api("/api/workspace/records", {
      method: "POST",
      token,
      body: {
        section: targetSection,
        ...body,
        state: geography.fixedScope?.state || "Andhra Pradesh",
        parliamentaryConstituency:
          geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
        assemblyConstituency:
          strField(body.assemblyConstituency) || geo.assemblyConstituency,
        mandal:
          strField(body.mandal) ||
          (geo.mandalOrMunicipality && geo.mandalOrMunicipality !== ENTIRE_AC_VALUE
            ? geo.mandalOrMunicipality
            : undefined),
        village:
          strField(body.village) ||
          (geo.villageOrGp && geo.villageOrGp !== ALL_VILLAGES_VALUE
            ? geo.villageOrGp
            : undefined),
        place: strField(body.place) || locationSummary,
      },
    });
    setNotice(`Saved record directly to ${targetSection}.`);
    onSaved();
  };

  if (module === "birthdays") {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setNotice("");
          setError("");
          setGeoErr(null);
          const geoMsg = validateMandatoryGeoSelection(geo);
          if (geoMsg) {
            setGeoErr(geoMsg);
            setError(geoMsg);
            return;
          }
          setSavingBday(true);
          void addBirthday({
            ...bdayForm,
            place: bdayForm.place.trim() || locationSummary,
          })
            .then(() => {
              setBdayForm({
                name: "",
                phone: "",
                birthday: "",
                place: "",
                designation: "",
                language: "en",
              });
              setNotice("Birthday contact saved to canonical Birthday Wishes.");
              onSaved();
            })
            .catch((err) =>
              setError(
                err instanceof Error ? err.message : "Failed to save contact.",
              ),
            )
            .finally(() => setSavingBday(false));
        }}
        className="space-y-4 rounded-xl border bg-card p-5"
      >
        <GeoCascadeFilter
          token={token}
          geography={geography}
          value={geo}
          onChange={(nextGeo) => {
            setGeo(nextGeo);
            setGeoErr(null);
            setError("");
          }}
          mode="select"
          validationError={geoErr}
        />
        <div className="grid gap-3 md:grid-cols-3">
          <input
            required
            placeholder="Name *"
            value={bdayForm.name}
            onChange={(e) => setBdayForm((p) => ({ ...p, name: e.target.value }))}
            className="h-9 rounded-lg border bg-background px-3 text-xs"
          />
          <input
            required
            placeholder="WhatsApp number *"
            value={bdayForm.phone}
            onChange={(e) => setBdayForm((p) => ({ ...p, phone: e.target.value }))}
            className="h-9 rounded-lg border bg-background px-3 text-xs"
          />
          <input
            placeholder="Birthday (DD-MM-YYYY or DD-MM)"
            value={bdayForm.birthday}
            onChange={(e) => setBdayForm((p) => ({ ...p, birthday: e.target.value }))}
            className="h-9 rounded-lg border bg-background px-3 text-xs"
          />
          <input
            placeholder="Place (optional override)"
            value={bdayForm.place}
            onChange={(e) => setBdayForm((p) => ({ ...p, place: e.target.value }))}
            className="h-9 rounded-lg border bg-background px-3 text-xs"
          />
          <input
            placeholder="Designation"
            value={bdayForm.designation}
            onChange={(e) => setBdayForm((p) => ({ ...p, designation: e.target.value }))}
            className="h-9 rounded-lg border bg-background px-3 text-xs"
          />
          <select
            value={bdayForm.language}
            onChange={(e) => setBdayForm((p) => ({ ...p, language: e.target.value }))}
            className="h-9 rounded-lg border bg-background px-3 text-xs"
          >
            <option value="en">English</option>
            <option value="te">Telugu</option>
          </select>
        </div>
        <div className="flex items-center justify-between">
          {error ? (
            <span className="text-xs text-destructive">{error}</span>
          ) : notice ? (
            <span className="text-xs text-emerald-400">{notice}</span>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={savingBday}
            className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground"
          >
            {savingBday ? "Saving…" : "Save Birthday Contact"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-3">
      <GeoCascadeFilter
        token={token}
        geography={geography}
        value={geo}
        onChange={(nextGeo) => {
          setGeo(nextGeo);
          setGeoErr(null);
          setError("");
        }}
        mode="select"
        validationError={geoErr}
      />
      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          {notice}
        </div>
      )}
      {module === "events" ? (
        <EventRecordForm onSubmit={(body) => submitCanonical("events", body)} />
      ) : module === "schedules" || module === "visits" ? (
        <SimpleRecordForm
          section={module === "visits" ? "visits" : "schedules"}
          onSubmit={(body) =>
            submitCanonical(module === "visits" ? "visits" : "schedules", body)
          }
        />
      ) : (
        <CaseRecordForm
          section={module === "projects" ? "projects" : "grievances"}
          token={token}
          onSubmit={(body) =>
            submitCanonical(module === "projects" ? "projects" : "grievances", body)
          }
        />
      )}
    </div>
  );
}

function CanonicalModuleRecordsPreview({
  token,
  module,
  refreshKey,
}: {
  token: string;
  module: ExistingImportModule;
  refreshKey: number;
}) {
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const load = async () => {
      try {
        if (module === "birthdays") {
          const res = await api<{ contacts: Array<Record<string, unknown>> }>(
            "/api/admin/birthdays",
            { token },
          );
          if (!cancelled) setRows(res.contacts || []);
        } else {
          const res = await api<Array<Record<string, unknown>>>(
            `/api/workspace/records?section=${encodeURIComponent(module)}`,
            { token },
          );
          if (!cancelled) setRows(Array.isArray(res) ? res : []);
        }
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [token, module, refreshKey]);

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="font-display text-sm font-semibold">
          Canonical Module Records ({module}) — {rows.length}
        </h4>
        <span className="text-[11px] text-muted-foreground">
          Live records shared directly with the main {module} module
        </span>
      </div>
      {loading ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">No records found.</p>
      ) : (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3">Name / Title</th>
                <th className="py-2 pr-3">Location</th>
                <th className="py-2 pr-3">Status / Info</th>
                <th className="py-2">Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 50).map((r, i) => (
                <tr key={String(r.id || i)} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">
                    {String(r.fullName || r.title || r.name || "—")}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {[r.village, r.mandal, r.assemblyConstituency, r.place]
                      .filter(Boolean)
                      .join(", ") || "—"}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {String(r.status || r.designation || r.birthday || "—")}
                  </td>
                  <td className="py-2 text-muted-foreground">
                    {String(r.visitDate || r.date || r.createdAt || "").slice(0, 10) || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
