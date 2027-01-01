import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, FilePlus2, Plus, Save, X } from "lucide-react";
import {
  ALL_VILLAGES_VALUE,
  ENTIRE_AC_VALUE,
  ENTIRE_PC_VALUE,
  GeoCascadeFilter,
  validateMandatoryGeoSelection,
} from "./GeoCascadeFilter";
import { officeDataApi } from "./officeDataApi";
import {
  emptyGeoFilter,
  formatInrDisplay,
  type OfficeDataCatalog,
  type OfficeFieldDefinition,
  type OfficeSectionDefinition,
} from "./officeDataTypes";

interface DynamicManualFormProps {
  token: string;
  section: OfficeSectionDefinition;
  categoryId: string;
  geography: OfficeDataCatalog["geography"];
  onCategoryChange: (catId: string) => void;
  onSaved: () => void;
}

const CATEGORY_FIELD_FOCUS: Record<string, readonly string[]> = {
  // Constituency & Location
  population_statistics: [
    "populationCount",
    "malePopulation",
    "femalePopulation",
    "householdCount",
    "reportingPeriod",
    "dataYear",
    "sourceAuthority",
    "sourceReference",
    "remarks",
  ],
  voter_statistics: [
    "aggregateElectorCount",
    "maleVoters",
    "femaleVoters",
    "otherVoters",
    "pollingStationCount",
    "reportingPeriod",
    "dataYear",
    "sourceAuthority",
    "sourceReference",
    "remarks",
  ],
  public_facility: [
    "facilityName",
    "facilityType",
    "responsibleDepartment",
    "operationalStatus",
    "dataYear",
    "sourceAuthority",
    "sourceReference",
    "remarks",
  ],
  // Representatives & Officials
  collector: [
    "fullName",
    "officialDesignation",
    "department",
    "officialJurisdiction",
    "officePhone",
    "officialEmail",
    "termStartDate",
    "termEndDate",
    "appointmentStatus",
    "sourceReference",
    "remarks",
  ],
  joint_collector: [
    "fullName",
    "officialDesignation",
    "department",
    "officialJurisdiction",
    "officePhone",
    "officialEmail",
    "termStartDate",
    "termEndDate",
    "appointmentStatus",
    "sourceReference",
    "remarks",
  ],
  rdo: [
    "fullName",
    "officialDesignation",
    "department",
    "officialJurisdiction",
    "officePhone",
    "officialEmail",
    "termStartDate",
    "termEndDate",
    "appointmentStatus",
    "sourceReference",
    "remarks",
  ],
  // MP Office Activities
  previous_mp_visit: [
    "programmeTitle",
    "activityDate",
    "activityTime",
    "venue",
    "purpose",
    "officialParticipants",
    "documentedCommitments",
    "outcome",
    "followUpDate",
    "activityStatus",
    "existingRecordType",
    "existingRecordRef",
    "remarks",
  ],
  meeting_minutes: [
    "programmeTitle",
    "activityDate",
    "venue",
    "department",
    "responsibleOfficer",
    "officialParticipants",
    "meetingObservations",
    "decisions",
    "requiredAction",
    "assignedResponsibility",
    "deadline",
    "activityStatus",
    "remarks",
  ],
  action_item: [
    "programmeTitle",
    "activityDate",
    "department",
    "responsibleOfficer",
    "requiredAction",
    "assignedResponsibility",
    "deadline",
    "followUpDate",
    "activityStatus",
    "outcome",
    "existingRecordType",
    "existingRecordRef",
    "remarks",
  ],
  // Official Documents
  government_order: [
    "title",
    "referenceNumber",
    "issuingAuthority",
    "issuingDepartment",
    "documentDate",
    "subject",
    "relatedReference",
    "documentSummary",
    "confidentiality",
  ],
  official_correspondence: [
    "title",
    "referenceNumber",
    "sender",
    "officialRecipient",
    "issuingDepartment",
    "documentDate",
    "subject",
    "relatedReference",
    "documentSummary",
    "confidentiality",
  ],
};

