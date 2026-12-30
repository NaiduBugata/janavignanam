export type OfficeSectionId =
  | "constituency_location"
  | "representatives_officials"
  | "welfare_financial"
  | "development_projects"
  | "mp_activities"
  | "official_documents";

export type VerificationStatus =
  | "draft"
  | "processing"
  | "pending_verification"
  | "verified"
  | "conflict_detected"
  | "rejected"
  | "archived";

export type FieldInputType =
  | "text"
  | "textarea"
  | "number"
  | "currency"
  | "percentage"
  | "date"
  | "select"
  | "multiselect"
  | "boolean"
  | "email"
  | "phone";

export interface OfficeFieldDefinition {
  key: string;
  label: string;
  type: FieldInputType;
  required?: boolean;
  options?: readonly string[];
  placeholder?: string;
  helpText?: string;
  showInTable?: boolean;
  isGeo?: boolean;
  isMonetary?: boolean;
  categories?: readonly string[];
}

export interface OfficeCategoryDefinition {
  id: string;
  label: string;
  section: OfficeSectionId;
  entityTable: string;
  identityFields: readonly string[];
  conflictCheckFields: readonly string[];
  defaultRequiredFields: readonly string[];
}

export interface OfficeSectionDefinition {
  id: OfficeSectionId;
  label: string;
  shortLabel: string;
  description: string;
  categories: readonly OfficeCategoryDefinition[];
  fields: readonly OfficeFieldDefinition[];
}

export interface GeoHierarchyConstituency {
  name: string;
  division: string;
  mandals: Array<{
    name: string;
    constituency: string;
    division: string;
    villages: string[];
  }>;
}

export interface OfficeDataCatalog {
  sections: OfficeSectionDefinition[];
  statuses: {
    verification: VerificationStatus[];
    project: string[];
    appointment: string[];
    activity: string[];
    confidentiality: string[];
  };
  departments?: string[];
  geography: {
    workspaceId?: string;
    locationScopeMode?: string;
    states: string[];
    districts: string[];
    parliamentaryConstituencies: string[];
    constituencies: GeoHierarchyConstituency[];
  };
}

export type GeoFilterValue = {
  state: string;
  district: string;
  parliamentaryConstituency: string;
  assemblyConstituency: string;
  mandalOrMunicipality: string;
  villageOrGp: string;
  wardOrSecretariat: string;
};

export const emptyGeoFilter: GeoFilterValue = {
  state: "",
  district: "",
  parliamentaryConstituency: "",
  assemblyConstituency: "",
  mandalOrMunicipality: "",
  villageOrGp: "",
  wardOrSecretariat: "",
};

export interface OfficeRecordItem {
  id: string;
  workspaceId: string;
  section: OfficeSectionId;
  entityTable: string;
  category: string;
  verificationStatus: VerificationStatus;
  recordStatus: string;
  isConfidential: boolean;
  isArchived: boolean;
  version: number;
  createdBy: string;
  verifiedBy: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface StagedSpreadsheetRow {
  rowIndex: number;
  rowNumber: number;
  worksheetName: string;
  rawRow: Record<string, string>;
  normalized: Record<string, unknown>;
  status: "valid" | "invalid" | "duplicate" | "conflict" | "unmapped_location";
  errors: string[];
  warnings: string[];
  locationMatched: boolean;
  fingerprint: string;
  existingRecordId?: string;
  conflictingFields?: Array<{
    field: string;
    label: string;
    existingValue: unknown;
    incomingValue: unknown;
  }>;
  excluded?: boolean;
}

export interface StagedBatchResponse {
  batchId: string;
  sourceDocumentId: string;
  filename: string;
  fileType: string;
  fileChecksum: string;
  duplicateFileWarning: { id: string; filename: string; created_at: string } | null;
  worksheets: Array<{
    name: string;
    rowCount: number;
    headerRowIndex: number;
    headers: string[];
  }>;
  selectedWorksheet: string;
  columnMapping: Record<string, string>;
  summary: {
    total: number;
    valid: number;
    invalid: number;
    duplicate: number;
    conflict: number;
    unmappedLocations: number;
  };
  rows: StagedSpreadsheetRow[];
}

export interface ExtractedCandidate {
  section: OfficeSectionId;
  category: string;
  pageNumber: number;
  confidence: number;
  fields: Record<string, unknown>;
  sourceSnippet: string;
}

export interface DocumentUploadResponse {
  documentId: string;
  duplicateChecksumWarning: { id: string; title: string; uploaded_at: string } | null;
  extraction: {
    status: "completed" | "partial" | "failed";
    confidence: number;
    scannedDetected: boolean;
    ocrUsed: boolean;
    errorMessage?: string;
    pageCount: number;
    extractedTextPreview: string;
    candidates: ExtractedCandidate[];
  };
}

export interface UploadBatchHistoryItem {
  id: string;
  section: OfficeSectionId;
  category: string;
  filename: string;
  file_type: string;
  file_size: number;
  file_checksum: string;
  source_document_id: string | null;
  processing_status: string;
  total_records: number;
  imported_records: number;
  failed_records: number;
  duplicate_records: number;
  conflict_records: number;
  retry_count: number;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  linked_records_count: number;
}

export function formatInrDisplay(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  const formatted = `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  if (Math.abs(num) >= 10000000) {
    return `${formatted} (${(num / 10000000).toFixed(2)} Cr)`;
  }
  if (Math.abs(num) >= 100000) {
    return `${formatted} (${(num / 100000).toFixed(2)} L)`;
  }
  return formatted;
}

export function verificationBadgeClass(status: string): string {
  switch (status) {
    case "verified":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
    case "pending_verification":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";
    case "conflict_detected":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30";
    case "rejected":
      return "bg-destructive/15 text-destructive border-destructive/30";
    case "archived":
      return "bg-muted text-muted-foreground border-border";
    case "draft":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}

export function formatVerificationLabel(status: string): string {
  switch (status) {
    case "pending_verification":
      return "Pending verification";
    case "conflict_detected":
      return "Conflict detected";
    case "verified":
      return "Verified";
    case "draft":
      return "Draft";
    case "processing":
      return "Processing";
    case "rejected":
      return "Rejected";
    case "archived":
      return "Archived";
    default:
      return status;
  }
}
