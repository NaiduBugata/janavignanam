import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Eye,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { downloadAuthedFile, officeDataApi } from "./officeDataApi";
import type {
  CustomFieldType,
  CustomTemplateFieldDef,
  CustomTemplateItem,
  CustomTemplateVersion,
} from "./officeDataTypes";
import { CustomDynamicFormFields } from "./CustomDynamicForm";

const FIELD_TYPES: Array<{ value: CustomFieldType; label: string }> = [
  { value: "short_text", label: "Short text" },
  { value: "long_text", label: "Long text" },
  { value: "integer", label: "Integer" },
  { value: "decimal", label: "Decimal" },
  { value: "currency", label: "Currency (INR)" },
  { value: "percentage", label: "Percentage (%)" },
  { value: "date", label: "Date" },
  { value: "datetime", label: "Date and time" },
  { value: "dropdown", label: "Dropdown" },
  { value: "multi_select", label: "Multiple selection" },
  { value: "boolean", label: "Yes or No" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone number" },
  { value: "location", label: "Location" },
  { value: "url", label: "URL" },
  { value: "record_ref", label: "Reference to existing record" },
  { value: "attachment", label: "Supporting document attachment" },
];

const SECTION_CHOICES = [
  { value: "constituency_location", label: "Constituency & Location" },
  { value: "representatives_officials", label: "Representatives & Officials" },
  { value: "welfare_financial", label: "Welfare & Financial Data" },
  { value: "mp_activities", label: "MP Office Activities" },
  { value: "official_documents", label: "Official Documents" },
  { value: "existing_modules", label: "Existing Module Imports" },
];

const TARGET_MODULES = [
  { value: "", label: "Custom Structured Storage (Default)" },
  { value: "grievances", label: "Grievances" },
  { value: "projects", label: "Projects & Reports" },
  { value: "events", label: "Events & Follow-ups" },
  { value: "schedules", label: "Schedule" },
  { value: "birthdays", label: "Birthday Wishes" },
];

interface DraftField {
  fieldKey?: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  defaultValue: string;
  optionsText: string;
  description: string;
  exampleValue: string;
  mappedCanonicalField: string;
  min: string;
  max: string;
}

function emptyField(): DraftField {
  return {
    label: "",
    type: "short_text",
    required: false,
    defaultValue: "",
    optionsText: "",
    description: "",
    exampleValue: "",
    mappedCanonicalField: "",
    min: "",
    max: "",
  };
}

function toDraftField(f: CustomTemplateFieldDef): DraftField {
  return {
    fieldKey: f.fieldKey,
    label: f.label,
    type: f.type,
    required: Boolean(f.required),
    defaultValue: f.defaultValue !== undefined ? String(f.defaultValue) : "",
    optionsText: (f.options || []).join(", "),
    description: f.description || "",
    exampleValue: f.exampleValue || "",
    mappedCanonicalField: f.mappedCanonicalField || "",
    min: f.validation?.min !== undefined ? String(f.validation.min) : "",
    max: f.validation?.max !== undefined ? String(f.validation.max) : "",
  };
}

export function CustomTemplateBuilder({
  token,
  defaultSection,
  onTemplateChanged,
}: {
  token: string;
  defaultSection: string;
  onTemplateChanged?: () => void;
}) {
  const [templates, setTemplates] = useState<CustomTemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [showAllSections, setShowAllSections] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [section, setSection] = useState(defaultSection || "official_documents");
  const [targetModule, setTargetModule] = useState("");
  const [changeSummary, setChangeSummary] = useState("");
  const [fields, setFields] = useState<DraftField[]>([emptyField()]);
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewValues, setPreviewValues] = useState<Record<string, unknown>>({});

  // Version history modal state
  const [historyTemplate, setHistoryTemplate] = useState<CustomTemplateItem | null>(null);
  const [versions, setVersions] = useState<CustomTemplateVersion[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await officeDataApi.listCustomTemplates(token, {
        includeArchived,
      });
      setTemplates(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load custom templates.");
    } finally {
      setLoading(false);
    }
  }, [token, includeArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const startCreate = () => {
    setEditingId(null);
    setName("");
    setDescription("");
    setSection(defaultSection || "official_documents");
    setTargetModule("");
    setChangeSummary("");
    setFields([
      {
        ...emptyField(),
        label: "Title / Subject",
        required: true,
        exampleValue: "Road repair request",
      },
    ]);
    setPreviewOpen(false);
    setEditorOpen(true);
    setNotice("");
    setError("");
  };

  const startEdit = (tpl: CustomTemplateItem) => {
    setEditingId(tpl.id);
    setName(tpl.name);
    setDescription(tpl.description || "");
    setSection(tpl.section);
    setTargetModule(tpl.targetModule || "");
    setChangeSummary("");
    setFields(
      tpl.fields.length ? tpl.fields.map(toDraftField) : [emptyField()],
    );
    setPreviewOpen(false);
    setEditorOpen(true);
    setNotice("");
    setError("");
  };

  const moveField = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= fields.length) return;
    setFields((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const buildPayloadFields = () =>
    fields.map((f, idx) => {
      const options =
        f.type === "dropdown" || f.type === "multi_select"
          ? f.optionsText
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      const validation: Record<string, number> = {};
      if (f.min.trim() !== "" && Number.isFinite(Number(f.min))) {
        validation.min = Number(f.min);
      }
      if (f.max.trim() !== "" && Number.isFinite(Number(f.max))) {
        validation.max = Number(f.max);
      }
      return {
        ...(f.fieldKey ? { fieldKey: f.fieldKey } : {}),
        label: f.label.trim(),
        type: f.type,
        required: f.required,
        order: idx,
        ...(f.defaultValue.trim() !== "" ? { defaultValue: f.defaultValue.trim() } : {}),
        ...(options ? { options } : {}),
        ...(Object.keys(validation).length ? { validation } : {}),
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
        ...(f.exampleValue.trim() ? { exampleValue: f.exampleValue.trim() } : {}),
        ...(f.mappedCanonicalField.trim()
          ? { mappedCanonicalField: f.mappedCanonicalField.trim() }
          : {}),
      };
    });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (!name.trim()) {
      setError("Template name is required.");
      return;
    }
    if (fields.some((f) => !f.label.trim())) {
      setError("Every field must have a label.");
      return;
    }
    setSaving(true);
    try {
      const payloadFields = buildPayloadFields();
      if (editingId) {
        await officeDataApi.updateCustomTemplate(token, editingId, {
          name: name.trim(),
          description: description.trim(),
          section,
          targetModule: targetModule || null,
          fields: payloadFields,
          changeSummary: changeSummary.trim() || undefined,
        });
        setNotice("Changes saved successfully.");
      } else {
        await officeDataApi.createCustomTemplate(token, {
          name: name.trim(),
          description: description.trim(),
          section,
          targetModule: targetModule || null,
          fields: payloadFields,
        });
        setNotice("Template created successfully.");
      }
      setEditorOpen(false);
      await load();
      onTemplateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save template.");
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (tpl: CustomTemplateItem) => {
    setError("");
    setNotice("");
    try {
      await officeDataApi.duplicateCustomTemplate(token, tpl.id);
      setNotice(`Duplicated "${tpl.name}".`);
      await load();
      onTemplateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to duplicate template.");
    }
  };

  const handleArchive = async (tpl: CustomTemplateItem) => {
    const nextArchive = !tpl.isArchived;
    if (
      nextArchive &&
      !window.confirm(
        `Archive custom template "${tpl.name}"? Existing saved records using this template will remain preserved.`,
      )
    ) {
      return;
    }
    setError("");
    try {
      await officeDataApi.archiveCustomTemplate(token, tpl.id, nextArchive);
      setNotice(
        nextArchive
          ? `Archived template "${tpl.name}".`
          : `Restored template "${tpl.name}".`,
      );
      await load();
      onTemplateChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update template status.");
    }
  };

  const openHistory = async (tpl: CustomTemplateItem) => {
    setError("");
    try {
      const res = await officeDataApi.getCustomTemplate(token, tpl.id);
      setHistoryTemplate(res.template);
      setVersions(res.versions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load version history.");
    }
  };

  const previewFields: CustomTemplateFieldDef[] = fields.map((f, i) => ({
    fieldKey: f.fieldKey || `preview_${i}`,
    label: f.label || `Field ${i + 1}`,
    type: f.type,
    required: f.required,
    order: i,
    options: f.optionsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    description: f.description,
    exampleValue: f.exampleValue,
  }));

  const displayedTemplates = showAllSections
    ? templates
    : templates.filter((t) => !defaultSection || t.section === defaultSection);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div>
          <h3 className="font-display text-base font-semibold">
            Custom Template Builder
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Create reusable templates with custom fields, Excel downloads, dynamic manual entry forms, and version history. Templates are optional when uploading existing office documents.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            Show archived
          </label>
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="size-3.5" />
            Create Template
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-400">
          {notice}
        </div>
      )}

      {editorOpen && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-4 rounded-xl border bg-card p-5"
        >
          <div className="flex items-center justify-between border-b pb-3">
            <h4 className="font-display text-sm font-semibold">
              {editingId ? "Edit Custom Template (Creates New Version)" : "New Custom Template"}
            </h4>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs hover:bg-muted"
              >
                <Eye className="size-3.5" />
                {previewOpen ? "Hide Preview" : "Preview Form"}
              </button>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs">
              <span className="font-medium text-muted-foreground">Template Name *</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. Mandal Drinking Water Review"
                className="mt-1 h-9 w-full rounded-lg border bg-background px-2.5 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-muted-foreground">Uploads Category</span>
              <select
                value={section}
                onChange={(e) => setSection(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border bg-background px-2.5 text-xs"
              >
                {SECTION_CHOICES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-muted-foreground">Connected Module (Optional)</span>
              <select
                value={targetModule}
                onChange={(e) => setTargetModule(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border bg-background px-2.5 text-xs"
              >
                {TARGET_MODULES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs">
              <span className="font-medium text-muted-foreground">Description</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief purpose of template"
                className="mt-1 h-9 w-full rounded-lg border bg-background px-2.5 text-xs"
              />
            </label>
          </div>

          {editingId && (
            <label className="block text-xs">
              <span className="font-medium text-muted-foreground">Version Change Note</span>
              <input
                value={changeSummary}
                onChange={(e) => setChangeSummary(e.target.value)}
                placeholder="Describe what changed in this version"
                className="mt-1 h-9 w-full rounded-lg border bg-background px-2.5 text-xs"
              />
            </label>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold">
                Template Fields ({fields.length})
              </p>
              <button
                type="button"
                onClick={() => setFields((prev) => [...prev, emptyField()])}
                className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium hover:bg-muted"
              >
                <Plus className="size-3.5" />
                Add Field
              </button>
            </div>

            {fields.map((field, idx) => (
              <div
                key={field.fieldKey || idx}
                className="space-y-2 rounded-lg border bg-muted/20 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    Field #{idx + 1}
                    {field.fieldKey ? ` (${field.fieldKey})` : ""}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveField(idx, -1)}
                      className="rounded p-1 hover:bg-muted disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === fields.length - 1}
                      onClick={() => moveField(idx, 1)}
                      className="rounded p-1 hover:bg-muted disabled:opacity-30"
                      title="Move down"
                    >
                      <ArrowDown className="size-3.5" />
                    </button>
                    {fields.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFields((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="rounded p-1 text-destructive hover:bg-destructive/10"
                        title="Remove field"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid gap-2 md:grid-cols-4">
                  <input
                    value={field.label}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((f, i) =>
                          i === idx ? { ...f, label: e.target.value } : f,
                        ),
                      )
                    }
                    placeholder="Field label *"
                    className="h-8 rounded border bg-background px-2 text-xs"
                  />
                  <select
                    value={field.type}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((f, i) =>
                          i === idx
                            ? { ...f, type: e.target.value as CustomFieldType }
                            : f,
                        ),
                      )
                    }
                    className="h-8 rounded border bg-background px-2 text-xs"
                  >
                    {FIELD_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  <input
                    value={field.exampleValue}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((f, i) =>
                          i === idx ? { ...f, exampleValue: e.target.value } : f,
                        ),
                      )
                    }
                    placeholder="Example value"
                    className="h-8 rounded border bg-background px-2 text-xs"
                  />
                  <label className="flex items-center gap-2 px-2 text-xs">
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(e) =>
                        setFields((prev) =>
                          prev.map((f, i) =>
                            i === idx ? { ...f, required: e.target.checked } : f,
                          ),
                        )
                      }
                    />
                    Required field
                  </label>
                </div>

                <div className="grid gap-2 md:grid-cols-3">
                  <input
                    value={field.description}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((f, i) =>
                          i === idx ? { ...f, description: e.target.value } : f,
                        ),
                      )
                    }
                    placeholder="Field help text / description"
                    className="h-8 rounded border bg-background px-2 text-xs"
                  />
                  <input
                    value={field.defaultValue}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((f, i) =>
                          i === idx ? { ...f, defaultValue: e.target.value } : f,
                        ),
                      )
                    }
                    placeholder="Default value (optional)"
                    className="h-8 rounded border bg-background px-2 text-xs"
                  />
                  {(field.type === "dropdown" || field.type === "multi_select") ? (
                    <input
                      value={field.optionsText}
                      onChange={(e) =>
                        setFields((prev) =>
                          prev.map((f, i) =>
                            i === idx ? { ...f, optionsText: e.target.value } : f,
                          ),
                        )
                      }
                      placeholder="Dropdown choices (comma-separated) *"
                      className="h-8 rounded border bg-background px-2 text-xs"
                    />
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        value={field.min}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((f, i) =>
                              i === idx ? { ...f, min: e.target.value } : f,
                            ),
                          )
                        }
                        placeholder="Min (opt.)"
                        className="h-8 rounded border bg-background px-2 text-xs"
                      />
                      <input
                        value={field.max}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((f, i) =>
                              i === idx ? { ...f, max: e.target.value } : f,
                            ),
                          )
                        }
                        placeholder="Max (opt.)"
                        className="h-8 rounded border bg-background px-2 text-xs"
                      />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {previewOpen && (
            <div className="space-y-3 rounded-lg border border-primary/30 bg-background p-4">
              <p className="text-xs font-semibold text-primary">
                Live Form Preview — {name || "Untitled Template"}
              </p>
              <CustomDynamicFormFields
                fields={previewFields}
                values={previewValues}
                onChange={(k, v) =>
                  setPreviewValues((prev) => ({ ...prev, [k]: v }))
                }
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="h-9 rounded-lg border px-4 text-xs hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Save className="size-3.5" />
              {saving ? "Saving…" : "Save Template"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground">
          Loading custom templates…
        </div>
      ) : displayedTemplates.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card p-8 text-center text-xs text-muted-foreground">
          No custom templates found for this category yet. Click <strong>Create Template</strong> to build one, or{" "}
          <button
            type="button"
            onClick={() => setShowAllSections((v) => !v)}
            className="underline text-primary"
          >
            {showAllSections ? "filter to current category" : `show all templates (${templates.length})`}
          </button>
          .
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Showing {displayedTemplates.length} template(s){" "}
              {showAllSections ? "across all categories" : "for this category"}
            </span>
            <button
              type="button"
              onClick={() => setShowAllSections((v) => !v)}
              className="text-primary hover:underline"
            >
              {showAllSections ? "Only this category" : `Show all (${templates.length})`}
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
          {displayedTemplates.map((tpl) => (
            <div
              key={tpl.id}
              className="flex flex-col justify-between gap-3 rounded-xl border bg-card p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-medium text-sm">{tpl.name}</h4>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {tpl.description || "No description"}
                    </p>
                  </div>
                  <span className="rounded-full border px-2 py-0.5 text-[11px] font-medium">
                    v{tpl.currentVersion}
                    {tpl.isArchived ? " · Archived" : ""}
                  </span>
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Section: {tpl.section}
                  {tpl.targetModule ? ` · Target: ${tpl.targetModule}` : ""}
                  {` · ${tpl.fields.length} field(s)`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 border-t pt-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthedFile(
                      `/api/office-data/custom-templates/${encodeURIComponent(tpl.id)}/xlsx`,
                      token,
                      `${tpl.name.replace(/\s+/g, "_")}_v${tpl.currentVersion}.xlsx`,
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                >
                  <Download className="size-3" />
                  Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(tpl)}
                  className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                >
                  <Pencil className="size-3" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void handleDuplicate(tpl)}
                  className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                >
                  <Copy className="size-3" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => void openHistory(tpl)}
                  className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                >
                  <History className="size-3" />
                  Versions
                </button>
                <button
                  type="button"
                  onClick={() => void handleArchive(tpl)}
                  className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                >
                  {tpl.isArchived ? (
                    <>
                      <RotateCcw className="size-3" />
                      Restore
                    </>
                  ) : (
                    <>
                      <Archive className="size-3" />
                      Archive
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
          </div>
        </div>
      )}

      {historyTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border bg-card p-5 shadow-lg">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-display text-base font-semibold">
                  Version History — {historyTemplate.name}
                </h4>
                <p className="text-xs text-muted-foreground">
                  Existing records remain linked to the version they were created with.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTemplate(null)}
                className="rounded p-1 hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {versions.map((v) => (
                <div key={v.id} className="rounded-lg border p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      Version {v.versionNumber} — {v.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthedFile(
                          `/api/office-data/custom-templates/${encodeURIComponent(historyTemplate.id)}/xlsx?version=${v.versionNumber}`,
                          token,
                          `${v.name.replace(/\s+/g, "_")}_v${v.versionNumber}.xlsx`,
                        )
                      }
                      className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] hover:bg-muted"
                    >
                      <Download className="size-3" />
                      Download v{v.versionNumber}
                    </button>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {v.changeSummary} · {v.createdBy} ·{" "}
                    {new Date(v.createdAt).toLocaleString()}
                  </p>
                  <p className="mt-1.5 text-[11px]">
                    Fields: {v.fields.map((f) => f.label).join(", ")}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
