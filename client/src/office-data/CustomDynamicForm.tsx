import { useEffect, useState } from "react";
import { CheckCircle2, Save } from "lucide-react";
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
  type CustomTemplateFieldDef,
  type CustomTemplateItem,
  type GeoFilterValue,
  type OfficeDataCatalog,
} from "./officeDataTypes";

export function CustomDynamicFormFields({
  fields,
  values,
  onChange,
}: {
  fields: readonly CustomTemplateFieldDef[];
  values: Record<string, unknown>;
  onChange: (fieldKey: string, value: unknown) => void;
}) {
  const inputCls =
    "h-9 w-full rounded-lg border bg-background px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring";

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {fields.map((field) => {
        const val = values[field.fieldKey];
        const strVal = val === undefined || val === null ? "" : String(val);

        return (
          <div
            key={field.fieldKey}
            className={field.type === "long_text" ? "md:col-span-2" : ""}
          >
            <label className="mb-1 block text-xs font-medium">
              {field.label}
              {field.required ? <span className="text-destructive"> *</span> : null}
            </label>
            {field.type === "long_text" ? (
              <textarea
                rows={3}
                value={strVal}
                required={field.required}
                onChange={(e) => onChange(field.fieldKey, e.target.value)}
                placeholder={field.exampleValue || field.description || ""}
                className="w-full rounded-lg border bg-background p-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
              />
            ) : field.type === "dropdown" ? (
              <select
                value={strVal}
                required={field.required}
                onChange={(e) => onChange(field.fieldKey, e.target.value)}
                className={inputCls}
              >
                <option value="">Select…</option>
                {(field.options || []).map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            ) : field.type === "multi_select" ? (
              <div className="flex flex-wrap gap-2 rounded-lg border bg-background p-2">
                {(field.options || []).map((opt) => {
                  const currentArr = Array.isArray(val) ? val.map(String) : [];
                  const checked = currentArr.includes(opt);
                  return (
                    <label key={opt} className="flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...currentArr, opt]
                            : currentArr.filter((x) => x !== opt);
                          onChange(field.fieldKey, next);
                        }}
                      />
                      {opt}
                    </label>
                  );
                })}
              </div>
            ) : field.type === "boolean" ? (
              <select
                value={val === true ? "Yes" : val === false ? "No" : strVal}
                required={field.required}
                onChange={(e) => onChange(field.fieldKey, e.target.value)}
                className={inputCls}
              >
                <option value="">Select…</option>
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            ) : (
              <input
                type={
                  field.type === "date"
                    ? "date"
                    : field.type === "datetime"
                      ? "datetime-local"
                      : field.type === "email"
                        ? "email"
                        : field.type === "url"
                          ? "url"
                          : field.type === "integer" ||
                              field.type === "decimal" ||
                              field.type === "percentage"
                            ? "number"
                            : "text"
                }
                step={
                  field.type === "decimal" || field.type === "percentage"
                    ? "any"
                    : field.type === "integer"
                      ? "1"
                      : undefined
                }
                value={strVal}
                required={field.required}
                onChange={(e) => onChange(field.fieldKey, e.target.value)}
                placeholder={field.exampleValue || field.description || ""}
                className={inputCls}
              />
            )}
            {field.description ? (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {field.description}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function CustomDynamicForm({
  token,
  catalog,
  templates,
  activeSection,
  onSaved,
}: {
  token: string;
  catalog: OfficeDataCatalog;
  templates: CustomTemplateItem[];
  activeSection?: string;
  onSaved: () => void;
}) {
  const activeTemplates = templates.filter(
    (t) =>
      !t.isArchived &&
      (!activeSection || t.section === activeSection),
  );
  const [selectedId, setSelectedId] = useState(activeTemplates[0]?.id || "");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [geo, setGeo] = useState<GeoFilterValue>({ ...emptyGeoFilter });
  const [geoError, setGeoError] = useState<string | null>(null);
  const [isConfidential, setIsConfidential] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!selectedId && activeTemplates[0]?.id) {
      setSelectedId(activeTemplates[0].id);
    }
  }, [activeTemplates, selectedId]);

  const template = activeTemplates.find((t) => t.id === selectedId) || null;

  if (!activeTemplates.length) {
    return (
      <div className="rounded-xl border border-dashed bg-card p-6 text-center text-xs text-muted-foreground">
        No custom templates found yet. Open the <strong>Templates</strong> tab to create a reusable template first, or use the standard Manual Entry form above.
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!template) return;
    setError("");
    setNotice("");
    setGeoError(null);

    const geoMsg = validateMandatoryGeoSelection(geo);
    if (geoMsg) {
      setGeoError(geoMsg);
      setError(geoMsg);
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

    setSaving(true);
    try {
      const res = await officeDataApi.createCustomRecord(token, {
        templateId: template.id,
        values,
        state: catalog.geography.fixedScope?.state || "Andhra Pradesh",
        district: geo.district || undefined,
        parliamentaryConstituency:
          catalog.geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
        assemblyConstituency: geo.assemblyConstituency || undefined,
        mandalOrMunicipality: geo.mandalOrMunicipality || undefined,
        villageOrGp: geo.villageOrGp || undefined,
        wardOrSecretariat: geo.wardOrSecretariat || undefined,
        geographicalScope,
        strictGeo: true,
        isConfidential,
      });
      setValues({});
      setNotice(
        res.canonicalRecordId
          ? `Saved record via "${template.name}" and linked to ${template.targetModule}.`
          : `Saved record via "${template.name}" (v${res.templateVersion}).`,
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save record.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 rounded-xl border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-display text-sm font-semibold">
            Dynamic Manual Entry (Custom Template)
          </h4>
          <p className="text-xs text-muted-foreground">
            Select a saved custom template to generate its form and save structured records.
          </p>
        </div>
        <select
          value={selectedId}
          onChange={(e) => {
            setSelectedId(e.target.value);
            setValues({});
            setError("");
            setNotice("");
          }}
          className="h-9 rounded-lg border bg-background px-3 text-xs"
        >
          {activeTemplates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} (v{t.currentVersion})
            </option>
          ))}
        </select>
      </div>

      {template && (
        <>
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

          <CustomDynamicFormFields
            fields={template.fields}
            values={values}
            onChange={(k, v) => setValues((prev) => ({ ...prev, [k]: v }))}
          />

          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={isConfidential}
              onChange={(e) => setIsConfidential(e.target.checked)}
            />
            Mark record as confidential
          </label>
        </>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving || !template}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          <Save className="size-3.5" />
          {saving ? "Saving…" : "Save Custom Record"}
        </button>
      </div>
    </form>
  );
}