const WELFARE_FINANCIAL_ONLY_KEYS = new Set([
  "originalUnit",
  "sanctionedAmountInr",
  "releasedAmountInr",
  "disbursedAmountInr",
  "expenditureAmountInr",
  "pendingAmountInr",
  "originalAmountRaw",
  "goNumber",
  "sanctionDate",
]);

const HIGHER_LEVEL_ROLES = new Set([
  "mp",
  "mlc",
  "collector",
  "joint_collector",
  "rdo",
  "zp_chairperson",
]);

const fieldCls =
  "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25";

export function DynamicManualForm({
  token,
  section,
  categoryId,
  geography,
  onCategoryChange,
  onSaved,
}: DynamicManualFormProps) {
  const category = useMemo(
    () =>
      section.categories.find((c) => c.id === categoryId) ||
      section.categories[0],
    [section, categoryId],
  );

  const HIDDEN_GEO_KEYS = new Set([
    "state",
    "district",
    "parliamentaryConstituency",
    "assemblyConstituency",
    "mandalOrMunicipality",
    "villageOrGp",
    "wardOrSecretariat",
    "ward",
  ]);

  const [includeOptionalFinance, setIncludeOptionalFinance] = useState(false);

  const visibleFields = useMemo(() => {
    const focusKeys = CATEGORY_FIELD_FOCUS[category.id];
    const isBeneficiaryCountOnly =
      category.id === "beneficiary_statistics" ||
      category.id === "village_welfare_record";
    return section.fields.filter((f) => {
      if (HIDDEN_GEO_KEYS.has(f.key)) return false;
      if (
        f.categories &&
        f.categories.length > 0 &&
        !f.categories.includes(category.id)
      ) {
        return false;
      }
      if (focusKeys && !focusKeys.includes(f.key)) return false;
      if (
        isBeneficiaryCountOnly &&
        !includeOptionalFinance &&
        WELFARE_FINANCIAL_ONLY_KEYS.has(f.key)
      ) {
        return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, category.id, includeOptionalFinance]);

  const [values, setValues] = useState<Record<string, unknown>>({});
  const [coveredVillages, setCoveredVillages] = useState<string[]>([]);
  const [villageDraft, setVillageDraft] = useState("");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [dirty, setDirty] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const setField = (key: string, val: unknown) => {
    setDirty(true);
    setValues((prev) => ({ ...prev, [key]: val }));
  };

  const resetForm = () => {
    setValues({});
    setCoveredVillages([]);
    setVillageDraft("");
    setAttachmentFile(null);
    setDirty(false);
  };

  const selectedAc = geography.constituencies.find(
    (c) =>
      c.name.toLowerCase() ===
      String(values.assemblyConstituency || "").toLowerCase(),
  );
  const mandals = selectedAc
    ? selectedAc.mandals
    : geography.constituencies.flatMap((c) => c.mandals);
  const selectedMandal = mandals.find(
    (m) =>
      m.name.toLowerCase() ===
      String(values.mandalOrMunicipality || "").toLowerCase(),
  );
  const villages = selectedMandal ? selectedMandal.villages : [];

  const handleSubmit = async (
    submitForVerification: boolean,
    addAnother: boolean,
  ) => {
    setError("");
    setNotice("");
    setGeoError(null);

    const geoSelection = {
      ...emptyGeoFilter,
      state: geography.fixedScope?.state || "Andhra Pradesh",
      parliamentaryConstituency:
        geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
      assemblyConstituency: String(values.assemblyConstituency || ""),
      mandalOrMunicipality: String(values.mandalOrMunicipality || ""),
      villageOrGp: String(values.villageOrGp || ""),
      wardOrSecretariat: String(values.wardOrSecretariat || ""),
    };
    const geoValidationMsg = validateMandatoryGeoSelection(geoSelection);
    if (geoValidationMsg) {
      setGeoError(geoValidationMsg);
      setError(geoValidationMsg);
      return;
    }

    setSaving(true);
    try {
      const geographicalScopeLabel =
        geoSelection.assemblyConstituency === ENTIRE_PC_VALUE
          ? ENTIRE_PC_VALUE
          : geoSelection.mandalOrMunicipality === ENTIRE_AC_VALUE
            ? `${geoSelection.assemblyConstituency} (${ENTIRE_AC_VALUE})`
            : geoSelection.villageOrGp === ALL_VILLAGES_VALUE
              ? `${geoSelection.assemblyConstituency} / ${geoSelection.mandalOrMunicipality} (${ALL_VILLAGES_VALUE})`
              : undefined;

      let sourceDocumentId: string | undefined;
      if (attachmentFile) {
        const fd = new FormData();
        fd.append("file", attachmentFile);
        fd.append("documentCategory", "supporting_document");
        fd.append("title", `Supporting doc for ${category.label}`);
        fd.append("strictGeo", "true");
        fd.append("state", geoSelection.state);
        fd.append(
          "parliamentaryConstituency",
          geoSelection.parliamentaryConstituency,
        );
        fd.append("assemblyConstituency", geoSelection.assemblyConstituency);
        if (geoSelection.mandalOrMunicipality) {
          fd.append("mandalOrMunicipality", geoSelection.mandalOrMunicipality);
        }
        if (geoSelection.villageOrGp) {
          fd.append("villageOrGp", geoSelection.villageOrGp);
        }
        if (geoSelection.wardOrSecretariat) {
          fd.append("wardOrSecretariat", geoSelection.wardOrSecretariat);
        }
        if (geographicalScopeLabel) {
          fd.append("geographicalScope", geographicalScopeLabel);
        }
        const uploaded = await officeDataApi.uploadDocument(token, fd);
        sourceDocumentId = uploaded.documentId;
      }

      const payload: Record<string, unknown> = {
        ...values,
        strictGeo: true,
        state: geoSelection.state,
        parliamentaryConstituency: geoSelection.parliamentaryConstituency,
        assemblyConstituency: geoSelection.assemblyConstituency,
        mandalOrMunicipality: geoSelection.mandalOrMunicipality,
        villageOrGp: geoSelection.villageOrGp,
        wardOrSecretariat: geoSelection.wardOrSecretariat,
        ...(geographicalScopeLabel ? { geographicalScope: geographicalScopeLabel } : {}),
      };
      if (section.id === "development_projects" && coveredVillages.length > 0) {
        payload.coveredVillages = coveredVillages;
      }

      await officeDataApi.createRecord(token, {
        section: section.id,
        category: category.id,
        data: payload,
        submitForVerification,
        sourceDocumentId,
      });

      setDirty(false);
      setNotice("Record saved successfully.");
      if (addAnother) {
        resetForm();
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save record");
    } finally {
      setSaving(false);
    }
  };

  const renderFieldInput = (field: OfficeFieldDefinition) => {
    const isRequired =
      field.required || category.defaultRequiredFields.includes(field.key);
    const val = values[field.key];
    const strVal = val === null || val === undefined ? "" : String(val);

    if (field.key === "state" || field.key === "district" || field.key === "parliamentaryConstituency") {
      const listId = `od-manual-${field.key}`;
      const suggestions =
        field.key === "state"
          ? geography.states || []
          : field.key === "district"
            ? geography.districts || []
            : geography.parliamentaryConstituencies || [];
      return (
        <>
          <input
            type="text"
            list={listId}
            value={strVal}
            placeholder={field.placeholder}
            required={isRequired}
            onChange={(e) => setField(field.key, e.target.value)}
            className={fieldCls}
          />
          <datalist id={listId}>
            {suggestions.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </>
      );
    }

    if (field.key === "assemblyConstituency") {
      return (
        <select
          value={strVal}
          onChange={(e) => {
            setDirty(true);
            setValues((prev) => ({
              ...prev,
              assemblyConstituency: e.target.value,
              mandalOrMunicipality: "",
              villageOrGp: "",
            }));
          }}
          className={fieldCls}
        >
          <option value="">Select Assembly Constituency</option>
          {geography.constituencies.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      );
    }

    if (field.key === "mandalOrMunicipality") {
      return (
        <select
          value={strVal}
          onChange={(e) => {
            const nextM = e.target.value;
            const match = mandals.find((m) => m.name === nextM);
            setDirty(true);
            setValues((prev) => ({
              ...prev,
              assemblyConstituency:
                String(prev.assemblyConstituency || "") ||
                match?.constituency ||
                "",
              mandalOrMunicipality: nextM,
              villageOrGp: "",
            }));
          }}
          className={fieldCls}
        >
          <option value="">Select Mandal / Municipality</option>
          {mandals.map((m) => (
            <option key={`${m.constituency}-${m.name}`} value={m.name}>
              {m.name}
            </option>
          ))}
        </select>
      );
    }

    if (field.key === "villageOrGp" && villages.length > 0) {
      return (
        <select
          value={strVal}
          onChange={(e) => setField(field.key, e.target.value)}
          className={fieldCls}
        >
          <option value="">Select Village / GP</option>
          {villages.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      );
    }

    if (field.type === "select" && field.options?.length) {
      return (
        <select
          value={strVal}
          onChange={(e) => setField(field.key, e.target.value)}
          className={fieldCls}
        >
          <option value="">Select {field.label}</option>
          {field.options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    if (field.type === "textarea") {
      return (
        <textarea
          rows={3}
          value={strVal}
          placeholder={field.placeholder}
          onChange={(e) => setField(field.key, e.target.value)}
          className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
        />
      );
    }

    if (field.type === "date") {
      return (
        <input
          type="date"
          value={strVal}
          onChange={(e) => setField(field.key, e.target.value)}
          className={fieldCls}
        />
      );
    }

    if (field.type === "currency") {
      const unitHint = String(values.originalUnit || "rupees");
      return (
        <div>
          <input
            type="text"
            value={strVal}
            placeholder={
              field.placeholder ||
              "Blank = missing | 0 = explicit zero | e.g. 12.5 Lakhs"
            }
            onChange={(e) => setField(field.key, e.target.value)}
            className={fieldCls}
          />
          {strVal && /^\d+(?:\.\d+)?$/.test(strVal.trim()) && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Preview ({unitHint}):{" "}
              {formatInrDisplay(
                Number(strVal) *
                  (unitHint === "crores"
                    ? 10000000
                    : unitHint === "lakhs"
                      ? 100000
                      : 1),
              )}
            </p>
          )}
        </div>
      );
    }

    return (
      <input
        type={
          field.type === "number" || field.type === "percentage"
            ? "number"
            : field.type === "email"
              ? "email"
              : "text"
        }
        step={field.type === "percentage" ? "0.01" : undefined}
        value={strVal}
        placeholder={field.placeholder}
        required={isRequired}
        onChange={(e) => setField(field.key, e.target.value)}
        className={fieldCls}
      />
    );
  };

  return (
    <div className="space-y-5 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold">
            Manual Entry — {section.label}
          </h3>
          <p className="text-xs text-muted-foreground">
            Fields dynamically adapt to the selected data category. Required
            fields are marked with *.
          </p>
        </div>
        <div className="w-full sm:w-72">
          <label className="mb-1 block text-xs font-medium">
            Data Category
          </label>
          <select
            value={category.id}
            onChange={(e) => onCategoryChange(e.target.value)}
            className={fieldCls}
          >
            {section.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {dirty && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />
          You have unsaved changes in this form.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-4 shrink-0" />
          {notice}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visibleFields.map((field) => {
          const isRequired =
            field.required || category.defaultRequiredFields.includes(field.key);
          const spanClass =
            field.type === "textarea" ? "sm:col-span-2 lg:col-span-3" : "";
          return (
            <div key={field.key} className={spanClass}>
              <label className="mb-1.5 block text-xs font-medium">
                {field.label}
                {isRequired && <span className="ml-1 text-destructive">*</span>}
              </label>
              {renderFieldInput(field)}
              {field.helpText && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {field.helpText}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <GeoCascadeFilter
        token={token}
        geography={geography}
        mode="select"
        validationError={geoError}
        value={{
          ...emptyGeoFilter,
          state: geography.fixedScope?.state || "Andhra Pradesh",
          parliamentaryConstituency:
            geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
          assemblyConstituency: String(values.assemblyConstituency || ""),
          mandalOrMunicipality: String(values.mandalOrMunicipality || ""),
          villageOrGp: String(values.villageOrGp || ""),
          wardOrSecretariat: String(values.wardOrSecretariat || ""),
        }}
        onChange={(nextGeo) => {
          setGeoError(null);
          setDirty(true);
          setValues((prev) => ({
            ...prev,
            assemblyConstituency: nextGeo.assemblyConstituency,
            mandalOrMunicipality: nextGeo.mandalOrMunicipality,
            villageOrGp: nextGeo.villageOrGp,
            wardOrSecretariat: nextGeo.wardOrSecretariat,
          }));
        }}
      />

      {(category.id === "beneficiary_statistics" ||
        category.id === "village_welfare_record") && (
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={includeOptionalFinance}
            onChange={(e) => setIncludeOptionalFinance(e.target.checked)}
          />
          Include optional financial figures (sanctioned / released / expenditure)
        </label>
      )}

      {section.id === "development_projects" && (
        <div className="rounded-lg border bg-muted/20 p-3">
          <label className="mb-1.5 block text-xs font-medium">
            Multi-Village Coverage List (avoids duplicating sanctioned cost across villages)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={villageDraft}
              placeholder="Add covered village name"
              onChange={(e) => setVillageDraft(e.target.value)}
              className={fieldCls}
            />
            <button
              type="button"
              onClick={() => {
                const v = villageDraft.trim();
                if (v && !coveredVillages.includes(v)) {
                  setCoveredVillages((prev) => [...prev, v]);
                  setVillageDraft("");
                  setDirty(true);
                }
              }}
              className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border px-3 text-xs font-medium hover:bg-muted"
            >
              <Plus className="size-3.5" />
              Add Village
            </button>
          </div>
          {coveredVillages.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {coveredVillages.map((v) => (
                <span
                  key={v}
                  className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs text-primary"
                >
                  {v}
                  <button
                    type="button"
                    onClick={() =>
                      setCoveredVillages((prev) => prev.filter((x) => x !== v))
                    }
                    aria-label={`Remove ${v}`}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border bg-muted/20 p-3">
        <label className="mb-1.5 block text-xs font-medium">
          Attach Supporting Official Document (Optional — PDF, DOCX, JPG, PNG)
        </label>
        <input
          type="file"
          accept=".pdf,.docx,.jpg,.jpeg,.png"
          onChange={(e) => {
            setAttachmentFile(e.target.files?.[0] || null);
            setDirty(true);
          }}
          className="text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary"
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        <button
          type="button"
          onClick={resetForm}
          disabled={saving}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium hover:bg-muted"
        >
          Clear Form
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSubmit(false, false)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium hover:bg-muted disabled:opacity-60"
        >
          <Save className="size-3.5" />
          Save Draft
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSubmit(true, true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-60"
        >
          <FilePlus2 className="size-3.5" />
          Save & Add Another
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSubmit(true, false)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
        >
          <CheckCircle2 className="size-3.5" />
          {saving ? "Saving…" : "Submit for Verification"}
        </button>
      </div>
    </div>
  );
}
