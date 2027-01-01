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

export interface GeoHierarchyMandal {
  id?: string;
  name: string;
  constituency: string;
  division: string;
  kind?: "mandal" | "municipality" | "nagar_panchayat";
  villages: string[];
  wards?: string[];
  villageCount?: number;
  wardCount?: number;
}

export interface GeoHierarchyConstituency {
  id?: string;
  name: string;
  division: string;
  mandalCount?: number;
  mandals: GeoHierarchyMandal[];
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
    geoVersion?: number;
    fixedScope?: {
      state: string;
      district: string;
      parliamentaryConstituency: string;
      label: string;
      entireConstituencyLabel: string;
    };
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

export type DocumentProcessingStatus =
  | "uploaded"
  | "processing"
  | "extraction_completed"
  | "review_required"
  | "extraction_failed"
  | "imported"
  | "archived";

export type ClassificationStatus =
  | "uncategorized"
  | "category_suggested"
  | "review_required"
  | "categorized";

export type LocationAssignmentStatus =
  | "unassigned"
  | "parliamentary_wide"
  | "assigned";

export interface SuggestedLocation {
  state: string;
  district: string;
  parliamentaryConstituency: string;
  assemblyConstituency: string | null;
  mandalOrMunicipality: string | null;
  villageOrGp: string | null;
  locationAssignmentStatus: LocationAssignmentStatus;
  matchedFrom: string | null;
}

export interface DetectedDocumentGroup {
  groupId: string;
  sourceType: "worksheet" | "document_section" | "candidate_group";
  worksheetName?: string;
  pageNumber?: number;
  title: string;
  rowCount: number;
  sampleHeaders: string[];
  suggestedSection: OfficeSectionId;
  suggestedCategory: string;
  suggestedCategoryLabel: string;
  suggestedSubcategory: string;
  suggestedTargetModule: ExistingImportModule | null;
  suggestedLocation: SuggestedLocation;
  confidence: number;
  reason: string;
}

export interface DocumentLinkItem {
  id: string;
  section: OfficeSectionId;
  category?: string | null;
  target_module?: string | null;
  record_id?: string | null;
  worksheet_name?: string | null;
  page_number?: number | null;
  notes?: string | null;
  created_by: string;
  created_at: string;
}

export interface UploadsOverviewStats {
  awaitingReviewCount: number;
  uncategorizedCount: number;
  categorySuggestedCount: number;
  reviewRequiredCount: number;
  organizedDocumentsCount: number;
  extractionFailedCount: number;
  savedRecordsCount: number;
  totalDocumentsCount: number;
  openConflicts: number;
  uploadBatches: number;
  bySection: Record<
    string,
    {
      documents: number;
      records: number;
      verified: number;
      customRecords: number;
      templates: number;
    }
  >;
}

export type CustomFieldType =
  | "short_text"
  | "long_text"
  | "integer"
  | "decimal"
  | "currency"
  | "percentage"
  | "date"
  | "datetime"
  | "dropdown"
  | "multi_select"
  | "boolean"
  | "email"
  | "phone"
  | "location"
  | "url"
  | "record_ref"
  | "attachment";

export interface CustomTemplateFieldDef {
  fieldKey: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  order: number;
  defaultValue?: string | number | boolean | string[];
  validation?: {
    min?: number;
    max?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
  };
  options?: string[];
  description?: string;
  exampleValue?: string;
  mappedCanonicalField?: string;
}

export interface CustomTemplateItem {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  section: string;
  targetModule: string | null;
  category: string | null;
  currentVersion: number;
  isArchived: boolean;
  archivedAt?: string | null;
  createdBy: string;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
  fields: CustomTemplateFieldDef[];
}

export interface CustomTemplateVersion {
  id: string;
  versionNumber: number;
  name: string;
  description: string;
  section: string;
  targetModule: string | null;
  fields: CustomTemplateFieldDef[];
  changeSummary: string;
  createdBy: string;
  createdAt: string;
}

export interface CustomRecordItem {
  id: string;
  templateId: string;
  templateName: string;
  templateVersion: number;
  section: string;
  targetModule: string | null;
  canonicalRecordId: string | null;
  values: Record<string, unknown>;
  fields: CustomTemplateFieldDef[];
  assemblyConstituency?: string | null;
  mandalOrMunicipality?: string | null;
  villageOrGp?: string | null;
  sourceDocumentId?: string | null;
  verificationStatus: string;
  isConfidential: boolean;
  isArchived: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type ExistingImportModule =
  | "grievances"
  | "projects"
  | "events"
  | "followups"
  | "schedules"
  | "visits"
  | "birthdays";

export interface ModuleImportResult {
  targetModule: string;
  total: number;
  imported: number;
  duplicates: number;
  conflicts: number;
  createdIds: string[];
  failed: Array<{ row: number; reason: string }>;
}

export interface ConsolidatedOverview {
  locationProfiles: number;
  representativesAndOfficials: number;
  welfareRecords: number;
  welfareBeneficiaries: number;
  welfareSanctionedInr: number;
  welfareReleasedInr: number;
  welfareExpenditureInr: number;
  developmentProjects: number;
  projectsSanctionedInr: number;
  projectsExpenditureInr: number;
  officeActivities: number;
  activeDocuments: number;
  customTemplates: number;
}

export interface FlexibleWorksheetTable {
  tableIndex: number;
  title?: string;
  headerRowNumber: number;
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
}

export interface FlexibleWorksheetPreview {
  name: string;
  headerRowIndex: number;
  headers: string[];
  totalRows: number;
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
  tables: FlexibleWorksheetTable[];
}

export interface FlexibleUploadedDocumentItem {
  documentId: string;
  filename: string;
  title: string;
  fileType: string;
  fileSize: number;
  processingStatus: DocumentProcessingStatus;
  extractionStatus: string;
  extractionError?: string;
  classificationStatus?: ClassificationStatus;
  suggestedSection?: OfficeSectionId | null;
  suggestedCategory?: string | null;
  suggestedSubcategory?: string | null;
  suggestedTargetModule?: ExistingImportModule | null;
  suggestedLocation?: SuggestedLocation | null;
  classificationConfidence?: number;
  classificationReason?: string;
  isMixedDocument?: boolean;
  detectedGroups?: DetectedDocumentGroup[];
  duplicateChecksumWarning: { id: string; title: string; uploaded_at: string } | null;
  worksheetCount?: number;
  totalRowsExtracted?: number;
  candidateCount?: number;
}

export interface OfficeDocumentItem {
  id: string;
  workspaceId: string;
  section: OfficeSectionId;
  targetSection?: OfficeSectionId;
  targetCategory?: string;
  documentCategory?: string;
  title: string;
  originalFilename: string;
  fileType: string;
  mimeType: string;
  fileSize: number;
  fileChecksum: string;
  documentVersion: number;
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
  extractedText?: string | null;
  extractedPreview?: string;
  extractionStatus?: string;
  processingStatus: DocumentProcessingStatus | string;
  extractionError?: string | null;
  confidentiality: string;
  verificationStatus: string;
  classificationStatus?: ClassificationStatus;
  suggestedSection?: OfficeSectionId | null;
  suggestedCategory?: string | null;
  suggestedSubcategory?: string | null;
  suggestedTargetModule?: ExistingImportModule | null;
  suggestedLocation?: SuggestedLocation | null;
  suggestedReportingPeriod?: string | null;
  suggestedSourceAuthority?: string | null;
  classificationConfidence?: number | null;
  classificationReason?: string | null;
  detectedGroups?: DetectedDocumentGroup[];
  classificationHistory?: Array<Record<string, unknown>>;
  locationAssignmentStatus?: LocationAssignmentStatus;
  geoIdentifiers?: Record<string, string | null>;
  geoDiscrepancy?: {
    hasDiscrepancy?: boolean;
    reason?: string;
    selectedLocation?: string;
    detectedExternalPc?: string | null;
    detectedAssemblyConstituency?: string | null;
  } | null;
  uploadedBy: string;
  uploadedAt: string;
  updatedAt: string;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  deleteReason?: string | null;
  restoredAt?: string | null;
  restoredBy?: string | null;
}

export interface DocumentPreviewResponse {
  document: OfficeDocumentItem;
  worksheets: FlexibleWorksheetPreview[];
  pages: Array<{
    pageNumber: number;
    text: string;
    isScanned: boolean;
    tables: string[][][];
  }>;
  candidates: ExtractedCandidate[];
  links?: DocumentLinkItem[];
  fileVersions: Array<{
    id: string;
    version_number: number;
    original_filename: string;
    file_type: string;
    mime_type: string;
    file_size: number;
    file_checksum: string;
    processing_status: string;
    uploaded_by: string;
    created_at: string;
  }>;
  metadataVersions: Array<{
    id: string;
    version_number: number;
    snapshot: Record<string, unknown>;
    change_summary: string;
    changed_by: string;
    created_at: string;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    actor_email: string;
    actor_name: string;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

export function formatFileSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatProcessingLabel(status?: string): string {
  switch (status) {
    case "uploaded":
      return "Uploaded";
    case "processing":
      return "Processing";
    case "extraction_completed":
      return "Extraction completed";
    case "review_required":
      return "Review required";
    case "extraction_failed":
      return "Extraction failed";
    case "imported":
      return "Imported";
    case "archived":
      return "Archived";
    default:
      return status || "Uploaded";
  }
}

export function processingBadgeClass(status?: string): string {
  switch (status) {
    case "extraction_completed":
    case "imported":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    case "review_required":
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    case "extraction_failed":
      return "bg-rose-500/15 text-rose-400 border-rose-500/30";
    case "processing":
      return "bg-sky-500/15 text-sky-400 border-sky-500/30";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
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

export function formatClassificationLabel(status?: ClassificationStatus | string): string {
  switch (status) {
    case "uncategorized":
      return "Uncategorized";
    case "category_suggested":
      return "Category suggested";
    case "review_required":
      return "Review required";
    case "categorized":
      return "Categorized";
    default:
      return "Categorized";
  }
}

export function classificationBadgeClass(status?: ClassificationStatus | string): string {
  switch (status) {
    case "categorized":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    case "category_suggested":
      return "bg-sky-500/15 text-sky-400 border-sky-500/30";
    case "review_required":
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    case "uncategorized":
      return "bg-slate-500/15 text-slate-300 border-slate-500/30";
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
