import { api, apiUpload, apiUploadWithProgress } from "@/lib/api";
import { apiUrl } from "@/lib/apiBase";
import type {
  ConsolidatedOverview,
  CustomRecordItem,
  CustomTemplateFieldDef,
  CustomTemplateItem,
  CustomTemplateVersion,
  DocumentPreviewResponse,
  DocumentUploadResponse,
  ExistingImportModule,
  FlexibleUploadedDocumentItem,
  LocationAssignmentStatus,
  ModuleImportResult,
  OfficeDataCatalog,
  OfficeDocumentItem,
  OfficeRecordItem,
  OfficeSectionId,
  StagedBatchResponse,
  UploadBatchHistoryItem,
  UploadsOverviewStats,
} from "./officeDataTypes";

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "" && v !== false) {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : "";
}

export async function downloadAuthedFile(
  path: string,
  token: string,
  fallbackFilename: string,
): Promise<void> {
  const res = await fetch(apiUrl(path), {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get("content-disposition") || "";
  const match = /filename="?([^"]+)"?/i.exec(disp);
  const filename = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchAuthedBlobUrl(
  path: string,
  token: string,
): Promise<{ url: string; mimeType: string }> {
  const res = await fetch(apiUrl(path), {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message || `Preview failed (${res.status})`);
  }
  const blob = await res.blob();
  return {
    url: URL.createObjectURL(blob),
    mimeType: res.headers.get("content-type") || blob.type || "application/octet-stream",
  };
}

export const officeDataApi = {
  getCatalog: (token: string, geoMode: "full" | "summary" = "full") =>
    api<OfficeDataCatalog>(
      `/api/office-data/catalog${geoMode === "summary" ? "?geoMode=summary" : ""}`,
      { token },
    ),

  getGeographyMandals: (
    token: string,
    assemblyConstituency: string,
    signal?: AbortSignal,
  ) =>
    api<{
      assemblyConstituency: string;
      geoVersion?: number;
      mandals: import("./officeDataTypes").GeoHierarchyMandal[];
    }>(
      `/api/office-data/geography/mandals${qs({ assemblyConstituency })}`,
      { token, signal },
    ),

  getGeographyVillages: (
    token: string,
    assemblyConstituency: string,
    mandal: string,
    signal?: AbortSignal,
  ) =>
    api<{
      assemblyConstituency: string;
      mandal: string;
      kind: string;
      geoVersion?: number;
      items: string[];
    }>(
      `/api/office-data/geography/villages${qs({ assemblyConstituency, mandal })}`,
      { token, signal },
    ),

  getSummary: (token: string) =>
    api<{
      sections: Record<
        string,
        { total: number; verified: number; pending: number; conflicts: number }
      >;
      uploadBatches: number;
      openConflicts: number;
    }>("/api/office-data/summary", { token }),

  listRecords: (
    token: string,
    params: Record<string, string | number | boolean | undefined>,
    signal?: AbortSignal,
  ) =>
    api<{
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      rows: OfficeRecordItem[];
    }>(`/api/office-data/records${qs(params)}`, { token, signal }),

  getRecordDetails: (
    token: string,
    section: OfficeSectionId,
    id: string,
    category?: string,
  ) =>
    api<{
      record: OfficeRecordItem;
      sources: Array<Record<string, unknown>>;
      versions: Array<Record<string, unknown>>;
      verificationLogs: Array<Record<string, unknown>>;
      conflicts: Array<Record<string, unknown>>;
    }>(
      `/api/office-data/records/${encodeURIComponent(section)}/${encodeURIComponent(id)}${qs({ category })}`,
      { token },
    ),

  createRecord: (
    token: string,
    body: {
      section: OfficeSectionId;
      category: string;
      data: Record<string, unknown>;
      submitForVerification: boolean;
      sourceDocumentId?: string;
      pdfPageNumber?: number;
    },
  ) =>
    api<{ record: OfficeRecordItem }>("/api/office-data/records", {
      method: "POST",
      token,
      body,
    }),

  updateRecord: (
    token: string,
    section: OfficeSectionId,
    id: string,
    body: {
      category?: string;
      data: Record<string, unknown>;
      changeSummary?: string;
      submitForVerification?: boolean;
    },
  ) =>
    api<{ record: OfficeRecordItem }>(
      `/api/office-data/records/${encodeURIComponent(section)}/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        token,
        body,
      },
    ),

  verifyRecord: (
    token: string,
    section: OfficeSectionId,
    id: string,
    body: { action: "verify" | "reject" | "submit"; category?: string; notes?: string },
  ) =>
    api(
      `/api/office-data/records/${encodeURIComponent(section)}/${encodeURIComponent(id)}/verify`,
      { method: "POST", token, body },
    ),

  bulkVerify: (
    token: string,
    body: { section: OfficeSectionId; ids: string[]; notes?: string },
  ) =>
    api<{ verifiedCount: number; verifiedIds: string[]; skipped: Array<{ id: string; reason: string }> }>(
      "/api/office-data/records/bulk-verify",
      { method: "POST", token, body },
    ),

  archiveRecord: (
    token: string,
    section: OfficeSectionId,
    id: string,
    body: { archive: boolean; category?: string; reason?: string },
  ) =>
    api(
      `/api/office-data/records/${encodeURIComponent(section)}/${encodeURIComponent(id)}/archive`,
      { method: "POST", token, body },
    ),

  listConflicts: (token: string, status = "open") =>
    api<Array<Record<string, unknown>>>(
      `/api/office-data/conflicts${qs({ status })}`,
      { token },
    ),

  resolveConflict: (
    token: string,
    conflictId: string,
    body: {
      choice: "keep_existing" | "accept_incoming" | "manual";
      mergedValues?: Record<string, unknown>;
      reason: string;
    },
  ) =>
    api(`/api/office-data/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
      method: "POST",
      token,
      body,
    }),

  stageSpreadsheet: (
    token: string,
    file: File,
    params: {
      section: OfficeSectionId;
      category: string;
      worksheetName?: string;
      defaultLocation?: Record<string, unknown>;
    },
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("section", params.section);
    fd.append("category", params.category);
    if (params.worksheetName) fd.append("worksheetName", params.worksheetName);
    if (params.defaultLocation) {
      fd.append("defaultLocation", JSON.stringify(params.defaultLocation));
    }
    return apiUpload<StagedBatchResponse>(
      "/api/office-data/uploads/spreadsheet/stage",
      fd,
      token,
    );
  },

  previewSpreadsheetBatch: (
    token: string,
    batchId: string,
    body: {
      worksheetName?: string;
      headerRowIndex?: number;
      columnMapping?: Record<string, string>;
      defaultLocation?: Record<string, unknown>;
      rowOverrides?: Record<number, Record<string, unknown>>;
      excludedRowIndices?: number[];
    },
  ) =>
    api<StagedBatchResponse>(
      `/api/office-data/uploads/spreadsheet/${encodeURIComponent(batchId)}/preview`,
      { method: "POST", token, body },
    ),

  commitSpreadsheetBatch: (
    token: string,
    batchId: string,
    body: {
      saveMode?: "valid_only" | "include_conflicts";
      excludedRowIndices?: number[];
    },
  ) =>
    api<{
      batchId: string;
      processingStatus: string;
      imported: number;
      duplicates: number;
      conflicts: number;
      failed: number;
    }>(
      `/api/office-data/uploads/spreadsheet/${encodeURIComponent(batchId)}/commit`,
      { method: "POST", token, body },
    ),

  cancelSpreadsheetBatch: (token: string, batchId: string) =>
    api(
      `/api/office-data/uploads/spreadsheet/${encodeURIComponent(batchId)}/cancel`,
      { method: "POST", token },
    ),

  retryBatch: (token: string, batchId: string) =>
    api<{ imported: number; processingStatus: string }>(
      `/api/office-data/uploads/spreadsheet/${encodeURIComponent(batchId)}/retry`,
      { method: "POST", token },
    ),

  uploadDocument: (token: string, formData: FormData) =>
    apiUpload<DocumentUploadResponse>(
      "/api/office-data/documents/upload",
      formData,
      token,
    ),

  commitDocumentCandidates: (
    token: string,
    documentId: string,
    candidates: Array<{
      section: OfficeSectionId;
      category: string;
      pageNumber?: number;
      confidence?: number;
      fields: Record<string, unknown>;
    }>,
  ) =>
    api<{
      documentId: string;
      created: Array<{ section: string; category: string; id: string; status: string }>;
      errors: Array<{ index: number; error: string }>;
    }>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/extract-commit`,
      { method: "POST", token, body: { candidates } },
    ),

  linkDocument: (
    token: string,
    documentId: string,
    body: { section: OfficeSectionId; recordId: string; pdfPageNumber?: number },
  ) =>
    api(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/link`,
      { method: "POST", token, body },
    ),

  getUploadHistory: (
    token: string,
    params: { page?: number; limit?: number; section?: string },
  ) =>
    api<{
      total: number;
      page: number;
      limit: number;
      rows: UploadBatchHistoryItem[];
    }>(`/api/office-data/uploads/history${qs(params)}`, { token }),

  flexibleUploadDocuments: (
    token: string,
    formData: FormData,
    onProgress?: (pct: number) => void,
  ) =>
    apiUploadWithProgress<{
      uploadedCount: number;
      documents: FlexibleUploadedDocumentItem[];
    }>("/api/office-data/documents/flexible-upload", formData, token, onProgress),

  listDocuments: (
    token: string,
    params: Record<string, string | number | boolean | undefined>,
    signal?: AbortSignal,
  ) =>
    api<{
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      rows: OfficeDocumentItem[];
      uploaders: string[];
      workspaces: string[];
    }>(`/api/office-data/documents${qs(params)}`, { token, signal }),

  getDocumentPreview: (token: string, documentId: string) =>
    api<DocumentPreviewResponse>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/preview`,
      { token },
    ),

  updateDocument: (
    token: string,
    documentId: string,
    body: {
      title?: string;
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      issuingDepartment?: string | null;
      issuingAuthority?: string | null;
      state?: string | null;
      district?: string | null;
      parliamentaryConstituency?: string | null;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      wardOrSecretariat?: string | null;
      geographicalScope?: string | null;
      reportingPeriodStart?: string | null;
      reportingPeriodEnd?: string | null;
      documentSummary?: string | null;
      confidentiality?: string;
      extractedText?: string | null;
      processingStatus?: string;
      changeSummary?: string;
      strictGeo?: boolean;
    },
  ) =>
    api<DocumentPreviewResponse>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}`,
      { method: "PATCH", token, body },
    ),

  replaceDocumentFile: (
    token: string,
    documentId: string,
    file: File,
    notes?: string,
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    if (notes?.trim()) fd.append("notes", notes.trim());
    return apiUpload<DocumentPreviewResponse>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/replace`,
      fd,
      token,
    );
  },

  deleteDocument: (token: string, documentId: string, reason?: string) =>
    api<{ deleted: boolean; documentId: string }>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/delete`,
      { method: "POST", token, body: { reason } },
    ),

  restoreDocument: (token: string, documentId: string, reason?: string) =>
    api<DocumentPreviewResponse>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/restore`,
      { method: "POST", token, body: { reason } },
    ),

  getOverview: (token: string) =>
    api<UploadsOverviewStats>("/api/office-data/overview", { token }),

  reviewDocument: (
    token: string,
    documentId: string,
    body: {
      action?: "confirm" | "reclassify" | "leave_uncategorized" | "archive";
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      title?: string;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      locationAssignmentStatus?: LocationAssignmentStatus;
      issuingDepartment?: string | null;
      issuingAuthority?: string | null;
      notes?: string;
      linkGroups?: Array<{
        section: OfficeSectionId;
        category?: string;
        targetModule?: string | null;
        worksheetName?: string;
      }>;
    },
  ) =>
    api<DocumentPreviewResponse>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/review`,
      { method: "POST", token, body },
    ),

  bulkReviewDocuments: (
    token: string,
    body: {
      documentIds: string[];
      action:
        | "assign_category"
        | "assign_location"
        | "confirm_suggested"
        | "archive";
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      locationAssignmentStatus?: LocationAssignmentStatus;
      notes?: string;
    },
  ) =>
    api<{
      updatedCount: number;
      updatedIds: string[];
      failed: Array<{ id: string; error: string }>;
    }>("/api/office-data/documents/bulk-review", {
      method: "POST",
      token,
      body,
    }),

  createDocumentLink: (
    token: string,
    documentId: string,
    body: {
      section: OfficeSectionId;
      category?: string;
      targetModule?: string | null;
      recordId?: string | null;
      worksheetName?: string | null;
      notes?: string | null;
    },
  ) =>
    api<DocumentPreviewResponse>(
      `/api/office-data/documents/${encodeURIComponent(documentId)}/link`,
      { method: "POST", token, body },
    ),

  getConsolidatedOverview: (token: string) =>
    api<ConsolidatedOverview>("/api/office-data/consolidated-overview", { token }),

  listCustomTemplates: (
    token: string,
    params?: { section?: string; includeArchived?: boolean },
  ) =>
    api<{ items: CustomTemplateItem[] }>(
      `/api/office-data/custom-templates${qs(params || {})}`,
      { token },
    ),

  getCustomTemplate: (token: string, id: string) =>
    api<{ template: CustomTemplateItem; versions: CustomTemplateVersion[] }>(
      `/api/office-data/custom-templates/${encodeURIComponent(id)}`,
      { token },
    ),

  createCustomTemplate: (
    token: string,
    body: {
      name: string;
      description?: string;
      section: string;
      targetModule?: string | null;
      category?: string | null;
      fields: Array<Partial<CustomTemplateFieldDef> & { label: string; type: CustomTemplateFieldDef["type"] }>;
    },
  ) =>
    api<{ template: CustomTemplateItem; versions: CustomTemplateVersion[] }>(
      "/api/office-data/custom-templates",
      { method: "POST", token, body },
    ),

  updateCustomTemplate: (
    token: string,
    id: string,
    body: {
      name?: string;
      description?: string;
      section?: string;
      targetModule?: string | null;
      category?: string | null;
      fields?: Array<Partial<CustomTemplateFieldDef> & { label: string; type: CustomTemplateFieldDef["type"] }>;
      changeSummary?: string;
    },
  ) =>
    api<{ template: CustomTemplateItem; versions: CustomTemplateVersion[] }>(
      `/api/office-data/custom-templates/${encodeURIComponent(id)}`,
      { method: "PATCH", token, body },
    ),

  duplicateCustomTemplate: (token: string, id: string) =>
    api<{ template: CustomTemplateItem; versions: CustomTemplateVersion[] }>(
      `/api/office-data/custom-templates/${encodeURIComponent(id)}/duplicate`,
      { method: "POST", token },
    ),

  archiveCustomTemplate: (token: string, id: string, archive = true) =>
    api<{ id: string; isArchived: boolean }>(
      `/api/office-data/custom-templates/${encodeURIComponent(id)}/archive`,
      { method: "POST", token, body: { archive } },
    ),

  listCustomRecords: (
    token: string,
    params?: Record<string, string | number | boolean | undefined>,
  ) =>
    api<{
      items: CustomRecordItem[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>(`/api/office-data/custom-records${qs(params || {})}`, { token }),

  createCustomRecord: (
    token: string,
    body: {
      templateId: string;
      values: Record<string, unknown>;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      sourceDocumentId?: string;
      isConfidential?: boolean;
      strictGeo?: boolean;
    },
  ) =>
    api<{
      id: string;
      templateId: string;
      templateVersion: number;
      canonicalRecordId: string | null;
      values: Record<string, unknown>;
    }>("/api/office-data/custom-records", { method: "POST", token, body }),

  updateCustomRecord: (
    token: string,
    id: string,
    body: {
      values: Record<string, unknown>;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
    },
  ) =>
    api<{ id: string; values: Record<string, unknown> }>(
      `/api/office-data/custom-records/${encodeURIComponent(id)}`,
      { method: "PATCH", token, body },
    ),

  archiveCustomRecord: (token: string, id: string, archive = true) =>
    api<{ id: string; isArchived: boolean }>(
      `/api/office-data/custom-records/${encodeURIComponent(id)}/archive`,
      { method: "POST", token, body: { archive } },
    ),

  importToModule: (
    token: string,
    body: {
      targetModule: ExistingImportModule;
      rows: Array<Record<string, unknown>>;
      sourceDocumentId?: string;
    },
  ) =>
    api<ModuleImportResult>("/api/office-data/module-imports", {
      method: "POST",
      token,
      body,
    }),
};
