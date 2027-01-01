import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomBytes, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { normalizeContactPhone, parseBirthday } from '../birthdays/birthdays';
import { DatabaseService } from '../database/database.service';
import { defaultStages } from '../workspace/progress-report';
import {
  generateCustomTemplateWorkbook,
  normalizeCustomTemplateFields,
  validateCustomRecordValues,
  type CustomTemplateFieldDef,
  type CustomTemplateInputField,
} from './office-data-custom';
import {
  WORKSPACE_FIXED_GEOGRAPHY,
  getDefaultLocationHierarchy,
  getKnownDepartments,
  normalizePlaceKey,
  recordMatchesLocationScope,
  resolveAndValidateWorkspaceGeography,
  samePlaceName,
} from '../iam/iam-locations';
import { hasPermission, type AuthenticatedPrincipal } from '../iam/iam.policy';
import { IamService } from '../iam/iam.service';
import {
  ACTIVITY_STATUSES,
  APPOINTMENT_STATUSES,
  CONFIDENTIALITY_LEVELS,
  OFFICE_DATA_SECTIONS,
  PROJECT_STATUSES,
  VERIFICATION_STATUSES,
  getCategoryOrThrow,
  getSectionOrThrow,
  isElectionCategory,
  type OfficeCategoryDefinition,
  type OfficeSectionId,
  type VerificationStatus,
} from './office-data.catalog';
import {
  OfficeDataExtractorService,
  type ExtractedCandidateRecord,
} from './office-data.extractor';
import {
  classifyUploadedDocument,
  evaluateGeoDiscrepancy,
  type ClassificationStatus,
  type DetectedDocumentGroup,
  type LocationAssignmentStatus,
} from './office-data-classifier';
import { runOfficeDataMigrations } from './office-data.migrations';
import {
  computeRecordFingerprint,
  detectConflicts,
  extractFlexibleSpreadsheet,
  normalizeAndValidateRecord,
  normalizeOfficeDate,
  parseSpreadsheetBuffer,
  safeFileName,
  sha256Buffer,
  suggestColumnMapping,
  validateDocumentUpload,
  validateFlexibleUpload,
  validateSpreadsheetUpload,
  type FlexibleWorksheetPreview,
  type ParsedSpreadsheet,
  type StagedRowResult,
} from './office-data.parsers';
import {
  buildRecordsCsvExport,
  buildRecordsExcelExport,
  buildRecordsPdfSummary,
  generateCategoryTemplateBuffer,
} from './office-data.templates';

export interface UploadedFilePayload {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface OfficeRecordListQuery {
  section: OfficeSectionId;
  category?: string;
  q?: string;
  state?: string;
  district?: string;
  parliamentaryConstituency?: string;
  assemblyConstituency?: string;
  mandalOrMunicipality?: string;
  villageOrGp?: string;
  wardOrSecretariat?: string;
  department?: string;
  scheme?: string;
  fundingAuthority?: string;
  financialYear?: string;
  projectStatus?: string;
  verificationStatus?: string;
  uploadBatchId?: string;
  uploadedBy?: string;
  dateFrom?: string;
  dateTo?: string;
  includeArchived?: boolean;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

type EntityTable = OfficeCategoryDefinition['entityTable'];

const ALLOWED_TABLES = new Set<EntityTable>([
  'office_data_location_profiles',
  'office_data_election_records',
  'office_data_people_directory',
  'office_data_welfare_financials',
  'office_data_development_projects',
  'office_data_activities',
  'office_data_source_documents',
]);

function assertSafeTable(table: string): EntityTable {
  if (!ALLOWED_TABLES.has(table as EntityTable)) {
    throw new BadRequestException(`Unsupported entity table: ${table}`);
  }
  return table as EntityTable;
}

/**
 * Maps snake_case DB rows to clean camelCase DTO objects while preserving typed numbers.
 */
function toCamelRecord(
  row: Record<string, unknown>,
  entityTable: EntityTable,
): Record<string, unknown> {
  const num = (v: unknown) =>
    v === null || v === undefined || v === '' ? null : Number(v);
  const dateStr = (v: unknown) => {
    if (v == null || v === '') return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).slice(0, 10);
  };
  const tsStr = (v: unknown) => {
    if (v == null || v === '') return null;
    if (v instanceof Date) return v.toISOString();
    return String(v);
  };

  const common = {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    entityTable,
    category: String(row.category ?? row.document_category ?? ''),
    state: row.state ?? null,
    district: row.district ?? null,
    parliamentaryConstituency: row.parliamentary_constituency ?? null,
    assemblyConstituency: row.assembly_constituency ?? null,
    mandalOrMunicipality: row.mandal_or_municipality ?? null,
    villageOrGp: row.village_or_gp ?? null,
    verificationStatus: String(
      row.verification_status || 'pending_verification',
    ),
    recordStatus: String(row.record_status || 'active'),
    isConfidential: Boolean(row.is_confidential),
    isArchived: Boolean(row.is_archived),
    archivedAt: tsStr(row.archived_at),
    version: Number(row.version ?? row.document_version ?? 1),
    fingerprint: row.fingerprint ?? null,
    createdBy: String(row.created_by ?? row.uploaded_by ?? ''),
    verifiedBy: row.verified_by ?? null,
    verifiedAt: tsStr(row.verified_at),
    createdAt: tsStr(row.created_at),
    updatedAt: tsStr(row.updated_at),
    geoIdentifiers:
      row.geo_identifiers && typeof row.geo_identifiers === 'object'
        ? row.geo_identifiers
        : undefined,
    attributes: (row.attributes ?? row.metadata ?? {}) as Record<
      string,
      unknown
    >,
  };

  switch (entityTable) {
    case 'office_data_location_profiles':
      return {
        ...common,
        section: 'constituency_location',
        officialLocationId: row.official_location_id ?? null,
        ward: row.ward ?? null,
        secretariat: row.secretariat ?? null,
        habitation: row.habitation ?? null,
        officialGeoCode: row.official_geo_code ?? null,
        locationAliases: Array.isArray(row.location_aliases)
          ? row.location_aliases
          : [],
        populationCount: num(row.population_count),
        populationReferenceYear: num(row.population_reference_year),
        aggregateElectorCount: num(row.aggregate_elector_count),
        facilityName: row.facility_name ?? null,
        facilityType: row.facility_type ?? null,
        effectiveDate: dateStr(row.effective_date),
        expiryDate: dateStr(row.expiry_date),
        sourceAuthority: row.source_authority ?? null,
        sourceReference: row.source_reference ?? null,
        remarks: row.remarks ?? null,
      };
    case 'office_data_election_records':
      return {
        ...common,
        section: 'constituency_location',
        ward: row.ward ?? null,
        electionType: row.election_type ?? null,
        electionYear: num(row.election_year),
        notificationNumber: row.notification_number ?? null,
        notificationDate: dateStr(row.notification_date),
        effectiveDate: dateStr(row.effective_date),
        expiryDate: dateStr(row.expiry_date),
        totalElectors: num(row.total_electors),
        votesPolled: num(row.votes_polled),
        winningCandidate: row.winning_candidate ?? null,
        winningParty: row.winning_party ?? null,
        runnerUpCandidate: row.runner_up_candidate ?? null,
        marginVotes: num(row.margin_votes),
        publishedResultSummary: row.published_result_summary ?? null,
        sourceAuthority: row.source_authority ?? null,
        sourceReference: row.source_reference ?? null,
        remarks: row.remarks ?? null,
      };
    case 'office_data_people_directory':
      return {
        ...common,
        section: 'representatives_officials',
        personType: row.person_type ?? null,
        fullName: row.full_name ?? null,
        officialDesignation: row.official_designation ?? null,
        department: row.department ?? null,
        organization: row.organization ?? null,
        officialJurisdiction: row.official_jurisdiction ?? null,
        wardOrSecretariat: row.ward_or_secretariat ?? null,
        officePhone: row.office_phone ?? null,
        officialEmail: row.official_email ?? null,
        termStartDate: dateStr(row.term_start_date),
        termEndDate: dateStr(row.term_end_date),
        appointmentStatus: row.appointment_status ?? 'Current',
        existingDirectoryRef: row.existing_directory_ref ?? null,
        sourceAuthority: row.source_authority ?? null,
        sourceReference: row.source_reference ?? null,
        lastVerifiedDate: dateStr(row.last_verified_date),
        remarks: row.remarks ?? null,
      };
    case 'office_data_welfare_financials':
      return {
        ...common,
        section: 'welfare_financial',
        schemeName: row.scheme_name ?? null,
        schemeCode: row.scheme_code ?? null,
        schemeType: row.scheme_type ?? null,
        fundingAuthority: row.funding_authority ?? null,
        responsibleDepartment: row.responsible_department ?? null,
        financialYear: row.financial_year ?? null,
        reportingPeriodStart: dateStr(row.reporting_period_start),
        reportingPeriodEnd: dateStr(row.reporting_period_end),
        wardOrSecretariat: row.ward_or_secretariat ?? null,
        aggregateBeneficiaryCount: num(row.aggregate_beneficiary_count),
        sanctionedAmountInr: num(row.sanctioned_amount_inr),
        releasedAmountInr: num(row.released_amount_inr),
        disbursedAmountInr: num(row.disbursed_amount_inr),
        expenditureAmountInr: num(row.expenditure_amount_inr),
        pendingAmountInr: num(row.pending_amount_inr),
        originalAmountRaw: row.original_amount_raw ?? null,
        originalUnit: row.original_unit ?? null,
        goNumber: row.go_number ?? null,
        sanctionDate: dateStr(row.sanction_date),
        sourceAuthority: row.source_authority ?? null,
        sourceReference: row.source_reference ?? null,
        lastUpdatedDate: dateStr(row.last_updated_date),
        remarks: row.remarks ?? null,
      };
    case 'office_data_development_projects':
      return {
        ...common,
        section: 'development_projects',
        officialWorkId: row.official_work_id ?? null,
        projectName: row.project_name ?? null,
        projectCategory: row.project_category ?? null,
        projectDescription: row.project_description ?? null,
        schemeName: row.scheme_name ?? null,
        fundingAuthority: row.funding_authority ?? null,
        executingAgency: row.executing_agency ?? null,
        responsibleDepartment: row.responsible_department ?? null,
        contractorName: row.contractor_name ?? null,
        wardOrSecretariat: row.ward_or_secretariat ?? null,
        geographicalCoverage: row.geographical_coverage ?? null,
        coveredVillages: Array.isArray(row.covered_villages)
          ? row.covered_villages
          : [],
        estimatedCostInr: num(row.estimated_cost_inr),
        sanctionedAmountInr: num(row.sanctioned_amount_inr),
        releasedAmountInr: num(row.released_amount_inr),
        expenditureInr: num(row.expenditure_inr),
        originalAmountRaw: row.original_amount_raw ?? null,
        originalUnit: row.original_unit ?? null,
        physicalProgressPct: num(row.physical_progress_pct),
        financialProgressPct: num(row.financial_progress_pct),
        sanctionDate: dateStr(row.sanction_date),
        commencementDate: dateStr(row.commencement_date),
        expectedCompletionDate: dateStr(row.expected_completion_date),
        actualCompletionDate: dateStr(row.actual_completion_date),
        projectStatus: row.project_status ?? 'Status unknown',
        pendingApprovals: row.pending_approvals ?? null,
        implementationChallenges: row.implementation_challenges ?? null,
        inspectionObservations: row.inspection_observations ?? null,
        documentedMpRole: row.documented_mp_role ?? null,
        supportingCorrespondence: row.supporting_correspondence ?? null,
        existingProjectRef: row.existing_project_ref ?? null,
        sourceAuthority: row.source_authority ?? null,
        sourceReference: row.source_reference ?? null,
        lastVerifiedDate: dateStr(row.last_verified_date),
        remarks: row.remarks ?? null,
      };
    case 'office_data_activities':
      return {
        ...common,
        section: 'mp_activities',
        activityId: row.activity_id ?? null,
        activityType: row.activity_type ?? null,
        programmeTitle: row.programme_title ?? null,
        activityDate: dateStr(row.activity_date),
        activityTime: row.activity_time ?? null,
        wardOrSecretariat: row.ward_or_secretariat ?? null,
        venue: row.venue ?? null,
        purpose: row.purpose ?? null,
        officialParticipants: row.official_participants ?? null,
        responsibleOfficer: row.responsible_officer ?? null,
        department: row.department ?? null,
        meetingObservations: row.meeting_observations ?? null,
        decisions: row.decisions ?? null,
        documentedCommitments: row.documented_commitments ?? null,
        requiredAction: row.required_action ?? null,
        assignedResponsibility: row.assigned_responsibility ?? null,
        deadline: dateStr(row.deadline),
        followUpDate: dateStr(row.follow_up_date),
        activityStatus: row.activity_status ?? null,
        outcome: row.outcome ?? null,
        existingRecordType: row.existing_record_type ?? null,
        existingRecordRef: row.existing_record_ref ?? null,
        sourceAuthority: row.source_authority ?? null,
        sourceReference: row.source_reference ?? null,
        remarks: row.remarks ?? null,
      };
    case 'office_data_source_documents':
      return {
        ...common,
        section: 'official_documents',
        documentCategory: row.document_category ?? null,
        title: row.title ?? null,
        referenceNumber: row.reference_number ?? null,
        issuingAuthority: row.issuing_authority ?? null,
        issuingDepartment: row.issuing_department ?? null,
        documentDate: dateStr(row.document_date),
        sender: row.sender ?? null,
        officialRecipient: row.official_recipient ?? null,
        subject: row.subject ?? null,
        wardOrSecretariat: row.ward_or_secretariat ?? null,
        geographicalScope: row.geographical_scope ?? null,
        relatedReference: row.related_reference ?? null,
        documentSummary: row.document_summary ?? null,
        extractedText: row.extracted_text ?? null,
        extractionStatus: row.extraction_status ?? 'pending',
        extractionConfidence: num(row.extraction_confidence),
        extractionError: row.extraction_error ?? null,
        originalFilename: row.original_filename ?? null,
        fileType: row.file_type ?? null,
        mimeType: row.mime_type ?? null,
        fileSize: num(row.file_size),
        fileChecksum: row.file_checksum ?? null,
        sourceUrl: row.source_url ?? null,
        documentVersion: num(row.document_version) ?? 1,
        confidentiality: row.confidentiality ?? 'internal',
        uploadedBy: row.uploaded_by ?? null,
        uploadedAt: tsStr(row.uploaded_at),
        targetSection:
          row.target_section ?? row.section ?? 'official_documents',
        targetCategory: row.target_category ?? row.document_category ?? null,
        reportingPeriodStart: dateStr(row.reporting_period_start),
        reportingPeriodEnd: dateStr(row.reporting_period_end),
        processingStatus: String(row.processing_status || 'uploaded'),
        isDeleted: Boolean(row.is_deleted),
        deletedAt: tsStr(row.deleted_at),
        deletedBy: row.deleted_by ?? null,
        deleteReason: row.delete_reason ?? null,
        restoredAt: tsStr(row.restored_at),
        restoredBy: row.restored_by ?? null,
        classificationStatus: (row.classification_status ??
          'categorized') as ClassificationStatus,
        suggestedSection: row.suggested_section ?? null,
        suggestedCategory: row.suggested_category ?? null,
        suggestedSubcategory: row.suggested_subcategory ?? null,
        suggestedTargetModule: row.suggested_target_module ?? null,
        suggestedLocation:
          row.suggested_location && typeof row.suggested_location === 'object'
            ? row.suggested_location
            : null,
        suggestedReportingPeriod: row.suggested_reporting_period ?? null,
        suggestedSourceAuthority: row.suggested_source_authority ?? null,
        classificationConfidence: num(row.classification_confidence),
        classificationReason: row.classification_reason ?? null,
        detectedGroups: Array.isArray(row.detected_groups)
          ? row.detected_groups
          : [],
        classificationHistory: Array.isArray(row.classification_history)
          ? row.classification_history
          : [],
        locationAssignmentStatus: (row.location_assignment_status ??
          'assigned') as LocationAssignmentStatus,
        geoIdentifiers:
          row.geo_identifiers && typeof row.geo_identifiers === 'object'
            ? row.geo_identifiers
            : {},
        geoDiscrepancy:
          row.geo_discrepancy && typeof row.geo_discrepancy === 'object'
            ? row.geo_discrepancy
            : null,
      };
  }
}

interface WorkspaceGeoCacheEntry {
  at: number;
  version: number;
  hierarchy: Awaited<ReturnType<IamService['getWorkspaceHierarchy']>>;
  states: string[];
  districts: string[];
  parliamentaryConstituencies: string[];
  departments: string[];
}

const GEO_CACHE_TTL_MS = 5 * 60 * 1000;
const JOB_WORKER_CONCURRENCY = 1;
const JOB_EXECUTION_TIMEOUT_MS = 45_000;

@Injectable()
export class OfficeDataService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OfficeDataService.name);
  private migrationsReady = false;
  private initPromise: Promise<void> | null = null;
  private shuttingDown = false;
  private activeWorkerCount = 0;
  private activeForegroundRequests = 0;
  private drainScheduled: ReturnType<typeof setTimeout> | null = null;
  private readonly workerId = `${hostname()}-${process.pid}-${randomBytes(3).toString('hex')}`;
  private readonly workspaceGeoCache = new Map<
    string,
    WorkspaceGeoCacheEntry
  >();
  private readonly workspaceHierarchyCache = new Map<
    string,
    { at: number; hierarchy: WorkspaceGeoCacheEntry['hierarchy'] }
  >();
  private geoCacheVersion = 1;

  constructor(
    private readonly db: DatabaseService,
    private readonly extractor: OfficeDataExtractorService,
    @Optional() private readonly iam?: IamService,
  ) {}

  onModuleDestroy(): void {
    this.shuttingDown = true;
    if (this.drainScheduled) {
      clearTimeout(this.drainScheduled);
      this.drainScheduled = null;
    }
  }

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }
    void this.ensureReady()
      .then(() => {
        setTimeout(() => {
          if (!this.shuttingDown) {
            void this.drainProcessingJobs(JOB_WORKER_CONCURRENCY).catch(
              () => undefined,
            );
          }
        }, 1200).unref();
      })
      .catch((err) => {
        this.logger.warn(
          `Office Data migration deferred until DB is ready: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  invalidateWorkspaceGeoCache(workspaceId?: string): void {
    this.geoCacheVersion += 1;
    if (workspaceId) {
      for (const k of this.workspaceGeoCache.keys()) {
        if (k.startsWith(`${workspaceId}:`)) this.workspaceGeoCache.delete(k);
      }
      this.workspaceHierarchyCache.delete(workspaceId);
    } else {
      this.workspaceGeoCache.clear();
      this.workspaceHierarchyCache.clear();
    }
  }

  async ensureReady(): Promise<void> {
    if (this.migrationsReady) return;
    if (this.initPromise) {
      await this.initPromise;
      return;
    }
    this.initPromise = (async () => {
      const ok = await this.db.ensureConnected();
      if (!ok) {
        throw new ServiceUnavailableException('Database is not connected');
      }
      await runOfficeDataMigrations(this.db, this.logger);
      this.migrationsReady = true;
    })();
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async getHierarchy(workspaceId: string) {
    const cached = this.workspaceHierarchyCache.get(workspaceId);
    if (cached && Date.now() - cached.at < GEO_CACHE_TTL_MS) {
      return cached.hierarchy;
    }
    const hierarchy =
      typeof this.iam?.getWorkspaceHierarchy === 'function'
        ? await this.iam.getWorkspaceHierarchy(workspaceId)
        : getDefaultLocationHierarchy();
    this.workspaceHierarchyCache.set(workspaceId, {
      at: Date.now(),
      hierarchy,
    });
    return hierarchy;
  }

  private filterVisibleConstituencies(
    principal: AuthenticatedPrincipal,
    constituencies: WorkspaceGeoCacheEntry['hierarchy']['constituencies'],
  ) {
    if (principal.locationScope.mode === 'workspace') {
      return constituencies;
    }
    return constituencies.filter((ac) => {
      if (principal.locationScope.mode === 'constituencies') {
        return principal.locationScope.constituencies.some((allowed) =>
          samePlaceName(allowed, ac.name),
        );
      }
      if (principal.locationScope.mode === 'mandals') {
        return ac.mandals.some((m) =>
          principal.locationScope.mandals.some((allowed) =>
            samePlaceName(allowed, m.name),
          ),
        );
      }
      if (principal.locationScope.mode === 'villages') {
        return ac.mandals.some((m) =>
          m.villages.some((v) =>
            principal.locationScope.villages.some((allowed) =>
              samePlaceName(allowed, v),
            ),
          ),
        );
      }
      return true;
    });
  }

  private async getCachedWorkspaceCatalogMeta(
    principal: AuthenticatedPrincipal,
  ): Promise<WorkspaceGeoCacheEntry> {
    const canConf = hasPermission(principal, 'office_data.confidential');
    const cacheKey = `${principal.workspaceId}:${canConf ? 'conf' : 'std'}:${principal.locationScope.mode}`;
    const existing = this.workspaceGeoCache.get(cacheKey);
    if (existing && Date.now() - existing.at < GEO_CACHE_TTL_MS) {
      return existing;
    }

    const [hierarchy, geoRows, deptRows] = await Promise.all([
      this.getHierarchy(principal.workspaceId),
      this.ensureReady()
        .then(() => {
          const scope = this.buildScopeSql(principal, canConf, 2);
          return this.db.query<{
            state: string | null;
            district: string | null;
            parliamentary_constituency: string | null;
          }>(
            `SELECT DISTINCT state, district, parliamentary_constituency
             FROM mediasphere.office_data_location_profiles
             WHERE workspace_id = $1 AND is_archived = false ${scope.sql}
             LIMIT 200`,
            [principal.workspaceId, ...scope.params],
          );
        })
        .catch(() => []),
      this.ensureReady()
        .then(() =>
          this.db.query<{ dept: string | null }>(
            `SELECT DISTINCT COALESCE(NULLIF(TRIM(doc->>'followUpDepartment'), ''), NULLIF(TRIM(doc->>'department'), '')) AS dept
             FROM mediasphere.documents
             WHERE collection = 'jv_records'
               AND doc->>'section' IN ('grievances', 'projects')
               AND COALESCE(NULLIF(TRIM(doc->>'workspaceId'), ''), 'default') = $1
             LIMIT 100`,
            [principal.workspaceId],
          ),
        )
        .catch(() => []),
    ]);

    const statesSet = new Set<string>([WORKSPACE_FIXED_GEOGRAPHY.state]);
    const districtsSet = new Set<string>([WORKSPACE_FIXED_GEOGRAPHY.district]);
    const pcsSet = new Set<string>([
      WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
    ]);
    for (const r of geoRows) {
      if (r.state && String(r.state).trim())
        statesSet.add(String(r.state).trim());
      if (r.district && String(r.district).trim())
        districtsSet.add(String(r.district).trim());
      if (
        r.parliamentary_constituency &&
        String(r.parliamentary_constituency).trim()
      ) {
        pcsSet.add(String(r.parliamentary_constituency).trim());
      }
    }

    const extraDepartments = deptRows
      .map((r) => String(r.dept || '').trim())
      .filter(Boolean);

    const entry: WorkspaceGeoCacheEntry = {
      at: Date.now(),
      version: this.geoCacheVersion,
      hierarchy,
      states: [...statesSet].sort((a, b) => a.localeCompare(b)),
      districts: [...districtsSet].sort((a, b) => a.localeCompare(b)),
      parliamentaryConstituencies: [...pcsSet].sort((a, b) =>
        a.localeCompare(b),
      ),
      departments: getKnownDepartments(extraDepartments),
    };
    this.workspaceGeoCache.set(cacheKey, entry);
    return entry;
  }

  async getCatalog(
    principal: AuthenticatedPrincipal,
    geoMode: 'full' | 'summary' = 'full',
  ) {
    const meta = await this.getCachedWorkspaceCatalogMeta(principal);
    const visibleConstituencies = this.filterVisibleConstituencies(
      principal,
      meta.hierarchy.constituencies,
    );

    const rawDepartments = meta.departments;
    const departments =
      principal.departmentScope.mode === 'selected'
        ? rawDepartments.filter((d) =>
            principal.departmentScope.departments.some(
              (allowed) =>
                allowed.trim().toLowerCase() === d.trim().toLowerCase(),
            ),
          )
        : rawDepartments;

    return {
      sections: OFFICE_DATA_SECTIONS,
      statuses: {
        verification: VERIFICATION_STATUSES,
        project: PROJECT_STATUSES,
        appointment: APPOINTMENT_STATUSES,
        activity: ACTIVITY_STATUSES,
        confidentiality: CONFIDENTIALITY_LEVELS,
      },
      departments,
      geography: {
        workspaceId: principal.workspaceId,
        locationScopeMode: principal.locationScope.mode,
        geoVersion: meta.version,
        fixedScope: WORKSPACE_FIXED_GEOGRAPHY,
        states: meta.states,
        districts: meta.districts,
        parliamentaryConstituencies: meta.parliamentaryConstituencies,
        constituencies:
          geoMode === 'summary'
            ? visibleConstituencies.map((ac) => ({
                id: ac.id,
                name: ac.name,
                division: ac.division,
                mandalCount: ac.mandals.length,
                mandals: [],
              }))
            : visibleConstituencies,
      },
    };
  }

  async getGeographyConstituencies(principal: AuthenticatedPrincipal) {
    const meta = await this.getCachedWorkspaceCatalogMeta(principal);
    const visible = this.filterVisibleConstituencies(
      principal,
      meta.hierarchy.constituencies,
    );
    return {
      workspaceId: principal.workspaceId,
      geoVersion: meta.version,
      fixedScope: WORKSPACE_FIXED_GEOGRAPHY,
      constituencies: visible.map((ac) => ({
        id: ac.id,
        name: ac.name,
        division: ac.division,
        mandalCount: ac.mandals.length,
      })),
    };
  }

  async getGeographyMandals(
    principal: AuthenticatedPrincipal,
    assemblyConstituency: string,
  ) {
    const acQuery = String(assemblyConstituency || '').trim();
    if (!acQuery) {
      return {
        assemblyConstituency: '',
        geoVersion: this.geoCacheVersion,
        mandals: [],
      };
    }
    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const visibleAcs = this.filterVisibleConstituencies(
      principal,
      hierarchy.constituencies,
    );
    const acNode = visibleAcs.find((ac) => samePlaceName(ac.name, acQuery));
    if (!acNode) {
      return {
        assemblyConstituency: acQuery,
        geoVersion: this.geoCacheVersion,
        mandals: [],
      };
    }

    const mandals =
      principal.locationScope.mode === 'mandals'
        ? acNode.mandals.filter((m) =>
            principal.locationScope.mandals.some((allowed) =>
              samePlaceName(allowed, m.name),
            ),
          )
        : acNode.mandals;

    return {
      assemblyConstituency: acNode.name,
      geoVersion: this.geoCacheVersion,
      mandals: mandals.map((m) => ({
        id: m.id,
        name: m.name,
        constituency: m.constituency,
        division: m.division,
        kind: m.kind || 'mandal',
        villageCount: m.villages.length,
        wardCount: m.wards?.length || 0,
      })),
    };
  }

  async getGeographyVillages(
    principal: AuthenticatedPrincipal,
    assemblyConstituency: string,
    mandal: string,
  ) {
    const acQuery = String(assemblyConstituency || '').trim();
    const mandalQuery = String(mandal || '').trim();
    if (!acQuery || !mandalQuery) {
      return {
        assemblyConstituency: acQuery,
        mandal: mandalQuery,
        kind: 'mandal' as const,
        geoVersion: this.geoCacheVersion,
        items: [] as string[],
      };
    }
    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const visibleAcs = this.filterVisibleConstituencies(
      principal,
      hierarchy.constituencies,
    );
    const acNode = visibleAcs.find((ac) => samePlaceName(ac.name, acQuery));
    const mandalNode = acNode?.mandals.find((m) =>
      samePlaceName(m.name, mandalQuery),
    );
    if (!mandalNode) {
      return {
        assemblyConstituency: acQuery,
        mandal: mandalQuery,
        kind: 'mandal' as const,
        geoVersion: this.geoCacheVersion,
        items: [] as string[],
      };
    }
    const rawItems = mandalNode.wards?.length
      ? mandalNode.wards
      : mandalNode.villages || [];
    const items =
      principal.locationScope.mode === 'villages'
        ? rawItems.filter((v) =>
            principal.locationScope.villages.some((allowed) =>
              samePlaceName(allowed, v),
            ),
          )
        : rawItems;

    return {
      assemblyConstituency: acNode!.name,
      mandal: mandalNode.name,
      kind:
        mandalNode.kind ||
        (mandalNode.wards?.length ? 'municipality' : 'mandal'),
      geoVersion: this.geoCacheVersion,
      items,
    };
  }

  async getSectionSummary(principal: AuthenticatedPrincipal) {
    await this.ensureReady();
    const canConf = hasPermission(principal, 'office_data.confidential');
    const tables: Array<{
      section: OfficeSectionId;
      table: EntityTable;
    }> = [
      {
        section: 'constituency_location',
        table: 'office_data_location_profiles',
      },
      {
        section: 'constituency_location',
        table: 'office_data_election_records',
      },
      {
        section: 'representatives_officials',
        table: 'office_data_people_directory',
      },
      { section: 'welfare_financial', table: 'office_data_welfare_financials' },
      {
        section: 'development_projects',
        table: 'office_data_development_projects',
      },
      { section: 'mp_activities', table: 'office_data_activities' },
      { section: 'official_documents', table: 'office_data_source_documents' },
    ];

    const counts: Record<
      string,
      { total: number; verified: number; pending: number; conflicts: number }
    > = {};
    for (const sec of OFFICE_DATA_SECTIONS) {
      counts[sec.id] = { total: 0, verified: 0, pending: 0, conflicts: 0 };
    }

    for (const item of tables) {
      const scope = this.buildScopeSql(principal, canConf, 2);
      const deletedClause =
        item.table === 'office_data_source_documents'
          ? ' AND COALESCE(is_deleted, false) = false'
          : '';
      const rows = await this.db.query<{
        verification_status: string;
        cnt: string;
      }>(
        `SELECT verification_status, COUNT(*)::text AS cnt
         FROM mediasphere.${item.table}
         WHERE workspace_id = $1 AND is_archived = false${deletedClause} ${scope.sql}
         GROUP BY verification_status`,
        [principal.workspaceId, ...scope.params],
      );
      for (const r of rows) {
        const n = Number(r.cnt) || 0;
        counts[item.section].total += n;
        if (r.verification_status === 'verified')
          counts[item.section].verified += n;
        if (r.verification_status === 'pending_verification')
          counts[item.section].pending += n;
        if (r.verification_status === 'conflict_detected')
          counts[item.section].conflicts += n;
      }
    }

    const [batchRow] = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM mediasphere.office_data_upload_batches WHERE workspace_id = $1`,
      [principal.workspaceId],
    );
    const [conflictRow] = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM mediasphere.office_data_conflicts WHERE workspace_id = $1 AND status = 'open'`,
      [principal.workspaceId],
    );

    return {
      sections: counts,
      uploadBatches: Number(batchRow?.cnt || 0),
      openConflicts: Number(conflictRow?.cnt || 0),
    };
  }

  /**
   * Builds mandatory workspace, confidentiality, and geographical IAM enforcement SQL clauses.
   */
  private buildScopeSql(
    principal: AuthenticatedPrincipal,
    canConfidential: boolean,
    nextParamIdx: number,
  ): { sql: string; params: unknown[]; nextIdx: number } {
    const clauses: string[] = [];
    const params: unknown[] = [];
    let idx = nextParamIdx;

    if (!canConfidential) {
      clauses.push('AND is_confidential = false');
    }

    const scope = principal.locationScope;
    if (scope.mode === 'constituencies') {
      if (!scope.constituencies.length) {
        clauses.push('AND 1 = 0');
      } else {
        clauses.push(
          `AND LOWER(COALESCE(assembly_constituency, '')) = ANY($${idx}::text[])`,
        );
        params.push(scope.constituencies.map((c) => normalizePlaceKey(c)));
        idx++;
      }
    } else if (scope.mode === 'mandals') {
      if (!scope.mandals.length) {
        clauses.push('AND 1 = 0');
      } else {
        clauses.push(
          `AND LOWER(COALESCE(mandal_or_municipality, '')) = ANY($${idx}::text[])`,
        );
        params.push(scope.mandals.map((m) => normalizePlaceKey(m)));
        idx++;
      }
    } else if (scope.mode === 'villages') {
      if (!scope.villages.length) {
        clauses.push('AND 1 = 0');
      } else {
        clauses.push(
          `AND LOWER(COALESCE(village_or_gp, '')) = ANY($${idx}::text[])`,
        );
        params.push(scope.villages.map((v) => normalizePlaceKey(v)));
        idx++;
      }
    } else if (scope.mode === 'records') {
      if (!scope.recordIds.length) {
        clauses.push('AND 1 = 0');
      } else {
        clauses.push(`AND id = ANY($${idx}::text[])`);
        params.push(scope.recordIds);
        idx++;
      }
    }

    return { sql: clauses.join(' '), params, nextIdx: idx };
  }

  private assertPrincipalCanAccessRecord(
    principal: AuthenticatedPrincipal,
    row: Record<string, unknown>,
  ): void {
    if (String(row.workspace_id || '') !== principal.workspaceId) {
      throw new ForbiddenException('Workspace access denied.');
    }
    const isConf =
      row.is_confidential === true ||
      row.confidentiality === 'confidential' ||
      row.confidentiality === 'restricted';
    if (isConf && !hasPermission(principal, 'office_data.confidential')) {
      throw new ForbiddenException(
        'Missing permission (office_data.confidential) for confidential record.',
      );
    }
    const scope = principal.locationScope;
    if (scope.mode === 'workspace') return;
    if (scope.mode === 'records') {
      if (!scope.recordIds.includes(String(row.id))) {
        throw new ForbiddenException('Record outside authorized scope.');
      }
      return;
    }
    const ac = String(row.assembly_constituency || '');
    const mandal = String(row.mandal_or_municipality || '');
    const village = String(row.village_or_gp || '');
    if (scope.mode === 'constituencies') {
      if (!scope.constituencies.some((c) => samePlaceName(c, ac))) {
        throw new ForbiddenException('Constituency outside authorized scope.');
      }
    } else if (scope.mode === 'mandals') {
      if (!scope.mandals.some((m) => samePlaceName(m, mandal))) {
        throw new ForbiddenException('Mandal outside authorized scope.');
      }
    } else if (scope.mode === 'villages') {
      if (!scope.villages.some((v) => samePlaceName(v, village))) {
        throw new ForbiddenException('Village outside authorized scope.');
      }
    }
  }

  private tablesForSection(
    section: OfficeSectionId,
    category?: string,
  ): EntityTable[] {
    if (category) {
      return [getCategoryOrThrow(section, category).entityTable];
    }
    if (section === 'constituency_location') {
      return ['office_data_location_profiles', 'office_data_election_records'];
    }
    return [getSectionOrThrow(section).categories[0].entityTable];
  }

  async listRecords(
    principal: AuthenticatedPrincipal,
    query: OfficeRecordListQuery,
  ) {
    await this.ensureReady();
    getSectionOrThrow(query.section);
    const canConf = hasPermission(principal, 'office_data.confidential');
    const tables = this.tablesForSection(query.section, query.category);

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const offset = (page - 1) * limit;

    const allRows: Array<Record<string, unknown>> = [];
    let totalCount = 0;

    for (const table of tables) {
      const { whereSql, params } = this.buildListWhereSql(
        table,
        principal,
        canConf,
        query,
      );
      const countRes = await this.db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM mediasphere.${table} WHERE ${whereSql}`,
        params,
      );
      totalCount += Number(countRes[0]?.cnt || 0);

      const orderCol = this.resolveSortColumn(table, query.sortBy);
      const orderDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';

      // When combining two tables (e.g. location_profiles + election_records), fetch up to page*limit
      const fetchLimit = tables.length > 1 ? page * limit : limit;
      const fetchOffset = tables.length > 1 ? 0 : offset;

      const rows = await this.db.query(
        `SELECT ${this.selectColumnsSql(table)}
         FROM mediasphere.${table}
         WHERE ${whereSql}
         ORDER BY ${orderCol} ${orderDir}, id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, fetchLimit, fetchOffset],
      );
      for (const row of rows) {
        allRows.push(toCamelRecord(row, table));
      }
    }

    const sortedRows =
      tables.length > 1
        ? allRows
            .sort((a, b) =>
              String(b.updatedAt || '').localeCompare(
                String(a.updatedAt || ''),
              ),
            )
            .slice(offset, offset + limit)
        : allRows;

    return {
      total: totalCount,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      rows: sortedRows,
    };
  }

  private selectColumnsSql(table: EntityTable): string {
    if (table === 'office_data_source_documents') {
      return `id, workspace_id, section, document_category, title, reference_number, issuing_authority,
        issuing_department, document_date, sender, official_recipient, subject, state, district,
        parliamentary_constituency, assembly_constituency, mandal_or_municipality, village_or_gp,
        ward_or_secretariat, geographical_scope, related_reference, document_summary,
        LEFT(COALESCE(extracted_text, ''), 1200) AS extracted_text,
        extraction_status, extraction_confidence, extraction_error, original_filename, file_type,
        mime_type, file_size, file_checksum, source_url, document_version, confidentiality,
        is_confidential, verification_status, record_status, is_archived, archived_at, fingerprint,
        uploaded_by, uploaded_at, verified_by, verified_at, metadata, created_at, updated_at`;
    }
    return '*';
  }

  private resolveSortColumn(table: EntityTable, sortBy?: string): string {
    const allowed: Record<string, string> = {
      updatedAt: 'updated_at',
      createdAt: 'created_at',
      verificationStatus: 'verification_status',
      category:
        table === 'office_data_source_documents'
          ? 'document_category'
          : 'category',
      assemblyConstituency: 'assembly_constituency',
    };
    if (table === 'office_data_welfare_financials') {
      allowed.sanctionedAmountInr = 'sanctioned_amount_inr';
      allowed.financialYear = 'financial_year';
      allowed.schemeName = 'scheme_name';
    }
    if (table === 'office_data_development_projects') {
      allowed.sanctionedAmountInr = 'sanctioned_amount_inr';
      allowed.projectStatus = 'project_status';
      allowed.projectName = 'project_name';
    }
    if (table === 'office_data_people_directory') {
      allowed.fullName = 'full_name';
    }
    if (table === 'office_data_activities') {
      allowed.activityDate = 'activity_date';
    }
    if (table === 'office_data_source_documents') {
      allowed.documentDate = 'document_date';
      allowed.title = 'title';
    }
    return (sortBy && allowed[sortBy]) || 'updated_at';
  }

  private buildListWhereSql(
    table: EntityTable,
    principal: AuthenticatedPrincipal,
    canConf: boolean,
    query: OfficeRecordListQuery,
  ): { whereSql: string; params: unknown[] } {
    const params: unknown[] = [principal.workspaceId];
    const parts: string[] = ['workspace_id = $1'];
    let idx = 2;

    const scope = this.buildScopeSql(principal, canConf, idx);
    if (scope.sql) parts.push(scope.sql.replace(/^AND\s+/i, ''));
    params.push(...scope.params);
    idx = scope.nextIdx;

    if (!query.includeArchived) {
      parts.push('is_archived = false');
    }
    if (table === 'office_data_source_documents') {
      parts.push('COALESCE(is_deleted, false) = false');
    }

    const catCol =
      table === 'office_data_source_documents'
        ? 'document_category'
        : 'category';
    if (query.category) {
      parts.push(`${catCol} = $${idx++}`);
      params.push(query.category);
    }
    if (query.verificationStatus) {
      parts.push(`verification_status = $${idx++}`);
      params.push(query.verificationStatus);
    }
    if (query.state) {
      parts.push(`LOWER(COALESCE(state, '')) = LOWER($${idx++})`);
      params.push(query.state.trim());
    }
    if (query.district) {
      parts.push(`LOWER(COALESCE(district, '')) = LOWER($${idx++})`);
      params.push(query.district.trim());
    }
    if (query.parliamentaryConstituency) {
      parts.push(
        `LOWER(COALESCE(parliamentary_constituency, '')) = LOWER($${idx++})`,
      );
      params.push(query.parliamentaryConstituency.trim());
    }
    if (query.assemblyConstituency) {
      const acTrim = query.assemblyConstituency.trim();
      if (acTrim.toLowerCase() === 'entire parliamentary constituency') {
        parts.push(`COALESCE(assembly_constituency, '') = ''`);
      } else if (normalizePlaceKey(acTrim) === 'sattenapalli') {
        parts.push(
          `LOWER(COALESCE(assembly_constituency, '')) IN ('sattenapalle', 'sattenapalli')`,
        );
      } else {
        parts.push(
          `LOWER(COALESCE(assembly_constituency, '')) = LOWER($${idx++})`,
        );
        params.push(acTrim);
      }
    }
    if (query.mandalOrMunicipality) {
      parts.push(
        `LOWER(COALESCE(mandal_or_municipality, '')) = LOWER($${idx++})`,
      );
      params.push(query.mandalOrMunicipality.trim());
    }
    if (query.villageOrGp) {
      parts.push(`LOWER(COALESCE(village_or_gp, '')) = LOWER($${idx++})`);
      params.push(query.villageOrGp.trim());
    }
    if (query.wardOrSecretariat) {
      const wardCol =
        table === 'office_data_location_profiles' ||
        table === 'office_data_election_records'
          ? 'ward'
          : 'ward_or_secretariat';
      parts.push(`LOWER(COALESCE(${wardCol}, '')) = LOWER($${idx++})`);
      params.push(query.wardOrSecretariat.trim());
    }

    if (query.uploadedBy) {
      const byCol =
        table === 'office_data_source_documents' ? 'uploaded_by' : 'created_by';
      parts.push(`LOWER(${byCol}) LIKE LOWER($${idx++})`);
      params.push(`%${query.uploadedBy.trim()}%`);
    }

    if (query.uploadBatchId) {
      parts.push(
        `EXISTS (SELECT 1 FROM mediasphere.office_data_record_sources s WHERE s.workspace_id = $1 AND s.entity_table = $${idx} AND s.record_id = ${table}.id AND s.upload_batch_id = $${idx + 1})`,
      );
      params.push(table, query.uploadBatchId);
      idx += 2;
    }

    if (query.department) {
      const deptCols: Partial<Record<EntityTable, string>> = {
        office_data_people_directory: 'department',
        office_data_welfare_financials: 'responsible_department',
        office_data_development_projects: 'responsible_department',
        office_data_activities: 'department',
        office_data_source_documents: 'issuing_department',
      };
      const col = deptCols[table];
      if (col) {
        parts.push(`LOWER(COALESCE(${col}, '')) LIKE LOWER($${idx++})`);
        params.push(`%${query.department.trim()}%`);
      }
    }

    if (query.scheme) {
      if (
        table === 'office_data_welfare_financials' ||
        table === 'office_data_development_projects'
      ) {
        parts.push(`LOWER(COALESCE(scheme_name, '')) LIKE LOWER($${idx++})`);
        params.push(`%${query.scheme.trim()}%`);
      }
    }

    if (query.fundingAuthority) {
      if (
        table === 'office_data_welfare_financials' ||
        table === 'office_data_development_projects'
      ) {
        parts.push(
          `LOWER(COALESCE(funding_authority, '')) LIKE LOWER($${idx++})`,
        );
        params.push(`%${query.fundingAuthority.trim()}%`);
      }
    }

    if (query.financialYear && table === 'office_data_welfare_financials') {
      parts.push(`LOWER(COALESCE(financial_year, '')) = LOWER($${idx++})`);
      params.push(query.financialYear.trim());
    }

    if (query.projectStatus && table === 'office_data_development_projects') {
      parts.push(`project_status = $${idx++}`);
      params.push(query.projectStatus);
    }

    if (query.dateFrom || query.dateTo) {
      const dateCol = this.dateColumnForTable(table);
      if (query.dateFrom) {
        parts.push(`${dateCol} >= $${idx++}::date`);
        params.push(query.dateFrom);
      }
      if (query.dateTo) {
        parts.push(`${dateCol} <= $${idx++}::date`);
        params.push(query.dateTo);
      }
    }

    if (query.q && query.q.trim()) {
      const needle = `%${query.q.trim()}%`;
      const searchCols = this.searchColumnsForTable(table);
      parts.push(
        `(${searchCols.map((c) => `COALESCE(${c}::text, '') ILIKE $${idx}`).join(' OR ')})`,
      );
      params.push(needle);
      idx++;
    }

    return { whereSql: parts.join(' AND '), params };
  }

  private dateColumnForTable(table: EntityTable): string {
    switch (table) {
      case 'office_data_election_records':
        return 'COALESCE(notification_date, effective_date, created_at::date)';
      case 'office_data_people_directory':
        return 'COALESCE(term_start_date, last_verified_date, created_at::date)';
      case 'office_data_welfare_financials':
        return 'COALESCE(sanction_date, reporting_period_start, created_at::date)';
      case 'office_data_development_projects':
        return 'COALESCE(sanction_date, commencement_date, created_at::date)';
      case 'office_data_activities':
        return 'COALESCE(activity_date, deadline, created_at::date)';
      case 'office_data_source_documents':
        return 'COALESCE(document_date, uploaded_at::date)';
      default:
        return 'COALESCE(effective_date, created_at::date)';
    }
  }

  private searchColumnsForTable(table: EntityTable): string[] {
    switch (table) {
      case 'office_data_location_profiles':
        return [
          'official_location_id',
          'assembly_constituency',
          'mandal_or_municipality',
          'village_or_gp',
          'ward',
          'secretariat',
          'habitation',
          'facility_name',
          'official_geo_code',
          'source_authority',
          'remarks',
        ];
      case 'office_data_election_records':
        return [
          'election_type',
          'notification_number',
          'assembly_constituency',
          'winning_candidate',
          'winning_party',
          'published_result_summary',
          'source_authority',
        ];
      case 'office_data_people_directory':
        return [
          'full_name',
          'official_designation',
          'department',
          'organization',
          'official_jurisdiction',
          'assembly_constituency',
          'mandal_or_municipality',
          'village_or_gp',
          'office_phone',
          'official_email',
        ];
      case 'office_data_welfare_financials':
        return [
          'scheme_name',
          'scheme_code',
          'funding_authority',
          'responsible_department',
          'financial_year',
          'go_number',
          'assembly_constituency',
          'mandal_or_municipality',
          'village_or_gp',
        ];
      case 'office_data_development_projects':
        return [
          'official_work_id',
          'project_name',
          'scheme_name',
          'responsible_department',
          'executing_agency',
          'assembly_constituency',
          'mandal_or_municipality',
          'village_or_gp',
          'geographical_coverage',
        ];
      case 'office_data_activities':
        return [
          'activity_id',
          'programme_title',
          'venue',
          'purpose',
          'department',
          'responsible_officer',
          'documented_commitments',
          'decisions',
          'assembly_constituency',
          'mandal_or_municipality',
          'village_or_gp',
        ];
      case 'office_data_source_documents':
        return [
          'title',
          'reference_number',
          'issuing_authority',
          'issuing_department',
          'subject',
          'original_filename',
          'document_summary',
          'extracted_text',
          'related_reference',
        ];
    }
  }

  async createManualRecord(
    principal: AuthenticatedPrincipal,
    body: {
      section: OfficeSectionId;
      category: string;
      data: Record<string, unknown>;
      submitForVerification?: boolean;
      sourceDocumentId?: string;
      pdfPageNumber?: number;
    },
  ) {
    await this.ensureReady();
    if (body.section === 'official_documents') {
      const catDef = getCategoryOrThrow('official_documents', body.category);
      const data = body.data || {};
      const title = String(data.title || '').trim();
      if (!title) {
        throw new BadRequestException('Document Title is required.');
      }
      const hierarchy = await this.getHierarchy(principal.workspaceId);
      const resolvedGeo = resolveAndValidateWorkspaceGeography(
        {
          state: data.state as string | undefined,
          district: data.district as string | undefined,
          parliamentaryConstituency: data.parliamentaryConstituency as
            string | undefined,
          assemblyConstituency: data.assemblyConstituency as string | undefined,
          mandalOrMunicipality: data.mandalOrMunicipality as string | undefined,
          villageOrGp: data.villageOrGp as string | undefined,
          wardOrSecretariat: (data.wardOrSecretariat ?? data.ward) as
            string | undefined,
          geographicalScope: data.geographicalScope as string | undefined,
        },
        hierarchy,
        {
          requireExplicitScope: true,
          requireStrictCascade: Boolean(data.strictGeo),
        },
      );
      const confLevel = (CONFIDENTIALITY_LEVELS as readonly string[]).includes(
        String(data.confidentiality || ''),
      )
        ? String(data.confidentiality)
        : 'internal';
      const isConf = confLevel === 'confidential' || confLevel === 'restricted';

      if (body.sourceDocumentId) {
        const updated = await this.updateFlexibleDocument(
          principal,
          body.sourceDocumentId,
          {
            title,
            targetSection: 'official_documents',
            targetCategory: catDef.id,
            issuingDepartment: data.issuingDepartment
              ? String(data.issuingDepartment)
              : null,
            issuingAuthority: data.issuingAuthority
              ? String(data.issuingAuthority)
              : null,
            assemblyConstituency: resolvedGeo.assemblyConstituency,
            mandalOrMunicipality: resolvedGeo.mandalOrMunicipality,
            villageOrGp: resolvedGeo.villageOrGp,
            geographicalScope: resolvedGeo.geographicalScope,
            documentSummary: data.documentSummary
              ? String(data.documentSummary)
              : null,
            confidentiality: confLevel,
            changeSummary: 'Registered document metadata via Manual Entry',
          },
        );
        return { record: updated.document };
      }

      const docId = randomUUID();
      const checksum = sha256Buffer(Buffer.from(`${docId}:${title}`));
      const locStatus: LocationAssignmentStatus =
        resolvedGeo.assemblyConstituency ||
        resolvedGeo.mandalOrMunicipality ||
        resolvedGeo.villageOrGp
          ? 'assigned'
          : String(data.geographicalScope || '')
                .toLowerCase()
                .includes('parliamentary')
            ? 'parliamentary_wide'
            : 'unassigned';
      const verStatus: VerificationStatus = body.submitForVerification
        ? 'pending_verification'
        : 'draft';

      const [inserted] = await this.db.query<Record<string, unknown>>(
        `INSERT INTO mediasphere.office_data_source_documents (
          id, workspace_id, section, document_category, target_section, target_category,
          title, reference_number, issuing_authority, issuing_department, document_date,
          sender, official_recipient, subject,
          state, district, parliamentary_constituency, assembly_constituency,
          mandal_or_municipality, village_or_gp, ward_or_secretariat, geographical_scope,
          related_reference, document_summary, source_url,
          extraction_status, processing_status, classification_status, location_assignment_status,
          original_filename, file_type, mime_type, file_size, file_checksum,
          document_version, confidentiality, is_confidential, verification_status,
          is_deleted, fingerprint, uploaded_by, uploaded_by_user_id, metadata
        ) VALUES (
          $1,$2,'official_documents',$3,'official_documents',$3,
          $4,$5,$6,$7,$8::date,$9,$10,$11,
          $12,$13,$14,$15,$16,$17,$18,$19,
          $20,$21,$22,
          'completed','uploaded','categorized',$23,
          'manual-register','register','text/plain',0,$24,
          1,$25,$26,$27,false,$28,$29,$30,'{}'::jsonb
        ) RETURNING *`,
        [
          docId,
          principal.workspaceId,
          catDef.id,
          title.slice(0, 240),
          data.referenceNumber ? String(data.referenceNumber) : null,
          data.issuingAuthority ? String(data.issuingAuthority) : null,
          data.issuingDepartment ? String(data.issuingDepartment) : null,
          data.documentDate ? String(data.documentDate) : null,
          data.sender ? String(data.sender) : null,
          data.officialRecipient ? String(data.officialRecipient) : null,
          data.subject ? String(data.subject) : null,
          resolvedGeo.state,
          resolvedGeo.district,
          resolvedGeo.parliamentaryConstituency,
          resolvedGeo.assemblyConstituency,
          resolvedGeo.mandalOrMunicipality,
          resolvedGeo.villageOrGp,
          resolvedGeo.wardOrSecretariat,
          locStatus === 'unassigned' ? null : resolvedGeo.geographicalScope,
          data.relatedReference ? String(data.relatedReference) : null,
          data.documentSummary ? String(data.documentSummary) : null,
          data.sourceUrl ? String(data.sourceUrl) : null,
          locStatus,
          checksum,
          confLevel,
          isConf,
          verStatus,
          checksum.slice(0, 32),
          principal.email,
          principal.id,
        ],
      );
      if (data.relatedReference) {
        await this.createDocumentLink(principal, docId, {
          section: 'official_documents',
          category: catDef.id,
          recordId: String(data.relatedReference),
          notes: 'Linked during Official Documents manual registration',
        });
      }
      await this.recordAudit(
        principal,
        'document.manual_register',
        'office_data_source_documents',
        docId,
        { title, category: catDef.id },
      );
      return {
        record: toCamelRecord(inserted, 'office_data_source_documents'),
      };
    }
    const category = getCategoryOrThrow(body.section, body.category);
    const isDraft = !body.submitForVerification;
    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const resolvedGeo = resolveAndValidateWorkspaceGeography(
      {
        state: body.data?.state as string | undefined,
        district: body.data?.district as string | undefined,
        parliamentaryConstituency: body.data?.parliamentaryConstituency as
          string | undefined,
        assemblyConstituency: body.data?.assemblyConstituency as
          string | undefined,
        mandalOrMunicipality: body.data?.mandalOrMunicipality as
          string | undefined,
        villageOrGp: body.data?.villageOrGp as string | undefined,
        wardOrSecretariat: (body.data?.wardOrSecretariat ?? body.data?.ward) as
          string | undefined,
        geographicalScope: body.data?.geographicalScope as string | undefined,
      },
      hierarchy,
      {
        requireExplicitScope: true,
        requireStrictCascade: Boolean(body.data?.strictGeo),
      },
    );
    const validated = normalizeAndValidateRecord({
      sectionId: body.section,
      categoryId: category.id,
      input: {
        ...(body.data || {}),
        state: resolvedGeo.state,
        district: resolvedGeo.district,
        parliamentaryConstituency: resolvedGeo.parliamentaryConstituency,
        assemblyConstituency: resolvedGeo.assemblyConstituency,
        mandalOrMunicipality: resolvedGeo.mandalOrMunicipality,
        villageOrGp: resolvedGeo.villageOrGp,
        ...(resolvedGeo.wardOrSecretariat
          ? { wardOrSecretariat: resolvedGeo.wardOrSecretariat }
          : {}),
      },
      isDraft,
    });
    if (validated.errors.length > 0) {
      throw new BadRequestException(validated.errors.join('; '));
    }

    // Check geographical permission before creating inside restricted scope
    this.assertPrincipalCanAccessRecord(principal, {
      id: 'new',
      workspace_id: principal.workspaceId,
      is_confidential: validated.normalized.isConfidential,
      assembly_constituency: validated.normalized.assemblyConstituency,
      mandal_or_municipality: validated.normalized.mandalOrMunicipality,
      village_or_gp: validated.normalized.villageOrGp,
    });

    const initialStatus: VerificationStatus = isDraft
      ? 'draft'
      : 'pending_verification';

    // Check for conflict with existing active record having same fingerprint
    let conflictInfo: ReturnType<typeof detectConflicts> = [];
    let existingConflictTarget: Record<string, unknown> | null = null;
    if (!isDraft) {
      const existingRows = await this.db.query(
        `SELECT * FROM mediasphere.${category.entityTable}
         WHERE workspace_id = $1 AND fingerprint = $2 AND is_archived = false
         LIMIT 1`,
        [principal.workspaceId, validated.fingerprint],
      );
      if (existingRows.length) {
        const existingCamel = toCamelRecord(
          existingRows[0],
          category.entityTable,
        );
        conflictInfo = detectConflicts(
          category,
          existingCamel,
          validated.normalized,
          body.section,
        );
        if (conflictInfo.length > 0) {
          existingConflictTarget = existingCamel;
        }
      }
    }

    const recordId = randomUUID();
    const effectiveVerificationStatus: VerificationStatus =
      conflictInfo.length > 0 ? 'conflict_detected' : initialStatus;

    await this.insertDomainRow({
      table: category.entityTable,
      recordId,
      workspaceId: principal.workspaceId,
      category: category.id,
      normalized: validated.normalized,
      verificationStatus: effectiveVerificationStatus,
      fingerprint: validated.fingerprint,
      principal,
    });

    await this.db
      .query(
        `UPDATE mediasphere.${category.entityTable} SET geo_identifiers = $2::jsonb WHERE id = $1`,
        [recordId, JSON.stringify(resolvedGeo.geoIdentifiers)],
      )
      .catch(() => {});

    await this.recordSourceTrace({
      workspaceId: principal.workspaceId,
      entityTable: category.entityTable,
      recordId,
      sourceType: body.sourceDocumentId ? 'document_link' : 'manual',
      sourceAuthority: String(validated.normalized.sourceAuthority || ''),
      sourceDocumentId: body.sourceDocumentId || null,
      uploadBatchId: null,
      originalFilename: null,
      worksheetName: null,
      excelRowNumber: null,
      pdfPageNumber: body.pdfPageNumber || null,
      originalExtractedValue: body.data || {},
      extractionConfidence: null,
      recordedBy: principal.email,
    });

    await this.recordVersionSnapshot({
      workspaceId: principal.workspaceId,
      entityTable: category.entityTable,
      recordId,
      versionNumber: 1,
      snapshot: validated.normalized,
      changeSummary: isDraft
        ? 'Created draft record manually'
        : 'Submitted manual record for verification',
      principal,
    });

    await this.recordVerificationLog({
      workspaceId: principal.workspaceId,
      entityTable: category.entityTable,
      recordId,
      fromStatus: null,
      toStatus: effectiveVerificationStatus,
      action: isDraft ? 'create_draft' : 'submit',
      notes:
        conflictInfo.length > 0
          ? 'Conflicting values detected against an existing record'
          : undefined,
      principal,
    });

    if (conflictInfo.length > 0 && existingConflictTarget) {
      await this.createConflictRecord({
        workspaceId: principal.workspaceId,
        entityTable: category.entityTable,
        recordId: String(existingConflictTarget.id),
        conflictingFields: conflictInfo,
        existingValues: existingConflictTarget,
        incomingValues: { ...validated.normalized, newRecordId: recordId },
        existingSourceRef: {
          recordId: existingConflictTarget.id,
          sourceAuthority: existingConflictTarget.sourceAuthority,
          sourceReference: existingConflictTarget.sourceReference,
        },
        incomingSourceRef: {
          recordId,
          sourceType: 'manual',
          sourceDocumentId: body.sourceDocumentId || null,
          recordedBy: principal.email,
        },
      });
    }

    await this.recordAudit(
      principal,
      'record.create',
      category.entityTable,
      recordId,
      {
        section: body.section,
        category: category.id,
        verificationStatus: effectiveVerificationStatus,
      },
    );

    if (body.section === 'constituency_location') {
      this.invalidateWorkspaceGeoCache(principal.workspaceId);
    }

    return this.getRecordDetails(
      principal,
      body.section,
      recordId,
      category.id,
    );
  }

  async getRecordDetails(
    principal: AuthenticatedPrincipal,
    section: OfficeSectionId,
    recordId: string,
    categoryHint?: string,
  ) {
    await this.ensureReady();
    const tables = this.tablesForSection(section, categoryHint);
    let foundRow: Record<string, unknown> | null = null;
    let foundTable: EntityTable | null = null;

    for (const table of tables) {
      const rows = await this.db.query(
        `SELECT * FROM mediasphere.${table} WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
        [principal.workspaceId, recordId],
      );
      if (rows.length) {
        foundRow = rows[0];
        foundTable = table;
        break;
      }
    }

    if (!foundRow || !foundTable) {
      throw new NotFoundException('Record not found.');
    }
    this.assertPrincipalCanAccessRecord(principal, foundRow);

    const record = toCamelRecord(foundRow, foundTable);
    const [sources, versions, verificationLogs, conflicts] = await Promise.all([
      this.db.query(
        `SELECT s.*, d.title AS document_title, d.original_filename AS document_filename, d.confidentiality AS document_confidentiality
         FROM mediasphere.office_data_record_sources s
         LEFT JOIN mediasphere.office_data_source_documents d ON d.id = s.source_document_id
         WHERE s.workspace_id = $1 AND s.entity_table = $2 AND s.record_id = $3
         ORDER BY s.created_at DESC`,
        [principal.workspaceId, foundTable, recordId],
      ),
      this.db.query(
        `SELECT * FROM mediasphere.office_data_record_versions
         WHERE workspace_id = $1 AND entity_table = $2 AND record_id = $3
         ORDER BY version_number DESC`,
        [principal.workspaceId, foundTable, recordId],
      ),
      this.db.query(
        `SELECT * FROM mediasphere.office_data_verification_logs
         WHERE workspace_id = $1 AND entity_table = $2 AND record_id = $3
         ORDER BY created_at DESC`,
        [principal.workspaceId, foundTable, recordId],
      ),
      this.db.query(
        `SELECT * FROM mediasphere.office_data_conflicts
         WHERE workspace_id = $1 AND entity_table = $2 AND record_id = $3
         ORDER BY created_at DESC`,
        [principal.workspaceId, foundTable, recordId],
      ),
    ]);

    const canConf = hasPermission(principal, 'office_data.confidential');
    const safeSources = sources.filter(
      (s) =>
        canConf ||
        (s.document_confidentiality !== 'confidential' &&
          s.document_confidentiality !== 'restricted'),
    );

    return {
      record,
      sources: safeSources,
      versions,
      verificationLogs,
      conflicts,
    };
  }

  async updateRecord(
    principal: AuthenticatedPrincipal,
    section: OfficeSectionId,
    recordId: string,
    body: {
      category?: string;
      data: Record<string, unknown>;
      changeSummary?: string;
      submitForVerification?: boolean;
    },
  ) {
    await this.ensureReady();
    const existing = await this.getRecordDetails(
      principal,
      section,
      recordId,
      body.category,
    );
    const current = existing.record;
    const entityTable = assertSafeTable(String(current.entityTable));
    const categoryId = String(body.category || current.category);
    const category = getCategoryOrThrow(section, categoryId);

    if (section === 'official_documents') {
      const merged = { ...current, ...body.data };
      const nextVersion = Number(current.version || 1) + 1;
      const isConf =
        merged.confidentiality === 'confidential' ||
        merged.confidentiality === 'restricted' ||
        merged.isConfidential === true;
      await this.db.query(
        `UPDATE mediasphere.office_data_source_documents
         SET title = $3, reference_number = $4, issuing_authority = $5, issuing_department = $6,
             document_date = $7::date, sender = $8, official_recipient = $9, subject = $10,
             state = $11, district = $12, parliamentary_constituency = $13, assembly_constituency = $14,
             mandal_or_municipality = $15, village_or_gp = $16, ward_or_secretariat = $17,
             geographical_scope = $18, related_reference = $19, document_summary = $20,
             source_url = $21, confidentiality = $22, is_confidential = $23,
             document_version = $24, verification_status = $25, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [
          principal.workspaceId,
          recordId,
          merged.title || current.title,
          merged.referenceNumber || null,
          merged.issuingAuthority || null,
          merged.issuingDepartment || null,
          merged.documentDate || null,
          merged.sender || null,
          merged.officialRecipient || null,
          merged.subject || null,
          merged.state || null,
          merged.district || null,
          merged.parliamentaryConstituency || null,
          merged.assemblyConstituency || null,
          merged.mandalOrMunicipality || null,
          merged.villageOrGp || null,
          merged.wardOrSecretariat || null,
          merged.geographicalScope || null,
          merged.relatedReference || null,
          merged.documentSummary || null,
          merged.sourceUrl || null,
          merged.confidentiality || 'internal',
          isConf,
          nextVersion,
          body.submitForVerification
            ? 'pending_verification'
            : current.verificationStatus === 'verified'
              ? 'pending_verification'
              : current.verificationStatus,
        ],
      );
      await this.recordVersionSnapshot({
        workspaceId: principal.workspaceId,
        entityTable,
        recordId,
        versionNumber: nextVersion,
        snapshot: merged,
        changeSummary: body.changeSummary || 'Updated document metadata',
        principal,
      });
      await this.recordAudit(
        principal,
        'document.update',
        entityTable,
        recordId,
        {
          version: nextVersion,
        },
      );
      return this.getRecordDetails(principal, section, recordId, categoryId);
    }

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const rawMergedInput = { ...current, ...(body.data || {}) };
    const resolvedGeo = resolveAndValidateWorkspaceGeography(
      {
        state: rawMergedInput.state as string | undefined,
        district: rawMergedInput.district as string | undefined,
        parliamentaryConstituency: rawMergedInput.parliamentaryConstituency as
          string | undefined,
        assemblyConstituency: rawMergedInput.assemblyConstituency as
          string | undefined,
        mandalOrMunicipality: rawMergedInput.mandalOrMunicipality as
          string | undefined,
        villageOrGp: rawMergedInput.villageOrGp as string | undefined,
        wardOrSecretariat: (rawMergedInput.wardOrSecretariat ??
          rawMergedInput.ward) as string | undefined,
        geographicalScope: rawMergedInput.geographicalScope as
          string | undefined,
      },
      hierarchy,
    );
    const validated = normalizeAndValidateRecord({
      sectionId: section,
      categoryId,
      input: {
        ...rawMergedInput,
        state: resolvedGeo.state,
        district: resolvedGeo.district,
        parliamentaryConstituency: resolvedGeo.parliamentaryConstituency,
        assemblyConstituency: resolvedGeo.assemblyConstituency,
        mandalOrMunicipality: resolvedGeo.mandalOrMunicipality,
        villageOrGp: resolvedGeo.villageOrGp,
        ...(resolvedGeo.wardOrSecretariat
          ? { wardOrSecretariat: resolvedGeo.wardOrSecretariat }
          : {}),
      },
      isDraft:
        current.verificationStatus === 'draft' && !body.submitForVerification,
      preserveExistingInrNumbers: true,
    });
    if (validated.errors.length > 0) {
      throw new BadRequestException(validated.errors.join('; '));
    }

    const nextVersion = Number(current.version || 1) + 1;
    // Editing a verified record moves it back to pending_verification until re-verified
    const nextStatus: VerificationStatus = body.submitForVerification
      ? 'pending_verification'
      : current.verificationStatus === 'verified'
        ? 'pending_verification'
        : (current.verificationStatus as VerificationStatus);

    await this.updateDomainRow({
      table: entityTable,
      recordId,
      workspaceId: principal.workspaceId,
      normalized: validated.normalized,
      verificationStatus: nextStatus,
      fingerprint: validated.fingerprint,
      version: nextVersion,
    });

    await this.recordVersionSnapshot({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId,
      versionNumber: nextVersion,
      snapshot: validated.normalized,
      changeSummary: body.changeSummary || 'Edited record fields',
      principal,
    });

    await this.recordVerificationLog({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId,
      fromStatus: String(current.verificationStatus),
      toStatus: nextStatus,
      action: 'edit',
      notes: body.changeSummary,
      principal,
    });

    await this.recordAudit(principal, 'record.update', entityTable, recordId, {
      version: nextVersion,
      fromStatus: current.verificationStatus,
      toStatus: nextStatus,
    });

    return this.getRecordDetails(principal, section, recordId, category.id);
  }

  async verifyOrRejectRecord(
    principal: AuthenticatedPrincipal,
    section: OfficeSectionId,
    recordId: string,
    body: {
      action: 'verify' | 'reject' | 'submit';
      category?: string;
      notes?: string;
    },
  ) {
    await this.ensureReady();
    if (body.action === 'verify' || body.action === 'reject') {
      if (!hasPermission(principal, 'office_data.verify')) {
        throw new ForbiddenException(
          'Missing permission (office_data.verify) to verify or reject records.',
        );
      }
    }

    const details = await this.getRecordDetails(
      principal,
      section,
      recordId,
      body.category,
    );
    const current = details.record;
    const entityTable = assertSafeTable(String(current.entityTable));
    const targetStatus: VerificationStatus =
      body.action === 'verify'
        ? 'verified'
        : body.action === 'reject'
          ? 'rejected'
          : 'pending_verification';

    if (
      body.action === 'verify' &&
      current.verificationStatus === 'conflict_detected'
    ) {
      throw new BadRequestException(
        'Resolve open conflicts before verifying this record.',
      );
    }

    if (body.action === 'verify') {
      await this.db.query(
        `UPDATE mediasphere.${entityTable}
         SET verification_status = $3, verified_by = $4, verified_at = now(), updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [principal.workspaceId, recordId, targetStatus, principal.email],
      );
    } else {
      await this.db.query(
        `UPDATE mediasphere.${entityTable}
         SET verification_status = $3, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [principal.workspaceId, recordId, targetStatus],
      );
    }

    await this.recordVerificationLog({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId,
      fromStatus: String(current.verificationStatus),
      toStatus: targetStatus,
      action: body.action,
      notes: body.notes,
      principal,
    });

    await this.recordAudit(
      principal,
      `record.${body.action}`,
      entityTable,
      recordId,
      {
        notes: body.notes,
      },
    );

    return this.getRecordDetails(principal, section, recordId, body.category);
  }

  async bulkVerifyRecords(
    principal: AuthenticatedPrincipal,
    body: {
      section: OfficeSectionId;
      ids: string[];
      notes?: string;
    },
  ) {
    await this.ensureReady();
    if (!hasPermission(principal, 'office_data.verify')) {
      throw new ForbiddenException(
        'Missing permission (office_data.verify) for bulk verification.',
      );
    }
    const verifiedIds: string[] = [];
    const skipped: Array<{ id: string; reason: string }> = [];

    for (const id of body.ids.slice(0, 200)) {
      try {
        await this.verifyOrRejectRecord(principal, body.section, id, {
          action: 'verify',
          notes: body.notes || 'Bulk verified',
        });
        verifiedIds.push(id);
      } catch (err) {
        skipped.push({
          id,
          reason: err instanceof Error ? err.message : 'Cannot verify',
        });
      }
    }

    return { verifiedCount: verifiedIds.length, verifiedIds, skipped };
  }

  async archiveRecord(
    principal: AuthenticatedPrincipal,
    section: OfficeSectionId,
    recordId: string,
    body: { archive?: boolean; category?: string; reason?: string },
  ) {
    await this.ensureReady();
    const details = await this.getRecordDetails(
      principal,
      section,
      recordId,
      body.category,
    );
    const current = details.record;
    const entityTable = assertSafeTable(String(current.entityTable));
    const doArchive = body.archive !== false;
    const nextStatus: VerificationStatus = doArchive
      ? 'archived'
      : 'pending_verification';

    await this.db.query(
      `UPDATE mediasphere.${entityTable}
       SET is_archived = $3,
           archived_at = CASE WHEN $3 THEN now() ELSE NULL END,
           verification_status = $4,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [principal.workspaceId, recordId, doArchive, nextStatus],
    );

    await this.recordVerificationLog({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId,
      fromStatus: String(current.verificationStatus),
      toStatus: nextStatus,
      action: doArchive ? 'archive' : 'restore',
      notes: body.reason,
      principal,
    });

    await this.recordAudit(
      principal,
      doArchive ? 'record.archive' : 'record.restore',
      entityTable,
      recordId,
      { reason: body.reason },
    );

    return this.getRecordDetails(principal, section, recordId, body.category);
  }

  async listConflicts(principal: AuthenticatedPrincipal, status = 'open') {
    await this.ensureReady();
    const rows = await this.db.query(
      `SELECT * FROM mediasphere.office_data_conflicts
       WHERE workspace_id = $1 AND ($2 = 'all' OR status = $2)
       ORDER BY created_at DESC LIMIT 200`,
      [principal.workspaceId, status],
    );
    return rows;
  }

  async resolveConflict(
    principal: AuthenticatedPrincipal,
    conflictId: string,
    body: {
      choice: 'keep_existing' | 'accept_incoming' | 'manual';
      mergedValues?: Record<string, unknown>;
      reason: string;
    },
  ) {
    await this.ensureReady();
    if (!hasPermission(principal, 'office_data.verify')) {
      throw new ForbiddenException(
        'Missing permission (office_data.verify) to resolve conflicts.',
      );
    }
    if (!body.reason?.trim()) {
      throw new BadRequestException('Conflict resolution reason is required.');
    }

    const rows = await this.db.query(
      `SELECT * FROM mediasphere.office_data_conflicts WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [principal.workspaceId, conflictId],
    );
    if (!rows.length) {
      throw new NotFoundException('Conflict record not found.');
    }
    const conflict = rows[0];
    const entityTable = assertSafeTable(String(conflict.entity_table));
    const recordId = String(conflict.record_id);

    const existingRows = await this.db.query(
      `SELECT * FROM mediasphere.${entityTable} WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [principal.workspaceId, recordId],
    );
    if (!existingRows.length) {
      throw new NotFoundException('Target record for conflict not found.');
    }
    this.assertPrincipalCanAccessRecord(principal, existingRows[0]);
    const existingCamel = toCamelRecord(existingRows[0], entityTable);
    const section = String(existingCamel.section) as OfficeSectionId;
    const categoryId = String(existingCamel.category);

    const incoming = (conflict.incoming_values || {}) as Record<
      string,
      unknown
    >;
    const updatedPayload =
      body.choice === 'keep_existing'
        ? existingCamel
        : body.choice === 'accept_incoming'
          ? { ...existingCamel, ...incoming }
          : { ...existingCamel, ...(body.mergedValues || {}) };

    const validated = normalizeAndValidateRecord({
      sectionId: section,
      categoryId,
      input: updatedPayload,
      isDraft: false,
      preserveExistingInrNumbers: true,
    });
    if (validated.errors.length > 0) {
      throw new BadRequestException(validated.errors.join('; '));
    }

    const nextVersion = Number(existingCamel.version || 1) + 1;

    await this.updateDomainRow({
      table: entityTable,
      recordId,
      workspaceId: principal.workspaceId,
      normalized: validated.normalized,
      verificationStatus: 'verified',
      fingerprint: validated.fingerprint,
      version: nextVersion,
      verifiedBy: principal.email,
    });

    await this.db.query(
      `UPDATE mediasphere.office_data_conflicts
       SET status = 'resolved', resolution_choice = $3, resolution_reason = $4,
           resolved_by = $5, resolved_by_user_id = $6, resolved_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [
        principal.workspaceId,
        conflictId,
        body.choice,
        body.reason.trim(),
        principal.email,
        principal.id,
      ],
    );

    await this.recordVersionSnapshot({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId,
      versionNumber: nextVersion,
      snapshot: validated.normalized,
      changeSummary: `Conflict resolved (${body.choice}): ${body.reason.trim()}`,
      principal,
    });

    await this.recordVerificationLog({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId,
      fromStatus: String(existingCamel.verificationStatus),
      toStatus: 'verified',
      action: 'conflict_resolved',
      notes: `${body.choice}: ${body.reason.trim()}`,
      principal,
    });

    await this.recordAudit(
      principal,
      'conflict.resolve',
      entityTable,
      recordId,
      {
        conflictId,
        choice: body.choice,
        reason: body.reason.trim(),
      },
    );

    return this.getRecordDetails(principal, section, recordId, categoryId);
  }

  // -------------------- SPREADSHEET UPLOAD & PREVIEW --------------------

  async stageSpreadsheetUpload(
    principal: AuthenticatedPrincipal,
    file: UploadedFilePayload | undefined,
    params: {
      section: OfficeSectionId;
      category: string;
      worksheetName?: string;
      headerRowIndex?: number;
      defaultLocation?: Record<string, unknown>;
    },
  ) {
    await this.ensureReady();
    if (!file || !file.buffer?.length) {
      throw new BadRequestException(
        'Select an Excel (.xlsx/.xls) or CSV file.',
      );
    }
    const category = getCategoryOrThrow(params.section, params.category);
    const validatedFile = validateSpreadsheetUpload(
      file.originalname || '',
      file.buffer,
      file.size || file.buffer.length,
    );
    const checksum = sha256Buffer(file.buffer);
    const safeName = safeFileName(file.originalname);

    const existingChecksumBatch = await this.db.query<{
      id: string;
      filename: string;
      created_at: string;
    }>(
      `SELECT id, filename, created_at FROM mediasphere.office_data_upload_batches
       WHERE workspace_id = $1 AND file_checksum = $2 AND processing_status IN ('completed', 'partial')
       ORDER BY created_at DESC LIMIT 1`,
      [principal.workspaceId, checksum],
    );

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const resolvedDefaultGeo = resolveAndValidateWorkspaceGeography(
      {
        state: params.defaultLocation?.state as string | undefined,
        district: params.defaultLocation?.district as string | undefined,
        parliamentaryConstituency: params.defaultLocation
          ?.parliamentaryConstituency as string | undefined,
        assemblyConstituency: params.defaultLocation?.assemblyConstituency as
          string | undefined,
        mandalOrMunicipality: params.defaultLocation?.mandalOrMunicipality as
          string | undefined,
        villageOrGp: params.defaultLocation?.villageOrGp as string | undefined,
        wardOrSecretariat: params.defaultLocation?.wardOrSecretariat as
          string | undefined,
      },
      hierarchy,
    );
    const effectiveDefaultLocation: Record<string, unknown> = {
      ...(params.defaultLocation || {}),
      state: resolvedDefaultGeo.state,
      district: resolvedDefaultGeo.district,
      parliamentaryConstituency: resolvedDefaultGeo.parliamentaryConstituency,
      ...(resolvedDefaultGeo.assemblyConstituency
        ? { assemblyConstituency: resolvedDefaultGeo.assemblyConstituency }
        : { assemblyConstituency: null }),
      ...(resolvedDefaultGeo.mandalOrMunicipality
        ? { mandalOrMunicipality: resolvedDefaultGeo.mandalOrMunicipality }
        : { mandalOrMunicipality: null }),
      ...(resolvedDefaultGeo.villageOrGp
        ? { villageOrGp: resolvedDefaultGeo.villageOrGp }
        : { villageOrGp: null }),
    };

    const parsed = await parseSpreadsheetBuffer(
      validatedFile.ext,
      file.buffer,
      params.headerRowIndex,
    );

    // Store original uploaded workbook securely in Neon document storage
    const sourceDocId = await this.storeBinarySourceDocument(principal, {
      section: 'official_documents',
      documentCategory: 'supporting_document',
      title: `Spreadsheet Upload: ${safeName}`,
      filename: safeName,
      fileType: validatedFile.ext,
      mimeType: validatedFile.mimeType,
      fileSize: file.buffer.length,
      checksum,
      buffer: file.buffer,
      extractedText: parsed.worksheets
        .map((w) => `[Sheet: ${w.name}] Headers: ${w.headers.join(', ')}`)
        .join('\n'),
      extractionStatus: 'completed',
      extractionConfidence: 100,
      defaultLocation: effectiveDefaultLocation,
    });

    const selectedSheet =
      parsed.worksheets.find((w) => w.name === params.worksheetName) ||
      parsed.worksheets[0];
    const suggestedMapping = suggestColumnMapping(
      selectedSheet.headers,
      params.section,
    );

    const staged = await this.evaluateSpreadsheetRows({
      workspaceId: principal.workspaceId,
      section: params.section,
      category,
      worksheetName: selectedSheet.name,
      headers: selectedSheet.headers,
      rows: selectedSheet.rows,
      columnMapping: suggestedMapping,
      defaultLocation: effectiveDefaultLocation,
    });

    const batchId = randomUUID();
    await this.db.query(
      `INSERT INTO mediasphere.office_data_upload_batches (
        id, workspace_id, section, category, filename, file_type, file_size, file_checksum,
        source_document_id, processing_status, total_records, column_mapping, default_location,
        staged_rows, uploaded_by, uploaded_by_user_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'staged',$10,$11::jsonb,$12::jsonb,$13::jsonb,$14,$15)`,
      [
        batchId,
        principal.workspaceId,
        params.section,
        category.id,
        safeName,
        validatedFile.ext,
        file.buffer.length,
        checksum,
        sourceDocId,
        staged.rows.length,
        JSON.stringify(suggestedMapping),
        JSON.stringify(effectiveDefaultLocation),
        JSON.stringify(staged.rows),
        principal.email,
        principal.id,
      ],
    );

    await this.recordAudit(
      principal,
      'batch.stage',
      'office_data_upload_batches',
      batchId,
      {
        filename: safeName,
        section: params.section,
        category: category.id,
        totalRows: staged.rows.length,
      },
    );

    return {
      batchId,
      sourceDocumentId: sourceDocId,
      filename: safeName,
      fileType: validatedFile.ext,
      fileChecksum: checksum,
      duplicateFileWarning: existingChecksumBatch[0] || null,
      worksheets: parsed.worksheets.map((w) => ({
        name: w.name,
        rowCount: w.rowCount,
        headerRowIndex: w.headerRowIndex,
        headers: w.headers,
      })),
      selectedWorksheet: selectedSheet.name,
      columnMapping: suggestedMapping,
      summary: staged.summary,
      rows: staged.rows,
    };
  }

  async recalculateBatchPreview(
    principal: AuthenticatedPrincipal,
    batchId: string,
    body: {
      worksheetName?: string;
      headerRowIndex?: number;
      columnMapping?: Record<string, string>;
      defaultLocation?: Record<string, unknown>;
      rowOverrides?: Record<number, Record<string, unknown>>;
      excludedRowIndices?: number[];
    },
  ) {
    await this.ensureReady();
    const batch = await this.getBatchOrThrow(principal, batchId);
    const section = batch.section as OfficeSectionId;
    const category = getCategoryOrThrow(section, String(batch.category));

    const blobRows = await this.db.query<{ data: Buffer }>(
      `SELECT b.data FROM mediasphere.office_data_document_blobs b
       JOIN mediasphere.office_data_source_documents d ON d.id = b.document_id
       WHERE d.workspace_id = $1 AND d.id = $2 LIMIT 1`,
      [principal.workspaceId, batch.source_document_id],
    );
    if (!blobRows.length) {
      throw new NotFoundException('Original spreadsheet blob not found.');
    }

    const parsed: ParsedSpreadsheet = await parseSpreadsheetBuffer(
      batch.file_type as 'xlsx' | 'xls' | 'csv',
      blobRows[0].data,
      body.headerRowIndex,
    );

    const sheet =
      parsed.worksheets.find((w) => w.name === body.worksheetName) ||
      parsed.worksheets[0];
    const mapping =
      body.columnMapping && Object.keys(body.columnMapping).length > 0
        ? body.columnMapping
        : suggestColumnMapping(sheet.headers, section);
    const defaultLoc =
      body.defaultLocation ??
      ((batch.default_location || {}) as Record<string, unknown>);

    const evaluated = await this.evaluateSpreadsheetRows({
      workspaceId: principal.workspaceId,
      section,
      category,
      worksheetName: sheet.name,
      headers: sheet.headers,
      rows: sheet.rows,
      columnMapping: mapping,
      defaultLocation: defaultLoc,
      rowOverrides: body.rowOverrides,
      excludedRowIndices: body.excludedRowIndices,
    });

    await this.db.query(
      `UPDATE mediasphere.office_data_upload_batches
       SET total_records = $3, column_mapping = $4::jsonb, default_location = $5::jsonb,
           staged_rows = $6::jsonb, updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [
        principal.workspaceId,
        batchId,
        evaluated.rows.length,
        JSON.stringify(mapping),
        JSON.stringify(defaultLoc),
        JSON.stringify(evaluated.rows),
      ],
    );

    return {
      batchId,
      selectedWorksheet: sheet.name,
      headers: sheet.headers,
      columnMapping: mapping,
      summary: evaluated.summary,
      rows: evaluated.rows,
    };
  }

  private async evaluateSpreadsheetRows(params: {
    workspaceId: string;
    section: OfficeSectionId;
    category: OfficeCategoryDefinition;
    worksheetName: string;
    headers: string[];
    rows: Array<{ rowNumber: number; cells: string[] }>;
    columnMapping: Record<string, string>;
    defaultLocation: Record<string, unknown>;
    rowOverrides?: Record<number, Record<string, unknown>>;
    excludedRowIndices?: number[];
  }): Promise<{
    rows: StagedRowResult[];
    summary: {
      total: number;
      valid: number;
      invalid: number;
      duplicate: number;
      conflict: number;
      unmappedLocations: number;
    };
  }> {
    const existingRows = await this.db.query(
      `SELECT * FROM mediasphere.${params.category.entityTable}
       WHERE workspace_id = $1 AND is_archived = false`,
      [params.workspaceId],
    );
    const existingByFingerprint = new Map<string, Record<string, unknown>>();
    for (const r of existingRows) {
      const camel = toCamelRecord(r, params.category.entityTable);
      if (camel.fingerprint) {
        existingByFingerprint.set(String(camel.fingerprint), camel);
      }
    }

    const seenInFile = new Set<string>();
    const excludedSet = new Set(params.excludedRowIndices || []);
    const stagedRows: StagedRowResult[] = [];
    const summary = {
      total: 0,
      valid: 0,
      invalid: 0,
      duplicate: 0,
      conflict: 0,
      unmappedLocations: 0,
    };

    params.rows.forEach((row, idx) => {
      const rawRow: Record<string, string> = {};
      const mappedInput: Record<string, unknown> = {};
      params.headers.forEach((header, colIdx) => {
        const val = row.cells[colIdx] ?? '';
        rawRow[header] = val;
        const targetField = params.columnMapping[header];
        if (targetField) {
          mappedInput[targetField] = val;
        }
      });

      const override = params.rowOverrides?.[idx];
      if (override) {
        Object.assign(mappedInput, override);
      }

      const validated = normalizeAndValidateRecord({
        sectionId: params.section,
        categoryId: params.category.id,
        input: mappedInput,
        defaultLocation: params.defaultLocation,
        isDraft: false,
      });

      const excluded = excludedSet.has(idx);
      let status: StagedRowResult['status'] = 'valid';
      let existingRecordId: string | undefined;
      let conflictingFields: StagedRowResult['conflictingFields'];

      if (validated.errors.length > 0) {
        status = 'invalid';
      } else if (seenInFile.has(validated.fingerprint)) {
        status = 'duplicate';
      } else {
        seenInFile.add(validated.fingerprint);
        const match = existingByFingerprint.get(validated.fingerprint);
        if (match) {
          const conflicts = detectConflicts(
            params.category,
            match,
            validated.normalized,
            params.section,
          );
          if (conflicts.length > 0) {
            status = 'conflict';
            existingRecordId = String(match.id);
            conflictingFields = conflicts;
          } else {
            status = 'duplicate';
            existingRecordId = String(match.id);
          }
        } else if (!validated.locationMatched) {
          status = 'unmapped_location';
        }
      }

      summary.total++;
      if (!excluded) {
        if (status === 'valid' || status === 'unmapped_location')
          summary.valid++;
        if (status === 'invalid') summary.invalid++;
        if (status === 'duplicate') summary.duplicate++;
        if (status === 'conflict') summary.conflict++;
        if (!validated.locationMatched) summary.unmappedLocations++;
      }

      stagedRows.push({
        rowIndex: idx,
        rowNumber: row.rowNumber,
        worksheetName: params.worksheetName,
        rawRow,
        normalized: validated.normalized,
        status,
        errors: validated.errors,
        warnings: validated.warnings,
        locationMatched: validated.locationMatched,
        fingerprint: validated.fingerprint,
        existingRecordId,
        conflictingFields,
        excluded,
      });
    });

    return { rows: stagedRows, summary };
  }

  async commitUploadBatch(
    principal: AuthenticatedPrincipal,
    batchId: string,
    options: {
      saveMode?: 'valid_only' | 'include_conflicts';
      excludedRowIndices?: number[];
    } = {},
  ) {
    await this.ensureReady();
    const batch = await this.getBatchOrThrow(principal, batchId);
    if (batch.processing_status === 'cancelled') {
      throw new BadRequestException('This upload batch was cancelled.');
    }

    const section = batch.section as OfficeSectionId;
    const category = getCategoryOrThrow(section, String(batch.category));
    const stagedRows = (
      Array.isArray(batch.staged_rows) ? batch.staged_rows : []
    ) as StagedRowResult[];

    // Idempotency guard: check rows already committed for this batch
    const alreadyCommitted = await this.db.query<{
      excel_row_number: number;
      record_id: string;
    }>(
      `SELECT excel_row_number, record_id FROM mediasphere.office_data_record_sources
       WHERE workspace_id = $1 AND upload_batch_id = $2`,
      [principal.workspaceId, batchId],
    );
    const committedRowNumbers = new Set(
      alreadyCommitted.map((r) => Number(r.excel_row_number)),
    );

    const excludedSet = new Set(options.excludedRowIndices || []);
    const includeConflicts = options.saveMode === 'include_conflicts';

    let imported = 0;
    let duplicates = 0;
    let conflicts = 0;
    const failedRows: Array<{
      rowNumber: number;
      worksheetName: string;
      errors: string[];
      rawRow: Record<string, string>;
    }> = [];

    // Bounded batch processing
    const BATCH_SIZE = 200;
    for (let start = 0; start < stagedRows.length; start += BATCH_SIZE) {
      const slice = stagedRows.slice(start, start + BATCH_SIZE);
      for (const row of slice) {
        if (row.excluded || excludedSet.has(row.rowIndex)) continue;
        if (committedRowNumbers.has(row.rowNumber)) {
          duplicates++;
          continue;
        }
        if (row.status === 'invalid') {
          failedRows.push({
            rowNumber: row.rowNumber,
            worksheetName: row.worksheetName,
            errors: row.errors,
            rawRow: row.rawRow,
          });
          continue;
        }
        if (row.status === 'duplicate') {
          duplicates++;
          continue;
        }
        if (row.status === 'conflict') {
          conflicts++;
          if (row.existingRecordId) {
            await this.createConflictRecord({
              workspaceId: principal.workspaceId,
              entityTable: category.entityTable,
              recordId: row.existingRecordId,
              conflictingFields: row.conflictingFields || [],
              existingValues: {},
              incomingValues: row.normalized,
              existingSourceRef: { recordId: row.existingRecordId },
              incomingSourceRef: {
                uploadBatchId: batchId,
                sourceDocumentId: batch.source_document_id,
                filename: batch.filename,
                worksheetName: row.worksheetName,
                rowNumber: row.rowNumber,
              },
            });
            await this.db.query(
              `UPDATE mediasphere.${category.entityTable}
               SET verification_status = 'conflict_detected', updated_at = now()
               WHERE workspace_id = $1 AND id = $2`,
              [principal.workspaceId, row.existingRecordId],
            );
          }
          if (!includeConflicts) continue;
        }

        // Enforce principal location scope on row commit
        this.assertPrincipalCanAccessRecord(principal, {
          id: 'import-row',
          workspace_id: principal.workspaceId,
          is_confidential: row.normalized.isConfidential,
          assembly_constituency: row.normalized.assemblyConstituency,
          mandal_or_municipality: row.normalized.mandalOrMunicipality,
          village_or_gp: row.normalized.villageOrGp,
        });

        const recordId = randomUUID();
        const initialStatus: VerificationStatus =
          row.status === 'conflict'
            ? 'conflict_detected'
            : 'pending_verification';

        await this.insertDomainRow({
          table: category.entityTable,
          recordId,
          workspaceId: principal.workspaceId,
          category: category.id,
          normalized: row.normalized,
          verificationStatus: initialStatus,
          fingerprint: row.fingerprint,
          principal,
        });

        await this.recordSourceTrace({
          workspaceId: principal.workspaceId,
          entityTable: category.entityTable,
          recordId,
          sourceType: String(batch.file_type),
          sourceAuthority: String(row.normalized.sourceAuthority || ''),
          sourceDocumentId: (batch.source_document_id as string) || null,
          uploadBatchId: batchId,
          originalFilename: String(batch.filename),
          worksheetName: row.worksheetName,
          excelRowNumber: row.rowNumber,
          pdfPageNumber: null,
          originalExtractedValue: row.rawRow,
          extractionConfidence: null,
          recordedBy: principal.email,
        });

        await this.recordVersionSnapshot({
          workspaceId: principal.workspaceId,
          entityTable: category.entityTable,
          recordId,
          versionNumber: 1,
          snapshot: row.normalized,
          changeSummary: `Imported from ${batch.filename} (${row.worksheetName} row ${row.rowNumber})`,
          principal,
        });

        committedRowNumbers.add(row.rowNumber);
        imported++;
      }
    }

    const totalImported = Number(batch.imported_records || 0) + imported;
    const status =
      failedRows.length > 0 && totalImported > 0
        ? 'partial'
        : failedRows.length > 0 && totalImported === 0
          ? 'failed'
          : 'completed';

    await this.db.query(
      `UPDATE mediasphere.office_data_upload_batches
       SET processing_status = $3,
           imported_records = $4,
           failed_records = $5,
           duplicate_records = $6,
           conflict_records = $7,
           failed_rows = $8::jsonb,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [
        principal.workspaceId,
        batchId,
        status,
        totalImported,
        failedRows.length,
        duplicates,
        conflicts,
        JSON.stringify(failedRows),
      ],
    );

    await this.recordAudit(
      principal,
      'batch.commit',
      'office_data_upload_batches',
      batchId,
      {
        status,
        imported,
        duplicates,
        conflicts,
        failed: failedRows.length,
      },
    );

    return {
      batchId,
      processingStatus: status,
      imported,
      totalImported,
      duplicates,
      conflicts,
      failed: failedRows.length,
      failedRows,
    };
  }

  async cancelUploadBatch(principal: AuthenticatedPrincipal, batchId: string) {
    await this.ensureReady();
    const batch = await this.getBatchOrThrow(principal, batchId);
    if (Number(batch.imported_records || 0) > 0) {
      throw new BadRequestException(
        'Cannot cancel a batch that already committed records.',
      );
    }
    await this.db.query(
      `UPDATE mediasphere.office_data_upload_batches
       SET processing_status = 'cancelled', updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [principal.workspaceId, batchId],
    );
    return { batchId, processingStatus: 'cancelled' };
  }

  async retryUploadBatch(principal: AuthenticatedPrincipal, batchId: string) {
    await this.ensureReady();
    const batch = await this.getBatchOrThrow(principal, batchId);
    await this.db.query(
      `UPDATE mediasphere.office_data_upload_batches
       SET retry_count = retry_count + 1, updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [principal.workspaceId, batchId],
    );
    return this.commitUploadBatch(principal, batchId, {
      saveMode: 'valid_only',
    });
  }

  // -------------------- PDF / DOCX / IMAGE DOCUMENT UPLOAD --------------------

  async uploadSourceDocument(
    principal: AuthenticatedPrincipal,
    file: UploadedFilePayload | undefined,
    body: {
      documentCategory: string;
      title?: string;
      referenceNumber?: string;
      issuingAuthority?: string;
      issuingDepartment?: string;
      documentDate?: string;
      sender?: string;
      officialRecipient?: string;
      subject?: string;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      relatedReference?: string;
      documentSummary?: string;
      sourceUrl?: string;
      confidentiality?: string;
      targetSection?: OfficeSectionId;
      targetCategory?: string;
    },
  ) {
    await this.ensureReady();
    if (!file || !file.buffer?.length) {
      throw new BadRequestException(
        'Select a PDF, DOCX, JPG, or PNG document to upload.',
      );
    }
    const category = getCategoryOrThrow(
      'official_documents',
      body.documentCategory || 'supporting_document',
    );
    const validated = validateDocumentUpload(
      file.originalname || '',
      file.buffer,
      file.size || file.buffer.length,
    );
    const checksum = sha256Buffer(file.buffer);
    const safeName = safeFileName(file.originalname);

    const existingDuplicate = await this.db.query<{
      id: string;
      title: string;
      uploaded_at: string;
    }>(
      `SELECT id, title, uploaded_at FROM mediasphere.office_data_source_documents
       WHERE workspace_id = $1 AND file_checksum = $2 AND is_archived = false
       LIMIT 1`,
      [principal.workspaceId, checksum],
    );

    const extraction = await this.extractor.extractFromDocument({
      buffer: file.buffer,
      fileType: validated.fileType,
      mimeType: validated.mimeType,
      filename: safeName,
      targetSection: body.targetSection,
      targetCategory: body.targetCategory,
    });

    const meta = extraction.documentMetadata || {};
    const confLevel = (CONFIDENTIALITY_LEVELS as readonly string[]).includes(
      String(body.confidentiality || ''),
    )
      ? String(body.confidentiality)
      : 'internal';
    const isConf = confLevel === 'confidential' || confLevel === 'restricted';
    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const resolvedGeo = resolveAndValidateWorkspaceGeography(body, hierarchy, {
      requireExplicitScope: true,
      requireStrictCascade: Boolean(
        (body as { strictGeo?: boolean }).strictGeo,
      ),
    });

    this.assertPrincipalCanAccessRecord(principal, {
      id: 'new-doc',
      workspace_id: principal.workspaceId,
      is_confidential: isConf,
      assembly_constituency: resolvedGeo.assemblyConstituency || '',
      mandal_or_municipality: resolvedGeo.mandalOrMunicipality || '',
      village_or_gp: resolvedGeo.villageOrGp || '',
    });

    const docId = randomUUID();
    const processingStatus =
      extraction.status === 'completed'
        ? 'extraction_completed'
        : extraction.status === 'partial'
          ? 'review_required'
          : 'extraction_failed';
    const targetSec = body.targetSection || 'official_documents';
    const targetCat = body.targetCategory || category.id;
    await this.db.query(
      `INSERT INTO mediasphere.office_data_source_documents (
        id, workspace_id, section, document_category, target_section, target_category,
        title, reference_number, issuing_authority,
        issuing_department, document_date, sender, official_recipient, subject,
        state, district, parliamentary_constituency, assembly_constituency,
        mandal_or_municipality, village_or_gp, ward_or_secretariat, geographical_scope,
        related_reference, document_summary, extracted_text, extraction_status, processing_status,
        extraction_confidence, extraction_error, original_filename, file_type, mime_type,
        file_size, file_checksum, source_url, document_version, confidentiality,
        is_confidential, verification_status, is_deleted, fingerprint, uploaded_by, uploaded_by_user_id, metadata
      ) VALUES (
        $1,$2,'official_documents',$3,$4,$5,$6,$7,$8,$9,$10::date,$11,$12,$13,
        $14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,
        $32,$33,$34,1,$35,$36,'pending_verification',false,$37,$38,$39,$40::jsonb
      )`,
      [
        docId,
        principal.workspaceId,
        category.id,
        targetSec,
        targetCat,
        (body.title || meta.title || safeName).slice(0, 240),
        body.referenceNumber || meta.referenceNumber || null,
        body.issuingAuthority || meta.issuingAuthority || null,
        body.issuingDepartment || meta.issuingDepartment || null,
        body.documentDate || meta.documentDate || null,
        body.sender || meta.sender || null,
        body.officialRecipient || meta.officialRecipient || null,
        body.subject || meta.subject || null,
        resolvedGeo.state,
        resolvedGeo.district,
        resolvedGeo.parliamentaryConstituency,
        resolvedGeo.assemblyConstituency,
        resolvedGeo.mandalOrMunicipality,
        resolvedGeo.villageOrGp,
        resolvedGeo.wardOrSecretariat,
        resolvedGeo.geographicalScope,
        body.relatedReference || null,
        body.documentSummary || meta.documentSummary || null,
        extraction.extractedText || null,
        extraction.status,
        processingStatus,
        extraction.confidence,
        extraction.errorMessage || null,
        safeName,
        validated.fileType,
        validated.mimeType,
        file.buffer.length,
        checksum,
        body.sourceUrl || null,
        confLevel,
        isConf,
        checksum.slice(0, 32),
        principal.email,
        principal.id,
        JSON.stringify({
          scannedDetected: extraction.scannedDetected,
          ocrUsed: extraction.ocrUsed,
          pageCount: extraction.pages.length,
          pages: extraction.pages.slice(0, 25),
          candidates: extraction.candidates,
        }),
      ],
    );

    await this.db.query(
      `INSERT INTO mediasphere.office_data_document_blobs (document_id, data) VALUES ($1, $2)`,
      [docId, file.buffer],
    );

    await this.recordVersionSnapshot({
      workspaceId: principal.workspaceId,
      entityTable: 'office_data_source_documents',
      recordId: docId,
      versionNumber: 1,
      snapshot: {
        title: body.title || meta.title || safeName,
        documentCategory: category.id,
        confidentiality: confLevel,
        fileChecksum: checksum,
      },
      changeSummary: 'Uploaded original document',
      principal,
    });

    await this.recordAudit(
      principal,
      'document.upload',
      'office_data_source_documents',
      docId,
      {
        filename: safeName,
        fileType: validated.fileType,
        extractionStatus: extraction.status,
        candidatesFound: extraction.candidates.length,
      },
    );

    return {
      documentId: docId,
      duplicateChecksumWarning: existingDuplicate[0] || null,
      extraction: {
        status: extraction.status,
        confidence: extraction.confidence,
        scannedDetected: extraction.scannedDetected,
        ocrUsed: extraction.ocrUsed,
        errorMessage: extraction.errorMessage,
        pageCount: extraction.pages.length,
        extractedTextPreview: extraction.extractedText.slice(0, 2000),
        candidates: extraction.candidates,
      },
    };
  }

  async commitDocumentCandidates(
    principal: AuthenticatedPrincipal,
    documentId: string,
    body: {
      candidates: Array<{
        section: OfficeSectionId;
        category: string;
        pageNumber?: number;
        confidence?: number;
        fields: Record<string, unknown>;
      }>;
    },
  ) {
    await this.ensureReady();
    const docDetails = await this.getRecordDetails(
      principal,
      'official_documents',
      documentId,
    );
    const doc = docDetails.record;
    const created: Array<{
      section: string;
      category: string;
      id: string;
      status: string;
    }> = [];
    const errors: Array<{ index: number; error: string }> = [];

    for (let i = 0; i < (body.candidates || []).length; i++) {
      const item = body.candidates[i];
      try {
        const res = await this.createManualRecord(principal, {
          section: item.section,
          category: item.category,
          data: {
            sourceAuthority: doc.issuingAuthority || undefined,
            sourceReference: doc.referenceNumber || doc.title || undefined,
            ...item.fields,
          },
          submitForVerification: true,
          sourceDocumentId: documentId,
          pdfPageNumber: item.pageNumber || 1,
        });
        created.push({
          section: item.section,
          category: item.category,
          id: String(res.record.id),
          status: String(res.record.verificationStatus),
        });
      } catch (err) {
        errors.push({
          index: i,
          error:
            err instanceof Error ? err.message : 'Failed to save candidate',
        });
      }
    }

    return { documentId, created, errors };
  }

  async linkDocumentToRecord(
    principal: AuthenticatedPrincipal,
    documentId: string,
    body: {
      section: OfficeSectionId;
      recordId: string;
      pdfPageNumber?: number;
      sourceAuthority?: string;
    },
  ) {
    await this.ensureReady();
    const docDetails = await this.getRecordDetails(
      principal,
      'official_documents',
      documentId,
    );
    const recDetails = await this.getRecordDetails(
      principal,
      body.section,
      body.recordId,
    );
    const entityTable = assertSafeTable(String(recDetails.record.entityTable));
    await this.recordSourceTrace({
      workspaceId: principal.workspaceId,
      entityTable,
      recordId: body.recordId,
      sourceType: String(docDetails.record.fileType || 'document'),
      sourceAuthority:
        body.sourceAuthority ||
        String(docDetails.record.issuingAuthority || ''),
      sourceDocumentId: documentId,
      uploadBatchId: null,
      originalFilename: String(docDetails.record.originalFilename || ''),
      worksheetName: null,
      excelRowNumber: null,
      pdfPageNumber: body.pdfPageNumber || null,
      originalExtractedValue: null,
      extractionConfidence: null,
      recordedBy: principal.email,
    });
    return { linked: true, documentId, recordId: body.recordId };
  }

  async downloadSourceDocument(
    principal: AuthenticatedPrincipal,
    documentId: string,
  ): Promise<{ filename: string; mimeType: string; data: Buffer }> {
    await this.ensureReady();
    const docRow = await this.findAuthorizedDocumentRow(principal, documentId);

    const blobRows = await this.db.query<{ data: Buffer }>(
      `SELECT data FROM mediasphere.office_data_document_blobs WHERE document_id = $1 LIMIT 1`,
      [documentId],
    );
    if (!blobRows.length) {
      throw new NotFoundException('Document file binary not found.');
    }

    await this.recordAudit(
      principal,
      'document.download',
      'office_data_source_documents',
      documentId,
      { filename: docRow.original_filename },
    );

    return {
      filename: safeFileName(String(docRow.original_filename || 'document')),
      mimeType: String(docRow.mime_type || 'application/octet-stream'),
      data: blobRows[0].data,
    };
  }

  // -------------------- FLEXIBLE DOCUMENT UPLOAD & UNIFIED MANAGEMENT --------------------

  private canRestoreDocuments(principal: AuthenticatedPrincipal): boolean {
    return (
      principal.isSuperAdmin ||
      hasPermission(principal, 'office_data.documents.restore') ||
      hasPermission(principal, 'office_data.archive')
    );
  }

  private assertPrincipalCanAccessDocument(
    principal: AuthenticatedPrincipal,
    row: Record<string, unknown>,
    options: { allowUnlocatedByUploader?: boolean } = {},
  ): void {
    const ws = String(row.workspace_id || '');
    if (!principal.isSuperAdmin && ws !== principal.workspaceId) {
      throw new ForbiddenException('Workspace access denied.');
    }
    if (Boolean(row.is_deleted) && !this.canRestoreDocuments(principal)) {
      throw new NotFoundException('Document not found or has been deleted.');
    }
    const isConf =
      row.is_confidential === true ||
      row.confidentiality === 'confidential' ||
      row.confidentiality === 'restricted';
    if (isConf && !hasPermission(principal, 'office_data.confidential')) {
      throw new ForbiddenException(
        'Missing permission (office_data.confidential) for confidential document.',
      );
    }
    const scope = principal.locationScope;
    if (scope.mode === 'workspace') return;
    if (scope.mode === 'records') {
      if (!scope.recordIds.includes(String(row.id))) {
        throw new ForbiddenException('Document outside authorized scope.');
      }
      return;
    }

    const ac = String(row.assembly_constituency || '').trim();
    const mandal = String(row.mandal_or_municipality || '').trim();
    const village = String(row.village_or_gp || '').trim();
    const isUnlocated = !ac && !mandal && !village;
    if (isUnlocated) {
      if (
        options.allowUnlocatedByUploader &&
        (row.uploaded_by_user_id === principal.id ||
          String(row.id) === 'new-doc')
      ) {
        return;
      }
      if (String(row.uploaded_by_user_id || '') === principal.id) {
        return;
      }
      throw new ForbiddenException(
        'Document has no location assigned and is restricted from cross-scope access.',
      );
    }

    if (scope.mode === 'constituencies') {
      if (!scope.constituencies.some((c) => samePlaceName(c, ac))) {
        throw new ForbiddenException('Constituency outside authorized scope.');
      }
    } else if (scope.mode === 'mandals') {
      if (!scope.mandals.some((m) => samePlaceName(m, mandal))) {
        throw new ForbiddenException('Mandal outside authorized scope.');
      }
    } else if (scope.mode === 'villages') {
      if (!scope.villages.some((v) => samePlaceName(v, village))) {
        throw new ForbiddenException('Village outside authorized scope.');
      }
    }
  }

  private async findAuthorizedDocumentRow(
    principal: AuthenticatedPrincipal,
    documentId: string,
  ): Promise<Record<string, unknown>> {
    const docRows = principal.isSuperAdmin
      ? await this.db.query(
          `SELECT * FROM mediasphere.office_data_source_documents WHERE id = $1 LIMIT 1`,
          [documentId],
        )
      : await this.db.query(
          `SELECT * FROM mediasphere.office_data_source_documents WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
          [principal.workspaceId, documentId],
        );
    if (!docRows.length) {
      throw new NotFoundException('Document not found.');
    }
    this.assertPrincipalCanAccessDocument(principal, docRows[0]);
    return docRows[0];
  }

  private async runFlexibleExtractionForFile(params: {
    fileType: 'xlsx' | 'xls' | 'csv' | 'pdf' | 'docx' | 'doc' | 'image';
    mimeType: string;
    filename: string;
    buffer: Buffer;
    targetSection?: OfficeSectionId;
    targetCategory?: string;
  }): Promise<{
    extractedText: string;
    extractionStatus: 'completed' | 'partial' | 'failed';
    processingStatus:
      'extraction_completed' | 'review_required' | 'extraction_failed';
    extractionConfidence: number;
    extractionError?: string;
    documentMetadata: Record<string, string | undefined>;
    metadata: Record<string, unknown>;
  }> {
    if (
      params.fileType === 'xlsx' ||
      params.fileType === 'xls' ||
      params.fileType === 'csv'
    ) {
      const parsed = await extractFlexibleSpreadsheet(
        params.fileType,
        params.buffer,
      );
      const processingStatus =
        parsed.status === 'failed'
          ? 'extraction_failed'
          : parsed.status === 'completed'
            ? 'extraction_completed'
            : 'review_required';
      return {
        extractedText: parsed.extractedText,
        extractionStatus: parsed.status,
        processingStatus,
        extractionConfidence: parsed.status === 'completed' ? 95 : 0,
        extractionError: parsed.errorMessage,
        documentMetadata: {},
        metadata: {
          worksheets: parsed.worksheets,
          worksheetCount: parsed.worksheets.length,
          totalRowsExtracted: parsed.worksheets.reduce(
            (sum, w) => sum + w.totalRows,
            0,
          ),
        },
      };
    }

    const docExt = await this.extractor.extractFromDocument({
      buffer: params.buffer,
      fileType: params.fileType,
      mimeType: params.mimeType,
      filename: params.filename,
      targetSection: params.targetSection,
      targetCategory: params.targetCategory,
    });
    const processingStatus =
      docExt.status === 'failed'
        ? 'extraction_failed'
        : docExt.status === 'completed' && !docExt.scannedDetected
          ? 'extraction_completed'
          : 'review_required';
    return {
      extractedText: docExt.extractedText,
      extractionStatus: docExt.status,
      processingStatus,
      extractionConfidence: docExt.confidence,
      extractionError: docExt.errorMessage,
      documentMetadata: docExt.documentMetadata || {},
      metadata: {
        scannedDetected: docExt.scannedDetected,
        ocrUsed: docExt.ocrUsed,
        pageCount: docExt.pages.length,
        pages: docExt.pages.slice(0, 25),
        candidates: docExt.candidates,
      },
    };
  }

  async flexibleUploadDocuments(
    principal: AuthenticatedPrincipal,
    files: UploadedFilePayload[],
    body: {
      section?: OfficeSectionId;
      category?: string;
      title?: string;
      titles?: string[] | string;
      department?: string;
      sourceAuthority?: string;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      reportingPeriodStart?: string;
      reportingPeriodEnd?: string;
      description?: string;
      confidentiality?: string;
      autoClassify?: boolean | string;
      strictGeo?: boolean | string;
      waitForProcessing?: boolean | string;
    },
  ) {
    this.activeForegroundRequests += 1;
    try {
      return await this.flexibleUploadDocumentsInternal(principal, files, body);
    } finally {
      this.activeForegroundRequests = Math.max(
        0,
        this.activeForegroundRequests - 1,
      );
    }
  }

  private async flexibleUploadDocumentsInternal(
    principal: AuthenticatedPrincipal,
    files: UploadedFilePayload[],
    body: {
      section?: OfficeSectionId;
      category?: string;
      title?: string;
      titles?: string[] | string;
      department?: string;
      sourceAuthority?: string;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      reportingPeriodStart?: string;
      reportingPeriodEnd?: string;
      description?: string;
      confidentiality?: string;
      autoClassify?: boolean | string;
      strictGeo?: boolean | string;
      waitForProcessing?: boolean | string;
    },
  ) {
    await this.ensureReady();
    const list = (files || []).filter((f) => f && f.buffer?.length > 0);
    if (!list.length) {
      throw new BadRequestException(
        'Select one or more files to upload (XLSX, XLS, CSV, PDF, DOCX, DOC, JPG, JPEG, PNG).',
      );
    }

    const waitSync =
      body.waitForProcessing === true || body.waitForProcessing === 'true';
    const isAutoUpload =
      body.autoClassify === true ||
      body.autoClassify === 'true' ||
      !body.section;
    const strictCascade = body.strictGeo === true || body.strictGeo === 'true';
    const sectionId: OfficeSectionId = body.section || 'official_documents';
    getSectionOrThrow(sectionId);
    const categoryDef = body.category
      ? getCategoryOrThrow(sectionId, body.category)
      : getSectionOrThrow(sectionId).categories[0];

    const confLevel = (CONFIDENTIALITY_LEVELS as readonly string[]).includes(
      String(body.confidentiality || ''),
    )
      ? String(body.confidentiality)
      : 'internal';
    const isConf = confLevel === 'confidential' || confLevel === 'restricted';

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const resolvedGeo = resolveAndValidateWorkspaceGeography(body, hierarchy, {
      requireExplicitScope: !isAutoUpload,
      requireStrictCascade: !isAutoUpload && strictCascade,
    });
    const explicitParliamentaryWide =
      String(body.geographicalScope || '')
        .trim()
        .toLowerCase() ===
        WORKSPACE_FIXED_GEOGRAPHY.entireConstituencyLabel.toLowerCase() ||
      String(body.assemblyConstituency || '')
        .trim()
        .toLowerCase() ===
        WORKSPACE_FIXED_GEOGRAPHY.entireConstituencyLabel.toLowerCase();
    const initialLocationStatus: LocationAssignmentStatus =
      resolvedGeo.assemblyConstituency ||
      resolvedGeo.mandalOrMunicipality ||
      resolvedGeo.villageOrGp
        ? 'assigned'
        : explicitParliamentaryWide
          ? 'parliamentary_wide'
          : 'unassigned';

    // Validate geo & confidentiality permissions BEFORE storing any files
    this.assertPrincipalCanAccessDocument(
      principal,
      {
        id: 'new-doc',
        workspace_id: principal.workspaceId,
        is_confidential: isConf,
        is_deleted: false,
        assembly_constituency: resolvedGeo.assemblyConstituency || '',
        mandal_or_municipality: resolvedGeo.mandalOrMunicipality || '',
        village_or_gp: resolvedGeo.villageOrGp || '',
        uploaded_by_user_id: principal.id,
      },
      { allowUnlocatedByUploader: true },
    );

    if (
      body.reportingPeriodStart &&
      body.reportingPeriodEnd &&
      body.reportingPeriodStart > body.reportingPeriodEnd
    ) {
      throw new BadRequestException(
        'Reporting Period Start cannot be after Reporting Period End.',
      );
    }

    let perFileTitles: string[] = [];
    if (Array.isArray(body.titles)) {
      perFileTitles = body.titles.map((t) => String(t || '').trim());
    } else if (typeof body.titles === 'string' && body.titles.trim()) {
      try {
        const parsedTitles = JSON.parse(body.titles);
        if (Array.isArray(parsedTitles)) {
          perFileTitles = parsedTitles.map((t) => String(t || '').trim());
        }
      } catch {
        // ignore invalid JSON titles
      }
    }

    const prepared = list.map((file, i) => {
      const safeName = safeFileName(file.originalname);
      const validated = validateFlexibleUpload(
        file.originalname || safeName,
        file.buffer,
        file.size || file.buffer.length,
      );
      const checksum = sha256Buffer(file.buffer);
      const defaultTitleFromFilename =
        safeName.replace(/\.[^.]+$/, '') || safeName;
      const requestedTitle =
        perFileTitles[i] ||
        (list.length === 1 && body.title ? body.title.trim() : '') ||
        defaultTitleFromFilename;
      return { file, safeName, validated, checksum, requestedTitle };
    });

    const allChecksums = [...new Set(prepared.map((p) => p.checksum))];
    const existingDupRows = allChecksums.length
      ? await this.db
          .query<{
            id: string;
            title: string;
            uploaded_at: string;
            file_checksum: string;
          }>(
            `SELECT id, title, uploaded_at, file_checksum
             FROM mediasphere.office_data_source_documents
             WHERE workspace_id = $1 AND file_checksum = ANY($2::text[])
               AND COALESCE(is_deleted, false) = false AND is_archived = false`,
            [principal.workspaceId, allChecksums],
          )
          .catch(() => [])
      : [];
    const dupByChecksum = new Map<
      string,
      { id: string; title: string; uploaded_at: string }
    >();
    for (const d of existingDupRows) {
      if (d.file_checksum && !dupByChecksum.has(d.file_checksum)) {
        dupByChecksum.set(d.file_checksum, {
          id: d.id,
          title: d.title,
          uploaded_at: d.uploaded_at,
        });
      }
    }

    const uploaded: Array<{
      documentId: string;
      filename: string;
      title: string;
      fileType: string;
      fileSize: number;
      processingStatus: string;
      extractionStatus: string;
      extractionError?: string;
      classificationStatus: ClassificationStatus;
      suggestedSection: OfficeSectionId | null;
      suggestedCategory: string | null;
      suggestedSubcategory: string | null;
      suggestedTargetModule: string | null;
      suggestedLocation: Record<string, unknown>;
      classificationConfidence: number;
      classificationReason: string;
      isMixedDocument: boolean;
      detectedGroups: DetectedDocumentGroup[];
      locationAssignmentStatus: LocationAssignmentStatus;
      geoIdentifiers: Record<string, unknown>;
      geoDiscrepancy?: Record<string, unknown>;
      duplicateChecksumWarning: {
        id: string;
        title: string;
        uploaded_at: string;
      } | null;
      worksheetCount?: number;
      totalRowsExtracted?: number;
      candidateCount?: number;
      jobId?: string;
      jobStatus?: 'queued' | 'completed';
    }> = [];

    for (const item of prepared) {
      const { file, safeName, validated, checksum, requestedTitle } = item;
      const existingDuplicate = dupByChecksum.get(checksum) || null;
      const docId = randomUUID();
      const batchId = randomUUID();
      const jobId = randomUUID();

      let extracted: {
        extractedText: string;
        extractionStatus: 'pending' | 'completed' | 'partial' | 'failed';
        processingStatus: string;
        extractionConfidence: number;
        extractionError?: string;
        documentMetadata: Record<string, string | undefined>;
        metadata: Record<string, unknown>;
      };
      if (waitSync) {
        extracted = await this.runFlexibleExtractionForFile({
          fileType: validated.fileType,
          mimeType: validated.mimeType,
          filename: safeName,
          buffer: file.buffer,
          targetSection: isAutoUpload ? undefined : sectionId,
          targetCategory: isAutoUpload ? undefined : categoryDef.id,
        });
      } else {
        extracted = {
          extractedText: '',
          extractionStatus: 'pending',
          processingStatus: 'uploaded',
          extractionConfidence: 0,
          documentMetadata: {},
          metadata: {},
        };
      }

      const classification = classifyUploadedDocument({
        filename: safeName,
        title: requestedTitle,
        extractedText: extracted.extractedText,
        worksheets: Array.isArray(extracted.metadata.worksheets)
          ? (extracted.metadata.worksheets as FlexibleWorksheetPreview[])
          : undefined,
        candidates: Array.isArray(extracted.metadata.candidates)
          ? (extracted.metadata.candidates as ExtractedCandidateRecord[])
          : undefined,
        explicitSection: isAutoUpload ? undefined : sectionId,
        explicitCategory: isAutoUpload ? undefined : categoryDef.id,
        hierarchy,
      });

      const storedSection: OfficeSectionId = isAutoUpload
        ? classification.suggestedSection || 'official_documents'
        : sectionId;
      const storedCategory = isAutoUpload
        ? classification.suggestedCategory || 'supporting_document'
        : categoryDef.id;
      const docCategoryForTable =
        storedSection === 'official_documents'
          ? storedCategory
          : 'supporting_document';
      const meta = extracted.documentMetadata || {};
      const docTitle = (requestedTitle || meta.title || safeName).slice(0, 240);

      const geoDiscrepancy = !isAutoUpload
        ? evaluateGeoDiscrepancy({
            text: `${docTitle}\n${safeName}\n${extracted.extractedText || ''}`,
            selectedAssemblyConstituency: resolvedGeo.assemblyConstituency,
            selectedMandal: resolvedGeo.mandalOrMunicipality,
            detectedLocation: classification.suggestedLocation,
          })
        : null;
      const effectiveClassificationStatus: ClassificationStatus = geoDiscrepancy
        ? 'review_required'
        : classification.classificationStatus;
      const effectiveReason = geoDiscrepancy
        ? geoDiscrepancy.reason
        : classification.reason;

      await this.db.query(
        `INSERT INTO mediasphere.office_data_source_documents (
          id, workspace_id, section, document_category, target_section, target_category,
          title, reference_number, issuing_authority, issuing_department, document_date,
          state, district, parliamentary_constituency, assembly_constituency,
          mandal_or_municipality, village_or_gp, ward_or_secretariat, geographical_scope,
          reporting_period_start, reporting_period_end,
          document_summary, extracted_text, extraction_status, processing_status,
          extraction_confidence, extraction_error, original_filename, file_type, mime_type,
          file_size, file_checksum, document_version, confidentiality,
          is_confidential, verification_status, is_deleted, fingerprint,
          uploaded_by, uploaded_by_user_id, metadata,
          classification_status, suggested_section, suggested_category, suggested_subcategory,
          suggested_target_module, suggested_location, suggested_reporting_period,
          suggested_source_authority, classification_confidence, classification_reason,
          detected_groups, classification_history, location_assignment_status,
          geo_identifiers, geo_discrepancy
        ) VALUES (
          $1,$2,'official_documents',$3,$4,$5,$6,$7,$8,$9,$10::date,
          $11,$12,$13,$14,$15,$16,$17,$18,$19::date,$20::date,
          $21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,1,$32,$33,
          'pending_verification',false,$34,$35,$36,$37::jsonb,
          $38,$39,$40,$41,$42,$43::jsonb,$44,$45,$46,$47,$48::jsonb,$49::jsonb,$50,
          $51::jsonb,$52::jsonb
        )`,
        [
          docId,
          principal.workspaceId,
          docCategoryForTable,
          storedSection,
          storedCategory,
          docTitle,
          meta.referenceNumber || null,
          body.sourceAuthority ||
            meta.issuingAuthority ||
            classification.suggestedSourceAuthority ||
            null,
          body.department || meta.issuingDepartment || null,
          meta.documentDate || null,
          resolvedGeo.state,
          resolvedGeo.district,
          resolvedGeo.parliamentaryConstituency,
          resolvedGeo.assemblyConstituency,
          resolvedGeo.mandalOrMunicipality,
          resolvedGeo.villageOrGp,
          resolvedGeo.wardOrSecretariat,
          initialLocationStatus === 'unassigned'
            ? null
            : resolvedGeo.geographicalScope,
          body.reportingPeriodStart || null,
          body.reportingPeriodEnd || null,
          body.description || meta.documentSummary || null,
          extracted.extractedText || null,
          extracted.extractionStatus,
          extracted.processingStatus,
          extracted.extractionConfidence,
          extracted.extractionError || null,
          safeName,
          validated.fileType,
          validated.mimeType,
          file.buffer.length,
          checksum,
          confLevel,
          isConf,
          checksum.slice(0, 32),
          principal.email,
          principal.id,
          JSON.stringify(extracted.metadata),
          effectiveClassificationStatus,
          classification.suggestedSection,
          classification.suggestedCategory,
          classification.suggestedSubcategory,
          classification.suggestedTargetModule,
          JSON.stringify(classification.suggestedLocation),
          classification.suggestedReportingPeriod,
          classification.suggestedSourceAuthority,
          classification.confidence,
          effectiveReason,
          JSON.stringify(classification.detectedGroups),
          JSON.stringify([
            {
              action: 'uploaded',
              classificationStatus: effectiveClassificationStatus,
              section: storedSection,
              category: storedCategory,
              by: principal.email,
              at: new Date().toISOString(),
            },
          ]),
          initialLocationStatus,
          JSON.stringify(resolvedGeo.geoIdentifiers),
          geoDiscrepancy ? JSON.stringify(geoDiscrepancy) : null,
        ],
      );

      const bgPayload = {
        fileType: validated.fileType,
        mimeType: validated.mimeType,
        filename: safeName,
        title: docTitle,
        isAutoUpload,
        sectionId: storedSection,
        categoryId: storedCategory,
        selectedAc: resolvedGeo.assemblyConstituency,
        selectedMandal: resolvedGeo.mandalOrMunicipality,
        department: body.department || null,
        sourceAuthority: body.sourceAuthority || null,
      };
      await Promise.all([
        this.db.query(
          `INSERT INTO mediasphere.office_data_document_blobs (document_id, data) VALUES ($1, $2)`,
          [docId, file.buffer],
        ),
        this.db.query(
          `INSERT INTO mediasphere.office_data_upload_batches (
            id, workspace_id, section, category, filename, file_type, file_size, file_checksum,
            source_document_id, processing_status, total_records, imported_records,
            failed_records, error_message, uploaded_by, uploaded_by_user_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$13,$14,$15)`,
          [
            batchId,
            principal.workspaceId,
            storedSection,
            storedCategory,
            safeName,
            validated.ext,
            file.buffer.length,
            checksum,
            docId,
            waitSync ? extracted.processingStatus : 'queued',
            Number(extracted.metadata.totalRowsExtracted || 1),
            1,
            extracted.extractionError || null,
            principal.email,
            principal.id,
          ],
        ),
        this.db
          .query(
            `INSERT INTO mediasphere.office_data_processing_jobs (
              id, workspace_id, document_id, job_type, status, attempts, max_attempts, priority, payload, completed_at
            ) VALUES ($1,$2,$3,'extract_and_classify',$4,$5,3,$6,$7::jsonb,$8)
            ON CONFLICT (document_id, job_type) DO NOTHING`,
            [
              jobId,
              principal.workspaceId,
              docId,
              waitSync ? 'completed' : 'queued',
              waitSync ? 1 : 0,
              validated.fileType === 'image' ? 120 : 100,
              JSON.stringify(bgPayload),
              waitSync ? new Date().toISOString() : null,
            ],
          )
          .catch((err) => {
            this.logger.warn(
              `Could not enqueue background job for ${docId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }),
        this.recordVersionSnapshot({
          workspaceId: principal.workspaceId,
          entityTable: 'office_data_source_documents',
          recordId: docId,
          versionNumber: 1,
          snapshot: {
            title: docTitle,
            targetSection: storedSection,
            targetCategory: storedCategory,
            classificationStatus: effectiveClassificationStatus,
            originalFilename: safeName,
            fileType: validated.fileType,
            fileChecksum: checksum,
            processingStatus: extracted.processingStatus,
          },
          changeSummary: 'Uploaded original office document',
          principal,
        }),
        this.recordAudit(
          principal,
          'document.flexible_upload',
          'office_data_source_documents',
          docId,
          {
            filename: safeName,
            fileType: validated.fileType,
            targetSection: storedSection,
            targetCategory: storedCategory,
            classificationStatus: effectiveClassificationStatus,
            processingStatus: extracted.processingStatus,
          },
        ),
      ]);

      uploaded.push({
        documentId: docId,
        filename: safeName,
        title: docTitle,
        fileType: validated.fileType,
        fileSize: file.buffer.length,
        processingStatus: extracted.processingStatus,
        extractionStatus: extracted.extractionStatus,
        extractionError: extracted.extractionError,
        classificationStatus: effectiveClassificationStatus,
        suggestedSection: classification.suggestedSection,
        suggestedCategory: classification.suggestedCategory,
        suggestedSubcategory: classification.suggestedSubcategory,
        suggestedTargetModule: classification.suggestedTargetModule,
        suggestedLocation:
          classification.suggestedLocation as unknown as Record<
            string,
            unknown
          >,
        classificationConfidence: classification.confidence,
        classificationReason: effectiveReason,
        isMixedDocument: classification.isMixedDocument,
        detectedGroups: classification.detectedGroups,
        locationAssignmentStatus: initialLocationStatus,
        geoIdentifiers: resolvedGeo.geoIdentifiers as unknown as Record<
          string,
          unknown
        >,
        geoDiscrepancy: (geoDiscrepancy || undefined) as unknown as
          Record<string, unknown> | undefined,
        duplicateChecksumWarning: existingDuplicate,
        worksheetCount:
          typeof extracted.metadata.worksheetCount === 'number'
            ? extracted.metadata.worksheetCount
            : undefined,
        totalRowsExtracted:
          typeof extracted.metadata.totalRowsExtracted === 'number'
            ? extracted.metadata.totalRowsExtracted
            : undefined,
        candidateCount: Array.isArray(extracted.metadata.candidates)
          ? extracted.metadata.candidates.length
          : 0,
        jobId,
        jobStatus: waitSync ? 'completed' : 'queued',
      });
    }

    if (
      !waitSync &&
      !(process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) &&
      !this.drainScheduled
    ) {
      this.drainScheduled = setTimeout(() => {
        this.drainScheduled = null;
        if (!this.shuttingDown && this.activeForegroundRequests === 0) {
          void this.drainProcessingJobs(5).catch(() => undefined);
        }
      }, 350);
      this.drainScheduled.unref();
    }

    return { uploadedCount: uploaded.length, documents: uploaded };
  }

  @Interval(4000)
  async backgroundJobTick(): Promise<void> {
    if (
      this.shuttingDown ||
      !this.migrationsReady ||
      this.activeForegroundRequests > 0 ||
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID
    ) {
      return;
    }
    if (this.activeWorkerCount >= JOB_WORKER_CONCURRENCY) return;
    await this.drainProcessingJobs(
      JOB_WORKER_CONCURRENCY - this.activeWorkerCount,
    ).catch((err) => {
      this.logger.warn(
        `Background document processor tick error: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  async getProcessingQueueStatus(principal: AuthenticatedPrincipal) {
    await this.ensureReady();
    const rows = await this.db
      .query<{ status: string; cnt: string }>(
        principal.isSuperAdmin
          ? `SELECT status, COUNT(*)::text AS cnt FROM mediasphere.office_data_processing_jobs GROUP BY status`
          : `SELECT status, COUNT(*)::text AS cnt FROM mediasphere.office_data_processing_jobs WHERE workspace_id = $1 GROUP BY status`,
        principal.isSuperAdmin ? [] : [principal.workspaceId],
      )
      .catch(() => []);
    const counts: Record<string, number> = {
      queued: 0,
      processing: 0,
      completed: 0,
      failed: 0,
    };
    for (const r of rows) {
      counts[r.status] = Number(r.cnt || 0);
    }
    return {
      ...counts,
      activeWorkers: this.activeWorkerCount,
      maxConcurrency: JOB_WORKER_CONCURRENCY,
    };
  }

  async drainProcessingJobs(maxJobs = 2): Promise<{
    processed: number;
    completed: number;
    failed: number;
  }> {
    if (
      this.shuttingDown ||
      this.activeWorkerCount >= JOB_WORKER_CONCURRENCY ||
      this.activeForegroundRequests > 0
    ) {
      return { processed: 0, completed: 0, failed: 0 };
    }
    await this.ensureReady();

    let processed = 0;
    let completed = 0;
    let failed = 0;

    const runOne = async (): Promise<boolean> => {
      if (this.shuttingDown || this.activeForegroundRequests > 0) return false;
      if (this.activeWorkerCount >= JOB_WORKER_CONCURRENCY) return false;
      const claimedRows = await this.db
        .query<{
          id: string;
          workspace_id: string;
          document_id: string;
          attempts: number;
          max_attempts: number;
          payload: Record<string, unknown>;
        }>(
          `UPDATE mediasphere.office_data_processing_jobs j
           SET status = 'processing',
               worker_id = $1,
               locked_at = now(),
               started_at = COALESCE(started_at, now()),
               attempts = attempts + 1,
               updated_at = now()
           FROM (
             SELECT id
             FROM mediasphere.office_data_processing_jobs
             WHERE (status = 'queued' AND next_run_at <= now())
                OR (status = 'processing' AND locked_at < now() - interval '3 minutes')
             ORDER BY priority ASC, created_at ASC
             FOR UPDATE SKIP LOCKED
             LIMIT 1
           ) next_job
           WHERE j.id = next_job.id
           RETURNING j.id, j.workspace_id, j.document_id, j.attempts, j.max_attempts, j.payload`,
          [this.workerId],
        )
        .catch(() => []);

      if (!claimedRows.length) return false;
      const job = claimedRows[0];
      processed += 1;
      this.activeWorkerCount += 1;
      try {
        await this.executeProcessingJob(job);
        completed += 1;
      } catch (err) {
        failed += 1;
        const msg = (err instanceof Error ? err.message : String(err)).slice(
          0,
          500,
        );
        const attempts = Number(job.attempts || 1);
        const maxAttempts = Number(job.max_attempts || 3);
        if (attempts < maxAttempts) {
          const delaySec = Math.min(300, 30 * attempts);
          await this.db
            .query(
              `UPDATE mediasphere.office_data_processing_jobs
               SET status = 'queued',
                   last_error = $2,
                   locked_at = NULL,
                   next_run_at = now() + ($3 * interval '1 second'),
                   updated_at = now()
               WHERE id = $1`,
              [job.id, msg, delaySec],
            )
            .catch(() => {});
        } else {
          await Promise.all([
            this.db
              .query(
                `UPDATE mediasphere.office_data_processing_jobs
                 SET status = 'failed',
                     last_error = $2,
                     locked_at = NULL,
                     updated_at = now()
                 WHERE id = $1`,
                [job.id, msg],
              )
              .catch(() => {}),
            this.db
              .query(
                `UPDATE mediasphere.office_data_source_documents
                 SET processing_status = 'extraction_failed',
                     extraction_status = 'failed',
                     extraction_error = $2,
                     updated_at = now()
                 WHERE id = $1 AND workspace_id = $3`,
                [
                  job.document_id,
                  `Background extraction failed (${msg}). Original file retained.`,
                  job.workspace_id,
                ],
              )
              .catch(() => {}),
          ]);
        }
      } finally {
        this.activeWorkerCount = Math.max(0, this.activeWorkerCount - 1);
      }
      return true;
    };

    const workers: Promise<void>[] = [];
    const lanes = Math.min(JOB_WORKER_CONCURRENCY, Math.max(1, maxJobs));
    for (let i = 0; i < lanes; i++) {
      workers.push(
        (async () => {
          while (processed < maxJobs && !this.shuttingDown) {
            const didWork = await runOne();
            if (!didWork) break;
          }
        })(),
      );
    }
    await Promise.all(workers);
    return { processed, completed, failed };
  }

  private async executeProcessingJob(job: {
    id: string;
    workspace_id: string;
    document_id: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    const [docRows, blobRows, hierarchy] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT * FROM mediasphere.office_data_source_documents WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
        [job.document_id, job.workspace_id],
      ),
      this.db.query<{ data: Buffer }>(
        `SELECT data FROM mediasphere.office_data_document_blobs WHERE document_id = $1 LIMIT 1`,
        [job.document_id],
      ),
      this.getHierarchy(job.workspace_id),
    ]);

    if (!docRows.length || !blobRows.length) {
      await this.db.query(
        `UPDATE mediasphere.office_data_processing_jobs
         SET status = 'completed', completed_at = now(), locked_at = NULL, updated_at = now()
         WHERE id = $1`,
        [job.id],
      );
      return;
    }

    const doc = docRows[0];
    const buffer = blobRows[0].data;
    const payload = job.payload || {};
    const fileType = String(payload.fileType || doc.file_type || 'pdf') as
      'pdf' | 'docx' | 'doc' | 'image' | 'xlsx' | 'xls' | 'csv';
    const mimeType = String(
      payload.mimeType || doc.mime_type || 'application/octet-stream',
    );
    const filename = String(
      payload.filename || doc.original_filename || 'document',
    );
    const isAutoUpload = Boolean(payload.isAutoUpload);
    const storedSection = String(
      doc.target_section || payload.sectionId || 'official_documents',
    ) as OfficeSectionId;
    const storedCategory = String(
      doc.target_category || payload.categoryId || 'supporting_document',
    );

    const extracted = await Promise.race([
      this.runFlexibleExtractionForFile({
        fileType,
        mimeType,
        filename,
        buffer,
        targetSection: isAutoUpload ? undefined : storedSection,
        targetCategory: isAutoUpload ? undefined : storedCategory,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `Extraction timed out after ${JOB_EXECUTION_TIMEOUT_MS}ms`,
              ),
            ),
          JOB_EXECUTION_TIMEOUT_MS,
        ).unref(),
      ),
    ]);

    const classification = classifyUploadedDocument({
      filename,
      title: String(doc.title || filename),
      extractedText: extracted.extractedText,
      worksheets: Array.isArray(extracted.metadata.worksheets)
        ? (extracted.metadata.worksheets as FlexibleWorksheetPreview[])
        : undefined,
      candidates: Array.isArray(extracted.metadata.candidates)
        ? (extracted.metadata.candidates as ExtractedCandidateRecord[])
        : undefined,
      explicitSection: isAutoUpload ? undefined : storedSection,
      explicitCategory: isAutoUpload ? undefined : storedCategory,
      hierarchy,
    });

    const geoDiscrepancy = !isAutoUpload
      ? evaluateGeoDiscrepancy({
          text: `${String(doc.title || '')}\n${filename}\n${extracted.extractedText || ''}`,
          selectedAssemblyConstituency:
            (doc.assembly_constituency as string | null) ?? null,
          selectedMandal: (doc.mandal_or_municipality as string | null) ?? null,
          detectedLocation: classification.suggestedLocation,
        })
      : null;

    const effectiveClassificationStatus: ClassificationStatus = geoDiscrepancy
      ? 'review_required'
      : String(doc.classification_status || '') === 'categorized' &&
          !isAutoUpload
        ? 'categorized'
        : classification.classificationStatus;
    const effectiveReason = geoDiscrepancy
      ? geoDiscrepancy.reason
      : classification.reason;
    const meta = extracted.documentMetadata || {};

    await Promise.all([
      this.db.query(
        `UPDATE mediasphere.office_data_source_documents
         SET target_section = CASE WHEN $11 = true THEN COALESCE($12, target_section) ELSE target_section END,
             target_category = CASE WHEN $11 = true THEN COALESCE($13, target_category) ELSE target_category END,
             issuing_authority = COALESCE(issuing_authority, $2),
             issuing_department = COALESCE(issuing_department, $3),
             document_date = COALESCE(document_date, $4::date),
             extracted_text = $5,
             extraction_status = $6,
             processing_status = $7,
             extraction_confidence = $8,
             extraction_error = $9,
             metadata = $10::jsonb,
             classification_status = $14,
             suggested_section = $15,
             suggested_category = $16,
             suggested_subcategory = $17,
             suggested_target_module = $18,
             suggested_location = $19::jsonb,
             suggested_reporting_period = $20,
             suggested_source_authority = $21,
             classification_confidence = $22,
             classification_reason = $23,
             detected_groups = $24::jsonb,
             geo_discrepancy = COALESCE($25::jsonb, geo_discrepancy),
             updated_at = now()
         WHERE id = $1 AND workspace_id = $26`,
        [
          job.document_id,
          meta.issuingAuthority ||
            classification.suggestedSourceAuthority ||
            null,
          meta.issuingDepartment || null,
          meta.documentDate || null,
          extracted.extractedText || null,
          extracted.extractionStatus,
          extracted.processingStatus,
          extracted.extractionConfidence,
          extracted.extractionError || null,
          JSON.stringify(extracted.metadata),
          isAutoUpload,
          classification.suggestedSection || 'official_documents',
          classification.suggestedCategory || 'supporting_document',
          effectiveClassificationStatus,
          classification.suggestedSection,
          classification.suggestedCategory,
          classification.suggestedSubcategory,
          classification.suggestedTargetModule,
          JSON.stringify(classification.suggestedLocation),
          classification.suggestedReportingPeriod,
          classification.suggestedSourceAuthority,
          classification.confidence,
          effectiveReason,
          JSON.stringify(classification.detectedGroups),
          geoDiscrepancy ? JSON.stringify(geoDiscrepancy) : null,
          job.workspace_id,
        ],
      ),
      this.db
        .query(
          `UPDATE mediasphere.office_data_upload_batches
           SET processing_status = $2,
               total_records = $3,
               error_message = $4,
               updated_at = now()
           WHERE source_document_id = $1 AND workspace_id = $5`,
          [
            job.document_id,
            extracted.processingStatus,
            Number(extracted.metadata.totalRowsExtracted || 1),
            extracted.extractionError || null,
            job.workspace_id,
          ],
        )
        .catch(() => {}),
      this.db.query(
        `UPDATE mediasphere.office_data_processing_jobs
         SET status = 'completed',
             completed_at = now(),
             locked_at = NULL,
             last_error = NULL,
             updated_at = now()
         WHERE id = $1`,
        [job.id],
      ),
    ]);
  }

  async listFlexibleDocuments(
    principal: AuthenticatedPrincipal,
    query: {
      section?: string;
      category?: string;
      fileType?: string;
      processingStatus?: string;
      classificationStatus?: string;
      q?: string;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      department?: string;
      uploadedBy?: string;
      workspaceId?: string;
      dateFrom?: string;
      dateTo?: string;
      includeDeleted?: boolean;
      onlyDeleted?: boolean;
      page?: number;
      limit?: number;
    },
  ) {
    await this.ensureReady();
    const canRestore = this.canRestoreDocuments(principal);
    const canConf = hasPermission(principal, 'office_data.confidential');
    const allowAllWs = principal.isSuperAdmin && query.workspaceId === 'all';
    const targetWs =
      principal.isSuperAdmin && query.workspaceId && query.workspaceId !== 'all'
        ? query.workspaceId.trim()
        : principal.workspaceId;

    const params: unknown[] = [];
    const parts: string[] = [];
    let idx = 1;

    if (!allowAllWs) {
      parts.push(`workspace_id = $${idx++}`);
      params.push(targetWs);
    }

    if (!canConf) {
      parts.push('is_confidential = false');
    }

    // Geographical scope enforcement (missing location stays visible ONLY to workspace-scoped users or the uploader)
    const scope = principal.locationScope;
    if (scope.mode === 'constituencies') {
      if (!scope.constituencies.length) {
        parts.push(`uploaded_by_user_id = $${idx++}`);
        params.push(principal.id);
      } else {
        parts.push(
          `(LOWER(COALESCE(assembly_constituency, '')) = ANY($${idx}::text[]) OR (COALESCE(assembly_constituency, '') = '' AND COALESCE(mandal_or_municipality, '') = '' AND COALESCE(village_or_gp, '') = '' AND uploaded_by_user_id = $${idx + 1}))`,
        );
        params.push(
          scope.constituencies.map((c) => normalizePlaceKey(c)),
          principal.id,
        );
        idx += 2;
      }
    } else if (scope.mode === 'mandals') {
      if (!scope.mandals.length) {
        parts.push(`uploaded_by_user_id = $${idx++}`);
        params.push(principal.id);
      } else {
        parts.push(
          `(LOWER(COALESCE(mandal_or_municipality, '')) = ANY($${idx}::text[]) OR (COALESCE(assembly_constituency, '') = '' AND COALESCE(mandal_or_municipality, '') = '' AND COALESCE(village_or_gp, '') = '' AND uploaded_by_user_id = $${idx + 1}))`,
        );
        params.push(
          scope.mandals.map((m) => normalizePlaceKey(m)),
          principal.id,
        );
        idx += 2;
      }
    } else if (scope.mode === 'villages') {
      if (!scope.villages.length) {
        parts.push(`uploaded_by_user_id = $${idx++}`);
        params.push(principal.id);
      } else {
        parts.push(
          `(LOWER(COALESCE(village_or_gp, '')) = ANY($${idx}::text[]) OR (COALESCE(assembly_constituency, '') = '' AND COALESCE(mandal_or_municipality, '') = '' AND COALESCE(village_or_gp, '') = '' AND uploaded_by_user_id = $${idx + 1}))`,
        );
        params.push(
          scope.villages.map((v) => normalizePlaceKey(v)),
          principal.id,
        );
        idx += 2;
      }
    } else if (scope.mode === 'records') {
      if (!scope.recordIds.length) {
        parts.push('1 = 0');
      } else {
        parts.push(`id = ANY($${idx++}::text[])`);
        params.push(scope.recordIds);
      }
    }

    if (canRestore && query.onlyDeleted) {
      parts.push('COALESCE(is_deleted, false) = true');
    } else if (canRestore && query.includeDeleted) {
      // show both active and deleted
    } else {
      parts.push('COALESCE(is_deleted, false) = false');
      parts.push('is_archived = false');
    }

    if (query.section && query.section !== 'all') {
      parts.push(
        `(COALESCE(target_section, section) = $${idx} OR EXISTS (SELECT 1 FROM mediasphere.office_data_document_links l WHERE l.workspace_id = office_data_source_documents.workspace_id AND l.document_id = office_data_source_documents.id AND l.section = $${idx}))`,
      );
      params.push(query.section);
      idx++;
    }
    if (query.classificationStatus) {
      if (query.classificationStatus === 'awaiting_review') {
        parts.push(
          `COALESCE(classification_status, 'categorized') IN ('uncategorized', 'category_suggested', 'review_required')`,
        );
      } else {
        parts.push(
          `COALESCE(classification_status, 'categorized') = $${idx++}`,
        );
        params.push(query.classificationStatus);
      }
    }
    if (query.category) {
      parts.push(`COALESCE(target_category, document_category) = $${idx++}`);
      params.push(query.category);
    }
    if (query.fileType) {
      parts.push(`LOWER(file_type) = LOWER($${idx++})`);
      params.push(query.fileType);
    }
    if (query.processingStatus) {
      parts.push(`processing_status = $${idx++}`);
      params.push(query.processingStatus);
    }
    if (query.state) {
      parts.push(`LOWER(COALESCE(state, '')) = LOWER($${idx++})`);
      params.push(query.state.trim());
    }
    if (query.district) {
      parts.push(`LOWER(COALESCE(district, '')) = LOWER($${idx++})`);
      params.push(query.district.trim());
    }
    if (query.parliamentaryConstituency) {
      parts.push(
        `LOWER(COALESCE(parliamentary_constituency, '')) = LOWER($${idx++})`,
      );
      params.push(query.parliamentaryConstituency.trim());
    }
    if (query.assemblyConstituency) {
      const acTrim = query.assemblyConstituency.trim();
      if (acTrim.toLowerCase() === 'entire parliamentary constituency') {
        parts.push(`COALESCE(assembly_constituency, '') = ''`);
      } else if (normalizePlaceKey(acTrim) === 'sattenapalli') {
        parts.push(
          `LOWER(COALESCE(assembly_constituency, '')) IN ('sattenapalle', 'sattenapalli')`,
        );
      } else {
        parts.push(
          `LOWER(COALESCE(assembly_constituency, '')) = LOWER($${idx++})`,
        );
        params.push(acTrim);
      }
    }
    if (query.mandalOrMunicipality) {
      parts.push(
        `LOWER(COALESCE(mandal_or_municipality, '')) = LOWER($${idx++})`,
      );
      params.push(query.mandalOrMunicipality.trim());
    }
    if (query.villageOrGp) {
      parts.push(`LOWER(COALESCE(village_or_gp, '')) = LOWER($${idx++})`);
      params.push(query.villageOrGp.trim());
    }
    if (query.wardOrSecretariat) {
      parts.push(`LOWER(COALESCE(ward_or_secretariat, '')) = LOWER($${idx++})`);
      params.push(query.wardOrSecretariat.trim());
    }
    if (query.department) {
      parts.push(
        `LOWER(COALESCE(issuing_department, '')) LIKE LOWER($${idx++})`,
      );
      params.push(`%${query.department.trim()}%`);
    }
    if (query.uploadedBy) {
      parts.push(`LOWER(COALESCE(uploaded_by, '')) LIKE LOWER($${idx++})`);
      params.push(`%${query.uploadedBy.trim()}%`);
    }
    if (query.dateFrom) {
      parts.push(`uploaded_at::date >= $${idx++}::date`);
      params.push(query.dateFrom);
    }
    if (query.dateTo) {
      parts.push(`uploaded_at::date <= $${idx++}::date`);
      params.push(query.dateTo);
    }
    if (query.q && query.q.trim()) {
      const needle = `%${query.q.trim()}%`;
      parts.push(
        `(COALESCE(title,'') ILIKE $${idx} OR COALESCE(original_filename,'') ILIKE $${idx} OR COALESCE(issuing_department,'') ILIKE $${idx} OR COALESCE(issuing_authority,'') ILIKE $${idx} OR COALESCE(document_summary,'') ILIKE $${idx} OR COALESCE(extracted_text,'') ILIKE $${idx} OR COALESCE(assembly_constituency,'') ILIKE $${idx})`,
      );
      params.push(needle);
      idx++;
    }

    const whereSql = parts.length ? parts.join(' AND ') : '1 = 1';
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const offset = (page - 1) * limit;

    const [countRes, rows, uploadersRes, workspacesRes] = await Promise.all([
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM mediasphere.office_data_source_documents WHERE ${whereSql}`,
        params,
      ),
      this.db.query(
        `SELECT id, workspace_id, section, document_category, target_section, target_category,
                title, reference_number, issuing_authority, issuing_department, document_date,
                state, district, parliamentary_constituency, assembly_constituency,
                mandal_or_municipality, village_or_gp, ward_or_secretariat, geographical_scope,
                reporting_period_start, reporting_period_end, document_summary,
                extraction_status, processing_status, extraction_confidence, extraction_error,
                original_filename, file_type, mime_type, file_size, file_checksum,
                document_version, confidentiality, is_confidential, verification_status,
                is_archived, archived_at, is_deleted, deleted_at, deleted_by, delete_reason,
                restored_at, restored_by, uploaded_by, uploaded_at, created_at, updated_at,
                classification_status, suggested_section, suggested_category, suggested_subcategory,
                suggested_target_module, suggested_location, suggested_reporting_period,
                suggested_source_authority, classification_confidence, classification_reason,
                detected_groups, location_assignment_status, geo_identifiers, geo_discrepancy,
                LEFT(COALESCE(extracted_text, ''), 240) AS extracted_preview
         FROM mediasphere.office_data_source_documents
         WHERE ${whereSql}
         ORDER BY uploaded_at DESC, updated_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limit, offset],
      ),
      this.db.query<{ uploaded_by: string }>(
        allowAllWs
          ? `SELECT DISTINCT uploaded_by FROM mediasphere.office_data_source_documents WHERE uploaded_by IS NOT NULL ORDER BY uploaded_by ASC LIMIT 100`
          : `SELECT DISTINCT uploaded_by FROM mediasphere.office_data_source_documents WHERE workspace_id = $1 AND uploaded_by IS NOT NULL ORDER BY uploaded_by ASC LIMIT 100`,
        allowAllWs ? [] : [targetWs],
      ),
      principal.isSuperAdmin
        ? this.db.query<{ workspace_id: string }>(
            `SELECT DISTINCT workspace_id FROM mediasphere.office_data_source_documents ORDER BY workspace_id ASC LIMIT 100`,
          )
        : Promise.resolve([{ workspace_id: principal.workspaceId }]),
    ]);
    const total = Number(countRes[0]?.cnt || 0);

    return {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      rows: rows.map((r) => ({
        ...toCamelRecord(r, 'office_data_source_documents'),
        extractedPreview: r.extracted_preview ?? '',
      })),
      uploaders: uploadersRes.map((u) => u.uploaded_by),
      workspaces: workspacesRes.map((w) => w.workspace_id),
    };
  }

  async getFlexibleDocumentPreview(
    principal: AuthenticatedPrincipal,
    documentId: string,
  ) {
    await this.ensureReady();
    const row = await this.findAuthorizedDocumentRow(principal, documentId);
    const record = toCamelRecord(row, 'office_data_source_documents');
    const docWs = String(row.workspace_id);
    const fileType = String(row.file_type || '').toLowerCase();
    const meta = (row.metadata || {}) as Record<string, unknown>;
    let worksheets: FlexibleWorksheetPreview[] = Array.isArray(meta.worksheets)
      ? (meta.worksheets as FlexibleWorksheetPreview[])
      : [];

    // Backfill preview on demand if spreadsheet was uploaded before flexible metadata existed
    if (
      (fileType === 'xlsx' || fileType === 'xls' || fileType === 'csv') &&
      worksheets.length === 0
    ) {
      const blobRows = await this.db.query<{ data: Buffer }>(
        `SELECT data FROM mediasphere.office_data_document_blobs WHERE document_id = $1 LIMIT 1`,
        [documentId],
      );
      if (blobRows.length) {
        const parsed = await extractFlexibleSpreadsheet(
          fileType as 'xlsx' | 'xls' | 'csv',
          blobRows[0].data,
        );
        worksheets = parsed.worksheets;
      }
    }

    const fileVersions = await this.db.query(
      `SELECT id, version_number, original_filename, file_type, mime_type, file_size,
              file_checksum, extraction_status, processing_status, uploaded_by, created_at
       FROM mediasphere.office_data_document_file_versions
       WHERE workspace_id = $1 AND document_id = $2
       ORDER BY version_number DESC`,
      [docWs, documentId],
    );

    const metadataVersions = await this.db.query(
      `SELECT id, version_number, snapshot, change_summary, changed_by, created_at
       FROM mediasphere.office_data_record_versions
       WHERE workspace_id = $1 AND entity_table = 'office_data_source_documents' AND record_id = $2
       ORDER BY version_number DESC LIMIT 25`,
      [docWs, documentId],
    );

    const auditLogs = await this.db.query(
      `SELECT id, action, actor_email, actor_name, details, created_at
       FROM mediasphere.office_data_audit_logs
       WHERE workspace_id = $1 AND entity_table = 'office_data_source_documents' AND record_id = $2
       ORDER BY created_at DESC LIMIT 30`,
      [docWs, documentId],
    );

    const links = await this.db
      .query(
        `SELECT id, section, category, target_module, record_id, worksheet_name, page_number, notes, created_by, created_at
       FROM mediasphere.office_data_document_links
       WHERE workspace_id = $1 AND document_id = $2
       ORDER BY created_at DESC`,
        [docWs, documentId],
      )
      .catch(() => []);

    return {
      document: record,
      worksheets,
      pages: Array.isArray(meta.pages) ? meta.pages : [],
      candidates: Array.isArray(meta.candidates) ? meta.candidates : [],
      fileVersions,
      metadataVersions,
      auditLogs,
      links,
    };
  }

  async updateFlexibleDocument(
    principal: AuthenticatedPrincipal,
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
      strictGeo?: boolean | string;
    },
  ) {
    await this.ensureReady();
    const existing = await this.findAuthorizedDocumentRow(
      principal,
      documentId,
    );
    if (Boolean(existing.is_deleted)) {
      throw new BadRequestException(
        'Cannot edit a deleted document. Restore it first.',
      );
    }

    const docWs = String(existing.workspace_id);
    const nextSection = (body.targetSection ||
      existing.target_section ||
      'official_documents') as OfficeSectionId;
    getSectionOrThrow(nextSection);
    const nextCategory = body.targetCategory
      ? getCategoryOrThrow(nextSection, body.targetCategory).id
      : String(existing.target_category || existing.document_category);
    const nextDocCat =
      nextSection === 'official_documents'
        ? nextCategory
        : String(existing.document_category || 'supporting_document');

    const nextConf =
      body.confidentiality &&
      (CONFIDENTIALITY_LEVELS as readonly string[]).includes(
        body.confidentiality,
      )
        ? body.confidentiality
        : String(existing.confidentiality || 'internal');
    const nextIsConf = nextConf === 'confidential' || nextConf === 'restricted';

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const candidateAc =
      body.assemblyConstituency !== undefined
        ? body.assemblyConstituency || null
        : (existing.assembly_constituency as string | null);
    const candidateMandal =
      body.mandalOrMunicipality !== undefined
        ? body.mandalOrMunicipality || null
        : (existing.mandal_or_municipality as string | null);
    const candidateVillage =
      body.villageOrGp !== undefined
        ? body.villageOrGp || null
        : (existing.village_or_gp as string | null);
    const resolvedGeo = resolveAndValidateWorkspaceGeography(
      {
        state:
          body.state !== undefined
            ? body.state
            : (existing.state as string | null),
        district:
          body.district !== undefined
            ? body.district
            : (existing.district as string | null),
        parliamentaryConstituency:
          body.parliamentaryConstituency !== undefined
            ? body.parliamentaryConstituency
            : (existing.parliamentary_constituency as string | null),
        assemblyConstituency: candidateAc,
        mandalOrMunicipality: candidateMandal,
        villageOrGp: candidateVillage,
        wardOrSecretariat:
          body.wardOrSecretariat !== undefined
            ? body.wardOrSecretariat
            : (existing.ward_or_secretariat as string | null),
        geographicalScope:
          body.geographicalScope !== undefined
            ? body.geographicalScope
            : (existing.geographical_scope as string | null),
      },
      hierarchy,
      {
        requireExplicitScope: true,
        requireStrictCascade: Boolean(body.strictGeo),
      },
    );
    const nextAc = resolvedGeo.assemblyConstituency;
    const nextMandal = resolvedGeo.mandalOrMunicipality;
    const nextVillage = resolvedGeo.villageOrGp;

    this.assertPrincipalCanAccessDocument(
      principal,
      {
        id: documentId,
        workspace_id: docWs,
        is_confidential: nextIsConf,
        is_deleted: false,
        assembly_constituency: nextAc || '',
        mandal_or_municipality: nextMandal || '',
        village_or_gp: nextVillage || '',
        uploaded_by_user_id: existing.uploaded_by_user_id,
      },
      { allowUnlocatedByUploader: true },
    );

    const nextStart =
      body.reportingPeriodStart !== undefined
        ? body.reportingPeriodStart || null
        : existing.reporting_period_start;
    const nextEnd =
      body.reportingPeriodEnd !== undefined
        ? body.reportingPeriodEnd || null
        : existing.reporting_period_end;
    if (nextStart && nextEnd && String(nextStart) > String(nextEnd)) {
      throw new BadRequestException(
        'Reporting Period Start cannot be after Reporting Period End.',
      );
    }

    const allowedProc = new Set([
      'uploaded',
      'processing',
      'extraction_completed',
      'review_required',
      'extraction_failed',
    ]);
    const nextProcStatus =
      body.processingStatus && allowedProc.has(body.processingStatus)
        ? body.processingStatus
        : String(existing.processing_status || 'uploaded');

    const nextTitle =
      body.title !== undefined && body.title.trim()
        ? body.title.trim().slice(0, 240)
        : String(existing.title);
    const nextDept =
      body.issuingDepartment !== undefined
        ? body.issuingDepartment || null
        : existing.issuing_department;
    const nextAuth =
      body.issuingAuthority !== undefined
        ? body.issuingAuthority || null
        : existing.issuing_authority;
    const nextSummary =
      body.documentSummary !== undefined
        ? body.documentSummary || null
        : existing.document_summary;
    const nextExtracted =
      body.extractedText !== undefined
        ? body.extractedText || null
        : existing.extracted_text;
    const nextVersion = Number(existing.document_version || 1) + 1;

    const categoryChanged =
      String(existing.target_section || existing.section) !== nextSection ||
      String(existing.target_category || existing.document_category) !==
        nextCategory;
    const prevHistory = Array.isArray(existing.classification_history)
      ? existing.classification_history
      : [];
    const nextHistory = categoryChanged
      ? [
          ...prevHistory,
          {
            action: 'reclassified',
            fromSection: existing.target_section || existing.section,
            fromCategory:
              existing.target_category || existing.document_category,
            toSection: nextSection,
            toCategory: nextCategory,
            changedBy: principal.email,
            at: new Date().toISOString(),
            reason: body.changeSummary || 'Reclassified document category',
          },
        ]
      : prevHistory;

    const explicitParlWide =
      String(resolvedGeo.geographicalScope || '')
        .trim()
        .toLowerCase() ===
      WORKSPACE_FIXED_GEOGRAPHY.entireConstituencyLabel.toLowerCase();
    const nextLocStatus: LocationAssignmentStatus =
      nextAc || nextMandal || nextVillage
        ? 'assigned'
        : explicitParlWide
          ? 'parliamentary_wide'
          : (existing.location_assignment_status as LocationAssignmentStatus) ||
            'unassigned';

    await this.db.query(
      `UPDATE mediasphere.office_data_source_documents
       SET title = $3,
           target_section = $4,
           target_category = $5,
           document_category = $6,
           issuing_department = $7,
           issuing_authority = $8,
           state = $9,
           district = $10,
           parliamentary_constituency = $11,
           assembly_constituency = $12,
           mandal_or_municipality = $13,
           village_or_gp = $14,
           ward_or_secretariat = $15,
           geographical_scope = $16,
           reporting_period_start = $17::date,
           reporting_period_end = $18::date,
           document_summary = $19,
           confidentiality = $20,
           is_confidential = $21,
           extracted_text = $22,
           processing_status = $23,
           document_version = $24,
           classification_status = 'categorized',
           classification_history = $25::jsonb,
           location_assignment_status = $26,
           geo_identifiers = $27::jsonb,
           geo_discrepancy = NULL,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [
        docWs,
        documentId,
        nextTitle,
        nextSection,
        nextCategory,
        nextDocCat,
        nextDept,
        nextAuth,
        resolvedGeo.state,
        resolvedGeo.district,
        resolvedGeo.parliamentaryConstituency,
        nextAc,
        nextMandal,
        nextVillage,
        resolvedGeo.wardOrSecretariat,
        nextLocStatus === 'unassigned' ? null : resolvedGeo.geographicalScope,
        nextStart || null,
        nextEnd || null,
        nextSummary,
        nextConf,
        nextIsConf,
        nextExtracted,
        nextProcStatus,
        nextVersion,
        JSON.stringify(nextHistory),
        nextLocStatus,
        JSON.stringify(resolvedGeo.geoIdentifiers),
      ],
    );

    await this.recordVersionSnapshot({
      workspaceId: docWs,
      entityTable: 'office_data_source_documents',
      recordId: documentId,
      versionNumber: nextVersion,
      snapshot: {
        title: nextTitle,
        targetSection: nextSection,
        targetCategory: nextCategory,
        issuingDepartment: nextDept,
        issuingAuthority: nextAuth,
        assemblyConstituency: nextAc,
        documentSummary: nextSummary,
        processingStatus: nextProcStatus,
      },
      changeSummary: body.changeSummary || 'Updated document details',
      principal,
    });

    await this.recordAudit(
      principal,
      'document.update',
      'office_data_source_documents',
      documentId,
      {
        version: nextVersion,
        changeSummary: body.changeSummary || 'Updated document details',
      },
    );

    return this.getFlexibleDocumentPreview(principal, documentId);
  }

  async replaceFlexibleDocumentFile(
    principal: AuthenticatedPrincipal,
    documentId: string,
    file: UploadedFilePayload | undefined,
    notes?: string,
  ) {
    await this.ensureReady();
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Select a replacement file to upload.');
    }
    const existing = await this.findAuthorizedDocumentRow(
      principal,
      documentId,
    );
    if (Boolean(existing.is_deleted)) {
      throw new BadRequestException(
        'Cannot replace file on a deleted document. Restore it first.',
      );
    }

    const docWs = String(existing.workspace_id);
    const safeName = safeFileName(file.originalname);
    const validated = validateFlexibleUpload(
      file.originalname || safeName,
      file.buffer,
      file.size || file.buffer.length,
    );
    const checksum = sha256Buffer(file.buffer);
    const prevVersion = Number(existing.document_version || 1);
    const nextVersion = prevVersion + 1;

    // Archive existing binary version before overwriting active blob
    const existingBlob = await this.db.query<{ data: Buffer }>(
      `SELECT data FROM mediasphere.office_data_document_blobs WHERE document_id = $1 LIMIT 1`,
      [documentId],
    );
    if (existingBlob.length) {
      await this.db.query(
        `INSERT INTO mediasphere.office_data_document_file_versions (
          id, workspace_id, document_id, version_number, original_filename,
          file_type, mime_type, file_size, file_checksum, extracted_text,
          extraction_status, processing_status, metadata, file_data, uploaded_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15)`,
        [
          randomUUID(),
          docWs,
          documentId,
          prevVersion,
          existing.original_filename,
          existing.file_type,
          existing.mime_type,
          existing.file_size,
          existing.file_checksum,
          existing.extracted_text || null,
          existing.extraction_status || null,
          existing.processing_status || null,
          JSON.stringify(existing.metadata || {}),
          existingBlob[0].data,
          String(existing.uploaded_by || principal.email),
        ],
      );
    }

    const targetSection = (existing.target_section ||
      existing.section ||
      'official_documents') as OfficeSectionId;
    const targetCategory = String(
      existing.target_category ||
        existing.document_category ||
        'supporting_document',
    );
    const extracted = await this.runFlexibleExtractionForFile({
      fileType: validated.fileType,
      mimeType: validated.mimeType,
      filename: safeName,
      buffer: file.buffer,
      targetSection,
      targetCategory,
    });

    await this.db.query(
      `INSERT INTO mediasphere.office_data_document_blobs (document_id, data)
       VALUES ($1, $2)
       ON CONFLICT (document_id) DO UPDATE SET data = EXCLUDED.data, created_at = now()`,
      [documentId, file.buffer],
    );

    await this.db.query(
      `UPDATE mediasphere.office_data_source_documents
       SET original_filename = $3,
           file_type = $4,
           mime_type = $5,
           file_size = $6,
           file_checksum = $7,
           extracted_text = $8,
           extraction_status = $9,
           processing_status = $10,
           extraction_confidence = $11,
           extraction_error = $12,
           metadata = $13::jsonb,
           document_version = $14,
           fingerprint = $15,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [
        docWs,
        documentId,
        safeName,
        validated.fileType,
        validated.mimeType,
        file.buffer.length,
        checksum,
        extracted.extractedText || null,
        extracted.extractionStatus,
        extracted.processingStatus,
        extracted.extractionConfidence,
        extracted.extractionError || null,
        JSON.stringify(extracted.metadata),
        nextVersion,
        checksum.slice(0, 32),
      ],
    );

    await this.recordVersionSnapshot({
      workspaceId: docWs,
      entityTable: 'office_data_source_documents',
      recordId: documentId,
      versionNumber: nextVersion,
      snapshot: {
        originalFilename: safeName,
        fileType: validated.fileType,
        fileSize: file.buffer.length,
        fileChecksum: checksum,
        processingStatus: extracted.processingStatus,
      },
      changeSummary:
        notes?.trim() ||
        `Replaced original file with ${safeName} (v${nextVersion})`,
      principal,
    });

    await this.recordAudit(
      principal,
      'document.replace_file',
      'office_data_source_documents',
      documentId,
      {
        previousFilename: existing.original_filename,
        newFilename: safeName,
        version: nextVersion,
        notes: notes || null,
      },
    );

    return this.getFlexibleDocumentPreview(principal, documentId);
  }

  async softDeleteFlexibleDocument(
    principal: AuthenticatedPrincipal,
    documentId: string,
    reason?: string,
  ) {
    await this.ensureReady();
    const existing = await this.findAuthorizedDocumentRow(
      principal,
      documentId,
    );
    if (Boolean(existing.is_deleted)) {
      return { deleted: true, alreadyDeleted: true, documentId };
    }
    const docWs = String(existing.workspace_id);

    await this.db.query(
      `UPDATE mediasphere.office_data_source_documents
       SET is_deleted = true,
           deleted_at = now(),
           deleted_by = $3,
           deleted_by_user_id = $4,
           delete_reason = $5,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [docWs, documentId, principal.email, principal.id, reason || null],
    );

    // Exclude records derived exclusively from this document from future active views / reports
    const linked = await this.db.query<{
      entity_table: string;
      record_id: string;
    }>(
      `SELECT DISTINCT entity_table, record_id
       FROM mediasphere.office_data_record_sources
       WHERE workspace_id = $1 AND source_document_id = $2`,
      [docWs, documentId],
    );

    for (const ref of linked) {
      if (
        !ALLOWED_TABLES.has(ref.entity_table as EntityTable) ||
        ref.entity_table === 'office_data_source_documents'
      ) {
        continue;
      }
      const otherActive = await this.db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM mediasphere.office_data_record_sources s
         LEFT JOIN mediasphere.office_data_source_documents d ON d.id = s.source_document_id
         WHERE s.workspace_id = $1 AND s.entity_table = $2 AND s.record_id = $3
           AND COALESCE(s.source_document_id, '') <> $4
           AND COALESCE(d.is_deleted, false) = false`,
        [docWs, ref.entity_table, ref.record_id, documentId],
      );
      if (Number(otherActive[0]?.cnt || 0) === 0) {
        const tbl = assertSafeTable(ref.entity_table);
        await this.db.query(
          `UPDATE mediasphere.${tbl}
           SET is_archived = true,
               archived_at = COALESCE(archived_at, now()),
               attributes = COALESCE(attributes, '{}'::jsonb) || jsonb_build_object('deletedByDocumentId', $3::text),
               updated_at = now()
           WHERE workspace_id = $1 AND id = $2 AND is_archived = false`,
          [docWs, ref.record_id, documentId],
        );
      }
    }

    await this.recordAudit(
      principal,
      'document.soft_delete',
      'office_data_source_documents',
      documentId,
      {
        filename: existing.original_filename,
        title: existing.title,
        reason: reason || null,
      },
    );

    return { deleted: true, documentId };
  }

  async restoreFlexibleDocument(
    principal: AuthenticatedPrincipal,
    documentId: string,
    reason?: string,
  ) {
    await this.ensureReady();
    if (!this.canRestoreDocuments(principal)) {
      throw new ForbiddenException(
        'Administrator permission required to restore deleted documents.',
      );
    }
    const existing = await this.findAuthorizedDocumentRow(
      principal,
      documentId,
    );
    const docWs = String(existing.workspace_id);

    await this.db.query(
      `UPDATE mediasphere.office_data_source_documents
       SET is_deleted = false,
           restored_at = now(),
           restored_by = $3,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [docWs, documentId, principal.email],
    );

    // Restore any structured records that were archived exclusively due to deleting this document
    for (const tbl of ALLOWED_TABLES) {
      if (tbl === 'office_data_source_documents') continue;
      await this.db.query(
        `UPDATE mediasphere.${tbl}
         SET is_archived = false,
             archived_at = NULL,
             attributes = attributes - 'deletedByDocumentId',
             updated_at = now()
         WHERE workspace_id = $1 AND is_archived = true
           AND attributes->>'deletedByDocumentId' = $2`,
        [docWs, documentId],
      );
    }

    await this.recordAudit(
      principal,
      'document.restore',
      'office_data_source_documents',
      documentId,
      {
        filename: existing.original_filename,
        title: existing.title,
        reason: reason || null,
      },
    );

    return this.getFlexibleDocumentPreview(principal, documentId);
  }

  async downloadDocumentFileVersion(
    principal: AuthenticatedPrincipal,
    documentId: string,
    versionNumber: number,
  ): Promise<{ filename: string; mimeType: string; data: Buffer }> {
    await this.ensureReady();
    const docRow = await this.findAuthorizedDocumentRow(principal, documentId);
    const docWs = String(docRow.workspace_id);
    if (Number(docRow.document_version || 1) === versionNumber) {
      return this.downloadSourceDocument(principal, documentId);
    }
    const rows = await this.db.query<{
      original_filename: string;
      mime_type: string;
      file_data: Buffer;
    }>(
      `SELECT original_filename, mime_type, file_data
       FROM mediasphere.office_data_document_file_versions
       WHERE workspace_id = $1 AND document_id = $2 AND version_number = $3
       LIMIT 1`,
      [docWs, documentId, versionNumber],
    );
    if (!rows.length) {
      throw new NotFoundException(
        `Document file version ${versionNumber} not found.`,
      );
    }
    return {
      filename: safeFileName(rows[0].original_filename),
      mimeType: rows[0].mime_type || 'application/octet-stream',
      data: rows[0].file_data,
    };
  }

  // -------------------- UPLOAD HISTORY --------------------

  async listUploadHistory(
    principal: AuthenticatedPrincipal,
    params: { page?: number; limit?: number; section?: string },
  ) {
    await this.ensureReady();
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 25));
    const offset = (page - 1) * limit;
    const args: unknown[] = [principal.workspaceId];
    let filterSql = 'b.workspace_id = $1';
    if (params.section) {
      args.push(params.section);
      filterSql += ` AND b.section = $${args.length}`;
    }

    const countRes = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM mediasphere.office_data_upload_batches b WHERE ${filterSql}`,
      args,
    );

    const rows = await this.db.query(
      `SELECT b.id, b.workspace_id, b.section, b.category, b.filename, b.file_type, b.file_size,
              b.file_checksum, b.source_document_id, b.processing_status, b.total_records,
              b.imported_records, b.failed_records, b.duplicate_records, b.conflict_records,
              b.error_message, b.retry_count, b.uploaded_by, b.created_at, b.updated_at,
              (
                SELECT COUNT(*)::int FROM mediasphere.office_data_record_sources s
                WHERE s.workspace_id = b.workspace_id AND s.upload_batch_id = b.id
              ) AS linked_records_count
       FROM mediasphere.office_data_upload_batches b
       WHERE ${filterSql}
       ORDER BY b.created_at DESC
       LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      [...args, limit, offset],
    );

    return {
      total: Number(countRes[0]?.cnt || 0),
      page,
      limit,
      rows,
    };
  }

  async getBatchDetails(principal: AuthenticatedPrincipal, batchId: string) {
    await this.ensureReady();
    const batch = await this.getBatchOrThrow(principal, batchId);
    return {
      ...batch,
      staged_rows: undefined, // keep detail lightweight; use failed_rows & summary
    };
  }

  async exportBatchFailedRows(
    principal: AuthenticatedPrincipal,
    batchId: string,
    format: 'xlsx' | 'csv',
  ) {
    await this.ensureReady();
    const batch = await this.getBatchOrThrow(principal, batchId);
    const failed = (
      Array.isArray(batch.failed_rows) ? batch.failed_rows : []
    ) as Array<{
      rowNumber: number;
      worksheetName: string;
      errors: string[];
      rawRow: Record<string, string>;
    }>;

    const rawKeys = new Set<string>();
    for (const f of failed) {
      Object.keys(f.rawRow || {}).forEach((k) => rawKeys.add(k));
    }
    const columns = [
      { key: 'worksheetName', label: 'Worksheet' },
      { key: 'rowNumber', label: 'Row Number' },
      { key: 'errors', label: 'Validation Errors' },
      ...[...rawKeys].map((k) => ({ key: k, label: k })),
    ];
    const rows = failed.map((f) => ({
      worksheetName: f.worksheetName,
      rowNumber: f.rowNumber,
      errors: (f.errors || []).join('; '),
      ...(f.rawRow || {}),
    }));

    const buffer =
      format === 'csv'
        ? buildRecordsCsvExport({ columns, rows })
        : await buildRecordsExcelExport({
            title: 'Failed Rows',
            columns,
            rows,
          });
    return {
      filename: `${safeFileName(String(batch.filename))}_failed_rows.${format}`,
      mimeType:
        format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer,
    };
  }

  // -------------------- TEMPLATES & EXPORTS --------------------

  async downloadTemplate(section: OfficeSectionId, category: string) {
    return generateCategoryTemplateBuffer(section, category);
  }

  async exportRecords(
    principal: AuthenticatedPrincipal,
    params: OfficeRecordListQuery & {
      format: 'xlsx' | 'csv' | 'pdf';
      columns?: string[];
      selectedIds?: string[];
    },
  ) {
    await this.ensureReady();
    const sectionDef = getSectionOrThrow(params.section);
    const listed = await this.listRecords(principal, {
      ...params,
      page: 1,
      limit: 5000,
    });

    let rows = listed.rows;
    if (params.selectedIds?.length) {
      const idSet = new Set(params.selectedIds);
      rows = rows.filter((r) => idSet.has(String(r.id)));
    }

    const availableCols = [
      { key: 'category', label: 'Category' },
      ...sectionDef.fields.map((f) => ({ key: f.key, label: f.label })),
      { key: 'verificationStatus', label: 'Verification Status' },
      { key: 'createdBy', label: 'Uploaded / Created By' },
      { key: 'verifiedBy', label: 'Verified By' },
      { key: 'updatedAt', label: 'Last Updated' },
    ];
    const selectedCols = params.columns?.length
      ? availableCols.filter((c) => params.columns!.includes(c.key))
      : availableCols.slice(0, 14);

    await this.recordAudit(
      principal,
      'records.export',
      params.section,
      undefined,
      {
        format: params.format,
        rowCount: rows.length,
        category: params.category || 'all',
      },
    );

    const baseName = `office_data_${params.section}_${new Date().toISOString().slice(0, 10)}`;
    if (params.format === 'csv') {
      return {
        filename: `${baseName}.csv`,
        mimeType: 'text/csv; charset=utf-8',
        buffer: buildRecordsCsvExport({ columns: selectedCols, rows }),
      };
    }
    if (params.format === 'pdf') {
      return {
        filename: `${baseName}.pdf`,
        mimeType: 'application/pdf',
        buffer: buildRecordsPdfSummary({
          title: `MP Office Data — ${sectionDef.label}`,
          subtitle: `Workspace: ${principal.workspaceId}${params.assemblyConstituency ? ` | Constituency: ${params.assemblyConstituency}` : ''}`,
          columns: selectedCols,
          rows,
        }),
      };
    }
    return {
      filename: `${baseName}.xlsx`,
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await buildRecordsExcelExport({
        title: sectionDef.label,
        columns: selectedCols,
        rows,
      }),
    };
  }

  // -------------------- FUTURE VERIFIED RETRIEVAL API --------------------

  /**
   * Structured verified-only retrieval interface for future authorized intelligence services.
   * Returns verified, non-archived records with full source traceability, strictly honoring
   * workspace, geographical scope, and confidentiality rules.
   */
  async queryVerifiedKnowledge(
    principal: AuthenticatedPrincipal,
    query: Omit<
      OfficeRecordListQuery,
      'verificationStatus' | 'includeArchived'
    >,
  ) {
    const result = await this.listRecords(principal, {
      ...query,
      verificationStatus: 'verified',
      includeArchived: false,
      limit: Math.min(200, Number(query.limit) || 50),
    });

    const enriched = await Promise.all(
      result.rows.map(async (row) => {
        const sources = await this.db.query(
          `SELECT s.source_type, s.source_authority, s.source_document_id, s.original_filename,
                  s.worksheet_name, s.excel_row_number, s.pdf_page_number, s.created_at,
                  COALESCE(d.is_deleted, false) AS doc_deleted
           FROM mediasphere.office_data_record_sources s
           LEFT JOIN mediasphere.office_data_source_documents d
             ON d.workspace_id = s.workspace_id AND d.id = s.source_document_id
           WHERE s.workspace_id = $1 AND s.entity_table = $2 AND s.record_id = $3
           ORDER BY s.created_at DESC`,
          [principal.workspaceId, row.entityTable, row.id],
        );
        const docLinks = sources.filter((s) => Boolean(s.source_document_id));
        const hasOnlyDeletedSources =
          docLinks.length > 0 && docLinks.every((s) => s.doc_deleted === true);
        if (hasOnlyDeletedSources) return null;
        return {
          ...row,
          sources: sources.filter((s) => s.doc_deleted !== true),
        };
      }),
    );

    const activeEnriched = enriched.filter(Boolean);

    return {
      total: activeEnriched.length,
      page: result.page,
      limit: result.limit,
      rows: activeEnriched,
    };
  }

  // -------------------- INTERNAL DB HELPERS --------------------

  private async getBatchOrThrow(
    principal: AuthenticatedPrincipal,
    batchId: string,
  ): Promise<Record<string, unknown>> {
    const rows = await this.db.query(
      `SELECT * FROM mediasphere.office_data_upload_batches WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [principal.workspaceId, batchId],
    );
    if (!rows.length) {
      throw new NotFoundException('Upload batch not found.');
    }
    return rows[0];
  }

  private async storeBinarySourceDocument(
    principal: AuthenticatedPrincipal,
    params: {
      section: string;
      documentCategory: string;
      title: string;
      filename: string;
      fileType: string;
      mimeType: string;
      fileSize: number;
      checksum: string;
      buffer: Buffer;
      extractedText: string;
      extractionStatus: string;
      extractionConfidence: number;
      defaultLocation?: Record<string, unknown>;
    },
  ): Promise<string> {
    const docId = randomUUID();
    const loc = params.defaultLocation || {};
    await this.db.query(
      `INSERT INTO mediasphere.office_data_source_documents (
        id, workspace_id, section, document_category, title,
        state, district, parliamentary_constituency, assembly_constituency,
        mandal_or_municipality, village_or_gp, extracted_text, extraction_status,
        extraction_confidence, original_filename, file_type, mime_type, file_size,
        file_checksum, confidentiality, is_confidential, verification_status,
        fingerprint, uploaded_by, uploaded_by_user_id
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
        'internal',false,'pending_verification',$20,$21,$22
      )`,
      [
        docId,
        principal.workspaceId,
        params.section,
        params.documentCategory,
        params.title,
        loc.state || null,
        loc.district || null,
        loc.parliamentaryConstituency || null,
        loc.assemblyConstituency || null,
        loc.mandalOrMunicipality || null,
        loc.villageOrGp || null,
        params.extractedText,
        params.extractionStatus,
        params.extractionConfidence,
        params.filename,
        params.fileType,
        params.mimeType,
        params.fileSize,
        params.checksum,
        params.checksum.slice(0, 32),
        principal.email,
        principal.id,
      ],
    );
    await this.db.query(
      `INSERT INTO mediasphere.office_data_document_blobs (document_id, data) VALUES ($1, $2)`,
      [docId, params.buffer],
    );
    return docId;
  }

  private async insertDomainRow(params: {
    table: EntityTable;
    recordId: string;
    workspaceId: string;
    category: string;
    normalized: Record<string, unknown>;
    verificationStatus: VerificationStatus;
    fingerprint: string;
    principal: AuthenticatedPrincipal;
  }): Promise<void> {
    const d = params.normalized;
    const isConf = Boolean(d.isConfidential);
    switch (params.table) {
      case 'office_data_location_profiles':
        await this.db.query(
          `INSERT INTO mediasphere.office_data_location_profiles (
            id, workspace_id, category, official_location_id, state, district,
            parliamentary_constituency, assembly_constituency, mandal_or_municipality,
            village_or_gp, ward, secretariat, habitation, official_geo_code,
            location_aliases, population_count, population_reference_year,
            aggregate_elector_count, facility_name, facility_type, effective_date,
            expiry_date, source_authority, source_reference, remarks,
            verification_status, is_confidential, version, fingerprint,
            created_by, created_by_user_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::text[],
            $16,$17,$18,$19,$20,$21::date,$22::date,$23,$24,$25,$26,$27,1,$28,$29,$30
          )`,
          [
            params.recordId,
            params.workspaceId,
            params.category,
            d.officialLocationId ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.ward ?? null,
            d.secretariat ?? null,
            d.habitation ?? null,
            d.officialGeoCode ?? null,
            Array.isArray(d.locationAliases) ? d.locationAliases : [],
            d.populationCount ?? null,
            d.populationReferenceYear ?? null,
            d.aggregateElectorCount ?? null,
            d.facilityName ?? null,
            d.facilityType ?? null,
            d.effectiveDate ?? null,
            d.expiryDate ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.fingerprint,
            params.principal.email,
            params.principal.id,
          ],
        );
        return;

      case 'office_data_election_records':
        await this.db.query(
          `INSERT INTO mediasphere.office_data_election_records (
            id, workspace_id, category, election_type, election_year, state, district,
            parliamentary_constituency, assembly_constituency, mandal_or_municipality,
            village_or_gp, ward, notification_number, notification_date, effective_date,
            expiry_date, total_electors, votes_polled, winning_candidate, winning_party,
            runner_up_candidate, margin_votes, published_result_summary, source_authority,
            source_reference, remarks, verification_status, is_confidential, version,
            fingerprint, created_by, created_by_user_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::date,$15::date,
            $16::date,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,1,$29,$30,$31
          )`,
          [
            params.recordId,
            params.workspaceId,
            params.category,
            d.electionType ?? null,
            d.electionYear ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.ward ?? null,
            d.notificationNumber ?? null,
            d.notificationDate ?? null,
            d.effectiveDate ?? null,
            d.expiryDate ?? null,
            d.totalElectors ?? null,
            d.votesPolled ?? null,
            d.winningCandidate ?? null,
            d.winningParty ?? null,
            d.runnerUpCandidate ?? null,
            d.marginVotes ?? null,
            d.publishedResultSummary ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.fingerprint,
            params.principal.email,
            params.principal.id,
          ],
        );
        return;

      case 'office_data_people_directory':
        await this.db.query(
          `INSERT INTO mediasphere.office_data_people_directory (
            id, workspace_id, category, person_type, full_name, official_designation,
            department, organization, official_jurisdiction, state, district,
            parliamentary_constituency, assembly_constituency, mandal_or_municipality,
            village_or_gp, ward_or_secretariat, office_phone, official_email,
            term_start_date, term_end_date, appointment_status, existing_directory_ref,
            source_authority, source_reference, last_verified_date, remarks,
            verification_status, is_confidential, version, fingerprint,
            created_by, created_by_user_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
            $19::date,$20::date,$21,$22,$23,$24,$25::date,$26,$27,$28,1,$29,$30,$31
          )`,
          [
            params.recordId,
            params.workspaceId,
            params.category,
            d.personType ?? null,
            d.fullName ?? 'Unnamed',
            d.officialDesignation ?? null,
            d.department ?? null,
            d.organization ?? null,
            d.officialJurisdiction ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.officePhone ?? null,
            d.officialEmail ?? null,
            d.termStartDate ?? null,
            d.termEndDate ?? null,
            d.appointmentStatus ?? 'Current',
            d.existingDirectoryRef ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.lastVerifiedDate ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.fingerprint,
            params.principal.email,
            params.principal.id,
          ],
        );
        return;

      case 'office_data_welfare_financials':
        await this.db.query(
          `INSERT INTO mediasphere.office_data_welfare_financials (
            id, workspace_id, category, scheme_name, scheme_code, scheme_type,
            funding_authority, responsible_department, financial_year,
            reporting_period_start, reporting_period_end, state, district,
            parliamentary_constituency, assembly_constituency, mandal_or_municipality,
            village_or_gp, ward_or_secretariat, aggregate_beneficiary_count,
            sanctioned_amount_inr, released_amount_inr, disbursed_amount_inr,
            expenditure_amount_inr, pending_amount_inr, original_amount_raw,
            original_unit, go_number, sanction_date, source_authority, source_reference,
            last_updated_date, remarks, verification_status, is_confidential,
            version, fingerprint, created_by, created_by_user_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11::date,$12,$13,$14,$15,$16,
            $17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28::date,$29,$30,
            $31::date,$32,$33,$34,1,$35,$36,$37
          )`,
          [
            params.recordId,
            params.workspaceId,
            params.category,
            d.schemeName ?? 'Unspecified Scheme',
            d.schemeCode ?? null,
            d.schemeType ?? null,
            d.fundingAuthority ?? null,
            d.responsibleDepartment ?? null,
            d.financialYear ?? null,
            d.reportingPeriodStart ?? null,
            d.reportingPeriodEnd ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.aggregateBeneficiaryCount ?? null,
            d.sanctionedAmountInr ?? null,
            d.releasedAmountInr ?? null,
            d.disbursedAmountInr ?? null,
            d.expenditureAmountInr ?? null,
            d.pendingAmountInr ?? null,
            d.originalAmountRaw ?? null,
            d.originalUnit ?? null,
            d.goNumber ?? null,
            d.sanctionDate ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.lastUpdatedDate ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.fingerprint,
            params.principal.email,
            params.principal.id,
          ],
        );
        return;

      case 'office_data_development_projects':
        await this.db.query(
          `INSERT INTO mediasphere.office_data_development_projects (
            id, workspace_id, category, official_work_id, project_name, project_category,
            project_description, scheme_name, funding_authority, executing_agency,
            responsible_department, contractor_name, state, district,
            parliamentary_constituency, assembly_constituency, mandal_or_municipality,
            village_or_gp, ward_or_secretariat, geographical_coverage, covered_villages,
            estimated_cost_inr, sanctioned_amount_inr, released_amount_inr, expenditure_inr,
            original_amount_raw, original_unit, physical_progress_pct, financial_progress_pct,
            sanction_date, commencement_date, expected_completion_date, actual_completion_date,
            project_status, pending_approvals, implementation_challenges, inspection_observations,
            documented_mp_role, supporting_correspondence, existing_project_ref,
            source_authority, source_reference, last_verified_date, remarks,
            verification_status, is_confidential, version, fingerprint,
            created_by, created_by_user_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
            $20,$21::jsonb,$22,$23,$24,$25,$26,$27,$28,$29,$30::date,$31::date,
            $32::date,$33::date,$34,$35,$36,$37,$38,$39,$40,$41,$42,$43::date,
            $44,$45,$46,1,$47,$48,$49
          )`,
          [
            params.recordId,
            params.workspaceId,
            params.category,
            d.officialWorkId ?? null,
            d.projectName ?? 'Unnamed Project',
            d.projectCategory ?? null,
            d.projectDescription ?? null,
            d.schemeName ?? null,
            d.fundingAuthority ?? null,
            d.executingAgency ?? null,
            d.responsibleDepartment ?? null,
            d.contractorName ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.geographicalCoverage ?? null,
            JSON.stringify(
              Array.isArray(d.coveredVillages) ? d.coveredVillages : [],
            ),
            d.estimatedCostInr ?? null,
            d.sanctionedAmountInr ?? null,
            d.releasedAmountInr ?? null,
            d.expenditureInr ?? null,
            d.originalAmountRaw ?? null,
            d.originalUnit ?? null,
            d.physicalProgressPct ?? null,
            d.financialProgressPct ?? null,
            d.sanctionDate ?? null,
            d.commencementDate ?? null,
            d.expectedCompletionDate ?? null,
            d.actualCompletionDate ?? null,
            d.projectStatus ?? 'Status unknown',
            d.pendingApprovals ?? null,
            d.implementationChallenges ?? null,
            d.inspectionObservations ?? null,
            d.documentedMpRole ?? null,
            d.supportingCorrespondence ?? null,
            d.existingProjectRef ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.lastVerifiedDate ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.fingerprint,
            params.principal.email,
            params.principal.id,
          ],
        );
        return;

      case 'office_data_activities':
        await this.db.query(
          `INSERT INTO mediasphere.office_data_activities (
            id, workspace_id, category, activity_id, activity_type, programme_title,
            activity_date, activity_time, state, district, parliamentary_constituency,
            assembly_constituency, mandal_or_municipality, village_or_gp, ward_or_secretariat,
            venue, purpose, official_participants, responsible_officer, department,
            meeting_observations, decisions, documented_commitments, required_action,
            assigned_responsibility, deadline, follow_up_date, activity_status, outcome,
            existing_record_type, existing_record_ref, source_authority, source_reference,
            remarks, verification_status, is_confidential, version, fingerprint,
            created_by, created_by_user_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
            $19,$20,$21,$22,$23,$24,$25,$26::date,$27::date,$28,$29,$30,$31,$32,
            $33,$34,$35,$36,1,$37,$38,$39
          )`,
          [
            params.recordId,
            params.workspaceId,
            params.category,
            d.activityId ?? null,
            d.activityType ?? null,
            d.programmeTitle ?? 'Untitled Activity',
            d.activityDate ?? null,
            d.activityTime ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.venue ?? null,
            d.purpose ?? null,
            d.officialParticipants ?? null,
            d.responsibleOfficer ?? null,
            d.department ?? null,
            d.meetingObservations ?? null,
            d.decisions ?? null,
            d.documentedCommitments ?? null,
            d.requiredAction ?? null,
            d.assignedResponsibility ?? null,
            d.deadline ?? null,
            d.followUpDate ?? null,
            d.activityStatus ?? null,
            d.outcome ?? null,
            d.existingRecordType ?? null,
            d.existingRecordRef ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.fingerprint,
            params.principal.email,
            params.principal.id,
          ],
        );
        return;

      case 'office_data_source_documents':
        throw new BadRequestException(
          'Documents must be created via document upload.',
        );
    }
  }

  private async updateDomainRow(params: {
    table: EntityTable;
    recordId: string;
    workspaceId: string;
    normalized: Record<string, unknown>;
    verificationStatus: VerificationStatus;
    fingerprint: string;
    version: number;
    verifiedBy?: string;
  }): Promise<void> {
    const d = params.normalized;
    const isConf = Boolean(d.isConfidential);
    const verifiedClause = params.verifiedBy
      ? `, verified_by = '${params.verifiedBy.replace(/'/g, "''")}', verified_at = now()`
      : '';

    switch (params.table) {
      case 'office_data_location_profiles':
        await this.db.query(
          `UPDATE mediasphere.office_data_location_profiles
           SET official_location_id=$3, state=$4, district=$5, parliamentary_constituency=$6,
               assembly_constituency=$7, mandal_or_municipality=$8, village_or_gp=$9,
               ward=$10, secretariat=$11, habitation=$12, official_geo_code=$13,
               location_aliases=$14::text[], population_count=$15, population_reference_year=$16,
               aggregate_elector_count=$17, facility_name=$18, facility_type=$19,
               effective_date=$20::date, expiry_date=$21::date, source_authority=$22,
               source_reference=$23, remarks=$24, verification_status=$25, is_confidential=$26,
               version=$27, fingerprint=$28, updated_at=now() ${verifiedClause}
           WHERE workspace_id=$1 AND id=$2`,
          [
            params.workspaceId,
            params.recordId,
            d.officialLocationId ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.ward ?? null,
            d.secretariat ?? null,
            d.habitation ?? null,
            d.officialGeoCode ?? null,
            Array.isArray(d.locationAliases) ? d.locationAliases : [],
            d.populationCount ?? null,
            d.populationReferenceYear ?? null,
            d.aggregateElectorCount ?? null,
            d.facilityName ?? null,
            d.facilityType ?? null,
            d.effectiveDate ?? null,
            d.expiryDate ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.version,
            params.fingerprint,
          ],
        );
        return;

      case 'office_data_election_records':
        await this.db.query(
          `UPDATE mediasphere.office_data_election_records
           SET election_type=$3, election_year=$4, state=$5, district=$6,
               parliamentary_constituency=$7, assembly_constituency=$8,
               mandal_or_municipality=$9, village_or_gp=$10, ward=$11,
               notification_number=$12, notification_date=$13::date, effective_date=$14::date,
               expiry_date=$15::date, total_electors=$16, votes_polled=$17,
               winning_candidate=$18, winning_party=$19, runner_up_candidate=$20,
               margin_votes=$21, published_result_summary=$22, source_authority=$23,
               source_reference=$24, remarks=$25, verification_status=$26, is_confidential=$27,
               version=$28, fingerprint=$29, updated_at=now() ${verifiedClause}
           WHERE workspace_id=$1 AND id=$2`,
          [
            params.workspaceId,
            params.recordId,
            d.electionType ?? null,
            d.electionYear ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.ward ?? null,
            d.notificationNumber ?? null,
            d.notificationDate ?? null,
            d.effectiveDate ?? null,
            d.expiryDate ?? null,
            d.totalElectors ?? null,
            d.votesPolled ?? null,
            d.winningCandidate ?? null,
            d.winningParty ?? null,
            d.runnerUpCandidate ?? null,
            d.marginVotes ?? null,
            d.publishedResultSummary ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.version,
            params.fingerprint,
          ],
        );
        return;

      case 'office_data_people_directory':
        await this.db.query(
          `UPDATE mediasphere.office_data_people_directory
           SET person_type=$3, full_name=$4, official_designation=$5, department=$6,
               organization=$7, official_jurisdiction=$8, state=$9, district=$10,
               parliamentary_constituency=$11, assembly_constituency=$12,
               mandal_or_municipality=$13, village_or_gp=$14, ward_or_secretariat=$15,
               office_phone=$16, official_email=$17, term_start_date=$18::date,
               term_end_date=$19::date, appointment_status=$20, existing_directory_ref=$21,
               source_authority=$22, source_reference=$23, last_verified_date=$24::date,
               remarks=$25, verification_status=$26, is_confidential=$27, version=$28,
               fingerprint=$29, updated_at=now() ${verifiedClause}
           WHERE workspace_id=$1 AND id=$2`,
          [
            params.workspaceId,
            params.recordId,
            d.personType ?? null,
            d.fullName ?? 'Unnamed',
            d.officialDesignation ?? null,
            d.department ?? null,
            d.organization ?? null,
            d.officialJurisdiction ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.officePhone ?? null,
            d.officialEmail ?? null,
            d.termStartDate ?? null,
            d.termEndDate ?? null,
            d.appointmentStatus ?? 'Current',
            d.existingDirectoryRef ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.lastVerifiedDate ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.version,
            params.fingerprint,
          ],
        );
        return;

      case 'office_data_welfare_financials':
        await this.db.query(
          `UPDATE mediasphere.office_data_welfare_financials
           SET scheme_name=$3, scheme_code=$4, scheme_type=$5, funding_authority=$6,
               responsible_department=$7, financial_year=$8, reporting_period_start=$9::date,
               reporting_period_end=$10::date, state=$11, district=$12,
               parliamentary_constituency=$13, assembly_constituency=$14,
               mandal_or_municipality=$15, village_or_gp=$16, ward_or_secretariat=$17,
               aggregate_beneficiary_count=$18, sanctioned_amount_inr=$19,
               released_amount_inr=$20, disbursed_amount_inr=$21, expenditure_amount_inr=$22,
               pending_amount_inr=$23, original_amount_raw=$24, original_unit=$25,
               go_number=$26, sanction_date=$27::date, source_authority=$28,
               source_reference=$29, last_updated_date=$30::date, remarks=$31,
               verification_status=$32, is_confidential=$33, version=$34, fingerprint=$35,
               updated_at=now() ${verifiedClause}
           WHERE workspace_id=$1 AND id=$2`,
          [
            params.workspaceId,
            params.recordId,
            d.schemeName ?? 'Unspecified Scheme',
            d.schemeCode ?? null,
            d.schemeType ?? null,
            d.fundingAuthority ?? null,
            d.responsibleDepartment ?? null,
            d.financialYear ?? null,
            d.reportingPeriodStart ?? null,
            d.reportingPeriodEnd ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.aggregateBeneficiaryCount ?? null,
            d.sanctionedAmountInr ?? null,
            d.releasedAmountInr ?? null,
            d.disbursedAmountInr ?? null,
            d.expenditureAmountInr ?? null,
            d.pendingAmountInr ?? null,
            d.originalAmountRaw ?? null,
            d.originalUnit ?? null,
            d.goNumber ?? null,
            d.sanctionDate ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.lastUpdatedDate ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.version,
            params.fingerprint,
          ],
        );
        return;

      case 'office_data_development_projects':
        await this.db.query(
          `UPDATE mediasphere.office_data_development_projects
           SET official_work_id=$3, project_name=$4, project_category=$5, project_description=$6,
               scheme_name=$7, funding_authority=$8, executing_agency=$9,
               responsible_department=$10, contractor_name=$11, state=$12, district=$13,
               parliamentary_constituency=$14, assembly_constituency=$15,
               mandal_or_municipality=$16, village_or_gp=$17, ward_or_secretariat=$18,
               geographical_coverage=$19, covered_villages=$20::jsonb, estimated_cost_inr=$21,
               sanctioned_amount_inr=$22, released_amount_inr=$23, expenditure_inr=$24,
               original_amount_raw=$25, original_unit=$26, physical_progress_pct=$27,
               financial_progress_pct=$28, sanction_date=$29::date, commencement_date=$30::date,
               expected_completion_date=$31::date, actual_completion_date=$32::date,
               project_status=$33, pending_approvals=$34, implementation_challenges=$35,
               inspection_observations=$36, documented_mp_role=$37,
               supporting_correspondence=$38, existing_project_ref=$39, source_authority=$40,
               source_reference=$41, last_verified_date=$42::date, remarks=$43,
               verification_status=$44, is_confidential=$45, version=$46, fingerprint=$47,
               updated_at=now() ${verifiedClause}
           WHERE workspace_id=$1 AND id=$2`,
          [
            params.workspaceId,
            params.recordId,
            d.officialWorkId ?? null,
            d.projectName ?? 'Unnamed Project',
            d.projectCategory ?? null,
            d.projectDescription ?? null,
            d.schemeName ?? null,
            d.fundingAuthority ?? null,
            d.executingAgency ?? null,
            d.responsibleDepartment ?? null,
            d.contractorName ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.geographicalCoverage ?? null,
            JSON.stringify(
              Array.isArray(d.coveredVillages) ? d.coveredVillages : [],
            ),
            d.estimatedCostInr ?? null,
            d.sanctionedAmountInr ?? null,
            d.releasedAmountInr ?? null,
            d.expenditureInr ?? null,
            d.originalAmountRaw ?? null,
            d.originalUnit ?? null,
            d.physicalProgressPct ?? null,
            d.financialProgressPct ?? null,
            d.sanctionDate ?? null,
            d.commencementDate ?? null,
            d.expectedCompletionDate ?? null,
            d.actualCompletionDate ?? null,
            d.projectStatus ?? 'Status unknown',
            d.pendingApprovals ?? null,
            d.implementationChallenges ?? null,
            d.inspectionObservations ?? null,
            d.documentedMpRole ?? null,
            d.supportingCorrespondence ?? null,
            d.existingProjectRef ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.lastVerifiedDate ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.version,
            params.fingerprint,
          ],
        );
        return;

      case 'office_data_activities':
        await this.db.query(
          `UPDATE mediasphere.office_data_activities
           SET activity_id=$3, activity_type=$4, programme_title=$5, activity_date=$6::date,
               activity_time=$7, state=$8, district=$9, parliamentary_constituency=$10,
               assembly_constituency=$11, mandal_or_municipality=$12, village_or_gp=$13,
               ward_or_secretariat=$14, venue=$15, purpose=$16, official_participants=$17,
               responsible_officer=$18, department=$19, meeting_observations=$20,
               decisions=$21, documented_commitments=$22, required_action=$23,
               assigned_responsibility=$24, deadline=$25::date, follow_up_date=$26::date,
               activity_status=$27, outcome=$28, existing_record_type=$29,
               existing_record_ref=$30, source_authority=$31, source_reference=$32,
               remarks=$33, verification_status=$34, is_confidential=$35, version=$36,
               fingerprint=$37, updated_at=now() ${verifiedClause}
           WHERE workspace_id=$1 AND id=$2`,
          [
            params.workspaceId,
            params.recordId,
            d.activityId ?? null,
            d.activityType ?? null,
            d.programmeTitle ?? 'Untitled Activity',
            d.activityDate ?? null,
            d.activityTime ?? null,
            d.state ?? null,
            d.district ?? null,
            d.parliamentaryConstituency ?? null,
            d.assemblyConstituency ?? null,
            d.mandalOrMunicipality ?? null,
            d.villageOrGp ?? null,
            d.wardOrSecretariat ?? null,
            d.venue ?? null,
            d.purpose ?? null,
            d.officialParticipants ?? null,
            d.responsibleOfficer ?? null,
            d.department ?? null,
            d.meetingObservations ?? null,
            d.decisions ?? null,
            d.documentedCommitments ?? null,
            d.requiredAction ?? null,
            d.assignedResponsibility ?? null,
            d.deadline ?? null,
            d.followUpDate ?? null,
            d.activityStatus ?? null,
            d.outcome ?? null,
            d.existingRecordType ?? null,
            d.existingRecordRef ?? null,
            d.sourceAuthority ?? null,
            d.sourceReference ?? null,
            d.remarks ?? null,
            params.verificationStatus,
            isConf,
            params.version,
            params.fingerprint,
          ],
        );
        return;

      case 'office_data_source_documents':
        return;
    }
  }

  private async recordSourceTrace(params: {
    workspaceId: string;
    entityTable: EntityTable;
    recordId: string;
    sourceType: string;
    sourceAuthority: string | null;
    sourceDocumentId: string | null;
    uploadBatchId: string | null;
    originalFilename: string | null;
    worksheetName: string | null;
    excelRowNumber: number | null;
    pdfPageNumber: number | null;
    originalExtractedValue: unknown;
    extractionConfidence: number | null;
    recordedBy: string;
  }) {
    await this.db.query(
      `INSERT INTO mediasphere.office_data_record_sources (
        id, workspace_id, entity_table, record_id, source_type, source_authority,
        source_document_id, upload_batch_id, original_filename, worksheet_name,
        excel_row_number, pdf_page_number, original_extracted_value, extraction_confidence, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15)`,
      [
        randomUUID(),
        params.workspaceId,
        params.entityTable,
        params.recordId,
        params.sourceType,
        params.sourceAuthority || null,
        params.sourceDocumentId,
        params.uploadBatchId,
        params.originalFilename,
        params.worksheetName,
        params.excelRowNumber,
        params.pdfPageNumber,
        params.originalExtractedValue
          ? JSON.stringify(params.originalExtractedValue)
          : null,
        params.extractionConfidence,
        params.recordedBy,
      ],
    );
  }

  private async recordVersionSnapshot(params: {
    workspaceId: string;
    entityTable: EntityTable;
    recordId: string;
    versionNumber: number;
    snapshot: Record<string, unknown>;
    changeSummary: string;
    principal: AuthenticatedPrincipal;
  }) {
    await this.db.query(
      `INSERT INTO mediasphere.office_data_record_versions (
        id, workspace_id, entity_table, record_id, version_number, snapshot,
        change_summary, changed_by, changed_by_user_id
      ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
      [
        randomUUID(),
        params.workspaceId,
        params.entityTable,
        params.recordId,
        params.versionNumber,
        JSON.stringify(params.snapshot),
        params.changeSummary,
        params.principal.email,
        params.principal.id,
      ],
    );
  }

  private async recordVerificationLog(params: {
    workspaceId: string;
    entityTable: EntityTable;
    recordId: string;
    fromStatus: string | null;
    toStatus: string;
    action: string;
    notes?: string;
    principal: AuthenticatedPrincipal;
  }) {
    await this.db.query(
      `INSERT INTO mediasphere.office_data_verification_logs (
        id, workspace_id, entity_table, record_id, from_status, to_status,
        action, notes, actor_name, actor_email, actor_user_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        randomUUID(),
        params.workspaceId,
        params.entityTable,
        params.recordId,
        params.fromStatus,
        params.toStatus,
        params.action,
        params.notes || null,
        params.principal.name,
        params.principal.email,
        params.principal.id,
      ],
    );
  }

  private async createConflictRecord(params: {
    workspaceId: string;
    entityTable: EntityTable;
    recordId: string;
    conflictingFields: unknown;
    existingValues: unknown;
    incomingValues: unknown;
    existingSourceRef: unknown;
    incomingSourceRef: unknown;
  }) {
    await this.db.query(
      `INSERT INTO mediasphere.office_data_conflicts (
        id, workspace_id, entity_table, record_id, conflicting_fields,
        existing_values, incoming_values, existing_source_ref, incoming_source_ref, status
      ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,'open')`,
      [
        randomUUID(),
        params.workspaceId,
        params.entityTable,
        params.recordId,
        JSON.stringify(params.conflictingFields || []),
        JSON.stringify(params.existingValues || {}),
        JSON.stringify(params.incomingValues || {}),
        JSON.stringify(params.existingSourceRef || {}),
        JSON.stringify(params.incomingSourceRef || {}),
      ],
    );
  }

  private async recordAudit(
    principal: AuthenticatedPrincipal,
    action: string,
    entityTable?: string,
    recordId?: string,
    details: Record<string, unknown> = {},
  ) {
    await this.db
      .query(
        `INSERT INTO mediasphere.office_data_audit_logs (
          id, workspace_id, actor_user_id, actor_email, actor_name,
          action, entity_table, record_id, details
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
        [
          randomUUID(),
          principal.workspaceId,
          principal.id,
          principal.email,
          principal.name,
          action,
          entityTable || null,
          recordId || null,
          JSON.stringify(details),
        ],
      )
      .catch(() => undefined);
  }

  // =========================================================================
  // CUSTOM TEMPLATE BUILDER & DYNAMIC RECORDS
  // =========================================================================

  async listCustomTemplates(
    principal: AuthenticatedPrincipal,
    query: { section?: string; includeArchived?: boolean } = {},
  ) {
    await this.ensureReady();
    const params: unknown[] = [principal.workspaceId];
    const where: string[] = ['t.workspace_id = $1'];
    if (!query.includeArchived) {
      where.push('t.is_archived = false');
    }
    if (query.section) {
      params.push(query.section);
      where.push(`t.section = $${params.length}`);
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.*, v.fields
       FROM mediasphere.office_data_custom_templates t
       LEFT JOIN mediasphere.office_data_custom_template_versions v
         ON v.template_id = t.id AND v.version_number = t.current_version
       WHERE ${where.join(' AND ')}
       ORDER BY t.updated_at DESC`,
      params,
    );
    return {
      items: rows.map((r) => ({
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        name: String(r.name),
        description: String(r.description || ''),
        section: String(r.section),
        targetModule: r.target_module ? String(r.target_module) : null,
        category: r.category ? String(r.category) : null,
        currentVersion: Number(r.current_version || 1),
        isArchived: Boolean(r.is_archived),
        archivedAt: r.archived_at
          ? new Date(String(r.archived_at)).toISOString()
          : null,
        createdBy: String(r.created_by),
        updatedBy: r.updated_by ? String(r.updated_by) : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        updatedAt: new Date(String(r.updated_at)).toISOString(),
        fields: Array.isArray(r.fields)
          ? (r.fields as CustomTemplateFieldDef[])
          : [],
      })),
    };
  }

  async getCustomTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
  ) {
    await this.ensureReady();
    const tplRows = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM mediasphere.office_data_custom_templates WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [principal.workspaceId, templateId],
    );
    if (!tplRows.length) {
      throw new NotFoundException('Custom template not found.');
    }
    const r = tplRows[0];
    const verRows = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM mediasphere.office_data_custom_template_versions
       WHERE workspace_id = $1 AND template_id = $2
       ORDER BY version_number DESC`,
      [principal.workspaceId, templateId],
    );
    const versions = verRows.map((v) => ({
      id: String(v.id),
      versionNumber: Number(v.version_number),
      name: String(v.name),
      description: String(v.description || ''),
      section: String(v.section),
      targetModule: v.target_module ? String(v.target_module) : null,
      fields: Array.isArray(v.fields)
        ? (v.fields as CustomTemplateFieldDef[])
        : [],
      changeSummary: String(v.change_summary || ''),
      createdBy: String(v.created_by),
      createdAt: new Date(String(v.created_at)).toISOString(),
    }));
    const current =
      versions.find(
        (v) => v.versionNumber === Number(r.current_version || 1),
      ) || versions[0];
    return {
      template: {
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        name: String(r.name),
        description: String(r.description || ''),
        section: String(r.section),
        targetModule: r.target_module ? String(r.target_module) : null,
        category: r.category ? String(r.category) : null,
        currentVersion: Number(r.current_version || 1),
        isArchived: Boolean(r.is_archived),
        createdBy: String(r.created_by),
        updatedBy: r.updated_by ? String(r.updated_by) : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        updatedAt: new Date(String(r.updated_at)).toISOString(),
        fields: current?.fields || [],
      },
      versions,
    };
  }

  async createCustomTemplate(
    principal: AuthenticatedPrincipal,
    body: {
      name: string;
      description?: string;
      section: string;
      targetModule?: string | null;
      category?: string | null;
      fields: CustomTemplateInputField[];
    },
  ) {
    await this.ensureReady();
    const name = String(body.name || '').trim();
    if (!name) throw new BadRequestException('Template name is required.');
    const section = String(body.section || '').trim() || 'official_documents';
    const targetModule = body.targetModule
      ? String(body.targetModule).trim()
      : null;
    const fields = normalizeCustomTemplateFields(body.fields || []);
    const templateId = randomUUID();
    const versionId = randomUUID();

    await this.db.query(
      `INSERT INTO mediasphere.office_data_custom_templates (
        id, workspace_id, name, description, section, target_module, category,
        current_version, created_by, created_by_user_id, updated_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$9,$8)`,
      [
        templateId,
        principal.workspaceId,
        name.slice(0, 120),
        String(body.description || '')
          .trim()
          .slice(0, 500),
        section,
        targetModule,
        body.category ? String(body.category).trim() : null,
        principal.email,
        principal.id,
      ],
    );

    await this.db.query(
      `INSERT INTO mediasphere.office_data_custom_template_versions (
        id, workspace_id, template_id, version_number, name, description, section,
        target_module, fields, change_summary, created_by, created_by_user_id
      ) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)`,
      [
        versionId,
        principal.workspaceId,
        templateId,
        name.slice(0, 120),
        String(body.description || '')
          .trim()
          .slice(0, 500),
        section,
        targetModule,
        JSON.stringify(fields),
        'Initial template version',
        principal.email,
        principal.id,
      ],
    );

    await this.recordAudit(
      principal,
      'custom_template.created',
      'office_data_custom_templates',
      templateId,
      { name, section, targetModule, fieldCount: fields.length },
    );

    return this.getCustomTemplate(principal, templateId);
  }

  async updateCustomTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
    body: {
      name?: string;
      description?: string;
      section?: string;
      targetModule?: string | null;
      category?: string | null;
      fields?: CustomTemplateInputField[];
      changeSummary?: string;
    },
  ) {
    await this.ensureReady();
    const current = await this.getCustomTemplate(principal, templateId);
    const tpl = current.template;

    const nextName =
      body.name !== undefined ? String(body.name).trim() : tpl.name;
    if (!nextName) throw new BadRequestException('Template name is required.');
    const nextDesc =
      body.description !== undefined
        ? String(body.description).trim().slice(0, 500)
        : tpl.description;
    const nextSection =
      body.section !== undefined ? String(body.section).trim() : tpl.section;
    const nextTarget =
      body.targetModule !== undefined
        ? body.targetModule
          ? String(body.targetModule).trim()
          : null
        : tpl.targetModule;
    const nextCategory =
      body.category !== undefined
        ? body.category
          ? String(body.category).trim()
          : null
        : tpl.category;
    const nextFields =
      body.fields !== undefined
        ? normalizeCustomTemplateFields(body.fields)
        : tpl.fields;
    const nextVersion = tpl.currentVersion + 1;

    await this.db.query(
      `UPDATE mediasphere.office_data_custom_templates
       SET name=$3, description=$4, section=$5, target_module=$6, category=$7,
           current_version=$8, updated_by=$9, updated_at=now()
       WHERE workspace_id=$1 AND id=$2`,
      [
        principal.workspaceId,
        templateId,
        nextName.slice(0, 120),
        nextDesc,
        nextSection,
        nextTarget,
        nextCategory,
        nextVersion,
        principal.email,
      ],
    );

    await this.db.query(
      `INSERT INTO mediasphere.office_data_custom_template_versions (
        id, workspace_id, template_id, version_number, name, description, section,
        target_module, fields, change_summary, created_by, created_by_user_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)`,
      [
        randomUUID(),
        principal.workspaceId,
        templateId,
        nextVersion,
        nextName.slice(0, 120),
        nextDesc,
        nextSection,
        nextTarget,
        JSON.stringify(nextFields),
        String(body.changeSummary || `Updated to version ${nextVersion}`).slice(
          0,
          300,
        ),
        principal.email,
        principal.id,
      ],
    );

    await this.recordAudit(
      principal,
      'custom_template.updated',
      'office_data_custom_templates',
      templateId,
      { name: nextName, version: nextVersion },
    );

    return this.getCustomTemplate(principal, templateId);
  }

  async duplicateCustomTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
  ) {
    const existing = await this.getCustomTemplate(principal, templateId);
    const tpl = existing.template;
    return this.createCustomTemplate(principal, {
      name: `${tpl.name} (Copy)`,
      description: tpl.description,
      section: tpl.section,
      targetModule: tpl.targetModule,
      category: tpl.category,
      fields: tpl.fields,
    });
  }

  async archiveCustomTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
    archive = true,
  ) {
    await this.ensureReady();
    await this.getCustomTemplate(principal, templateId);
    await this.db.query(
      `UPDATE mediasphere.office_data_custom_templates
       SET is_archived=$3, archived_at=CASE WHEN $3 THEN now() ELSE NULL END,
           updated_by=$4, updated_at=now()
       WHERE workspace_id=$1 AND id=$2`,
      [principal.workspaceId, templateId, archive, principal.email],
    );
    await this.recordAudit(
      principal,
      archive ? 'custom_template.archived' : 'custom_template.restored',
      'office_data_custom_templates',
      templateId,
    );
    return { id: templateId, isArchived: archive };
  }

  async downloadCustomTemplateXlsx(
    principal: AuthenticatedPrincipal,
    templateId: string,
    versionNumber?: number,
  ) {
    const data = await this.getCustomTemplate(principal, templateId);
    const ver = versionNumber
      ? data.versions.find((v) => v.versionNumber === versionNumber)
      : data.versions[0];
    if (!ver) throw new NotFoundException('Template version not found.');
    return generateCustomTemplateWorkbook({
      name: ver.name,
      description: ver.description,
      section: ver.section,
      versionNumber: ver.versionNumber,
      fields: ver.fields,
    });
  }

  async listCustomRecords(
    principal: AuthenticatedPrincipal,
    query: {
      templateId?: string;
      section?: string;
      q?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      includeArchived?: boolean;
      page?: number;
      limit?: number;
    } = {},
  ) {
    await this.ensureReady();
    const params: unknown[] = [principal.workspaceId];
    const where: string[] = ['r.workspace_id = $1'];
    if (!query.includeArchived) where.push('r.is_archived = false');
    if (query.templateId) {
      params.push(query.templateId);
      where.push(`r.template_id = $${params.length}`);
    }
    if (query.section) {
      params.push(query.section);
      where.push(`r.section = $${params.length}`);
    }
    if (query.assemblyConstituency) {
      params.push(query.assemblyConstituency);
      where.push(
        `lower(COALESCE(r.assembly_constituency,'')) = lower($${params.length})`,
      );
    }
    if (query.mandalOrMunicipality) {
      params.push(query.mandalOrMunicipality);
      where.push(
        `lower(COALESCE(r.mandal_or_municipality,'')) = lower($${params.length})`,
      );
    }
    if (query.villageOrGp) {
      params.push(query.villageOrGp);
      where.push(
        `lower(COALESCE(r.village_or_gp,'')) = lower($${params.length})`,
      );
    }
    if (!hasPermission(principal, 'office_data.confidential')) {
      where.push('r.is_confidential = false');
    }
    if (query.q) {
      params.push(`%${query.q.trim()}%`);
      where.push(
        `(r.values::text ILIKE $${params.length} OR COALESCE(t.name,'') ILIKE $${params.length})`,
      );
    }

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.*, t.name AS template_name, v.fields AS version_fields
       FROM mediasphere.office_data_custom_records r
       JOIN mediasphere.office_data_custom_templates t ON t.id = r.template_id
       LEFT JOIN mediasphere.office_data_custom_template_versions v
         ON v.template_id = r.template_id AND v.version_number = r.template_version
       WHERE ${where.join(' AND ')}
       ORDER BY r.created_at DESC`,
      params,
    );

    const hierarchy = getDefaultLocationHierarchy();
    const filtered = rows.filter((r) => {
      if (principal.locationScope.mode === 'workspace') return true;
      return recordMatchesLocationScope(
        principal.locationScope,
        {
          assemblyConstituency: r.assembly_constituency,
          mandal: r.mandal_or_municipality,
          village: r.village_or_gp,
        },
        hierarchy,
      );
    });

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const start = (page - 1) * limit;
    const sliced = filtered.slice(start, start + limit).map((r) => ({
      id: String(r.id),
      templateId: String(r.template_id),
      templateName: String(r.template_name || ''),
      templateVersion: Number(r.template_version || 1),
      section: String(r.section),
      targetModule: r.target_module ? String(r.target_module) : null,
      canonicalRecordId: r.canonical_record_id
        ? String(r.canonical_record_id)
        : null,
      values: (r.values || {}) as Record<string, unknown>,
      fields: Array.isArray(r.version_fields) ? r.version_fields : [],
      state: r.state ?? null,
      district: r.district ?? null,
      parliamentaryConstituency: r.parliamentary_constituency ?? null,
      assemblyConstituency: r.assembly_constituency ?? null,
      mandalOrMunicipality: r.mandal_or_municipality ?? null,
      villageOrGp: r.village_or_gp ?? null,
      wardOrSecretariat: r.ward_or_secretariat ?? null,
      sourceDocumentId: r.source_document_id
        ? String(r.source_document_id)
        : null,
      verificationStatus: String(
        r.verification_status || 'pending_verification',
      ),
      isConfidential: Boolean(r.is_confidential),
      isArchived: Boolean(r.is_archived),
      createdBy: String(r.created_by),
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    }));

    return {
      items: sliced,
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  async createCustomRecord(
    principal: AuthenticatedPrincipal,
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
  ) {
    await this.ensureReady();
    const { template } = await this.getCustomTemplate(
      principal,
      body.templateId,
    );
    const { values, errors } = validateCustomRecordValues(
      template.fields,
      body.values || {},
    );
    if (errors.length > 0) {
      throw new BadRequestException(errors.join(' '));
    }

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const resolvedGeo = resolveAndValidateWorkspaceGeography(body, hierarchy, {
      requireExplicitScope: true,
      requireStrictCascade: Boolean(
        (body as { strictGeo?: boolean }).strictGeo,
      ),
    });

    const recordId = randomUUID();
    let canonicalRecordId: string | null = null;

    if (
      template.targetModule &&
      [
        'grievances',
        'projects',
        'events',
        'followups',
        'schedules',
        'visits',
        'birthdays',
      ].includes(template.targetModule)
    ) {
      const mapped: Record<string, unknown> = {
        state: resolvedGeo.state,
        district: resolvedGeo.district,
        parliamentaryConstituency: resolvedGeo.parliamentaryConstituency,
        assemblyConstituency: resolvedGeo.assemblyConstituency || '',
        mandal: resolvedGeo.mandalOrMunicipality || '',
        village: resolvedGeo.villageOrGp || '',
      };
      for (const f of template.fields) {
        const val = values[f.fieldKey];
        if (val !== undefined) {
          if (f.mappedCanonicalField) {
            mapped[f.mappedCanonicalField] = val;
          }
          mapped[f.label] = val;
        }
      }
      const imported = await this.importToExistingModule(principal, {
        targetModule: template.targetModule as
          | 'grievances'
          | 'projects'
          | 'events'
          | 'followups'
          | 'schedules'
          | 'visits'
          | 'birthdays',
        rows: [mapped],
        sourceDocumentId: body.sourceDocumentId,
        customMetadata: {
          customTemplateId: template.id,
          customTemplateVersion: template.currentVersion,
          customValues: values,
        },
      });
      if (
        imported.failed.length > 0 &&
        imported.imported === 0 &&
        imported.duplicates === 0
      ) {
        throw new BadRequestException(imported.failed[0].reason);
      }
      canonicalRecordId = imported.createdIds[0] || null;
    }

    await this.db.query(
      `INSERT INTO mediasphere.office_data_custom_records (
        id, workspace_id, template_id, template_version, section, target_module,
        canonical_record_id, values, state, district, parliamentary_constituency,
        assembly_constituency, mandal_or_municipality, village_or_gp, ward_or_secretariat,
        geo_identifiers, source_document_id, is_confidential, created_by, created_by_user_id, updated_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19,$20,$19)`,
      [
        recordId,
        principal.workspaceId,
        template.id,
        template.currentVersion,
        template.section,
        template.targetModule,
        canonicalRecordId,
        JSON.stringify(values),
        resolvedGeo.state,
        resolvedGeo.district,
        resolvedGeo.parliamentaryConstituency,
        resolvedGeo.assemblyConstituency,
        resolvedGeo.mandalOrMunicipality,
        resolvedGeo.villageOrGp,
        resolvedGeo.wardOrSecretariat,
        JSON.stringify(resolvedGeo.geoIdentifiers),
        body.sourceDocumentId || null,
        Boolean(body.isConfidential),
        principal.email,
        principal.id,
      ],
    );

    await this.recordAudit(
      principal,
      'custom_record.created',
      'office_data_custom_records',
      recordId,
      {
        templateId: template.id,
        templateVersion: template.currentVersion,
        canonicalRecordId,
      },
    );

    return {
      id: recordId,
      templateId: template.id,
      templateVersion: template.currentVersion,
      canonicalRecordId,
      values,
    };
  }

  async updateCustomRecord(
    principal: AuthenticatedPrincipal,
    recordId: string,
    body: {
      values: Record<string, unknown>;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
    },
  ) {
    await this.ensureReady();
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.*, v.fields AS version_fields
       FROM mediasphere.office_data_custom_records r
       LEFT JOIN mediasphere.office_data_custom_template_versions v
         ON v.template_id = r.template_id AND v.version_number = r.template_version
       WHERE r.workspace_id = $1 AND r.id = $2 LIMIT 1`,
      [principal.workspaceId, recordId],
    );
    if (!rows.length) throw new NotFoundException('Custom record not found.');
    const existing = rows[0];
    const fields = Array.isArray(existing.version_fields)
      ? (existing.version_fields as CustomTemplateFieldDef[])
      : [];
    const mergedRaw = {
      ...((existing.values || {}) as Record<string, unknown>),
      ...(body.values || {}),
    };
    const { values, errors } = validateCustomRecordValues(fields, mergedRaw);
    if (errors.length > 0) throw new BadRequestException(errors.join(' '));

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const resolvedGeo = resolveAndValidateWorkspaceGeography(
      {
        state: existing.state as string | null,
        district: existing.district as string | null,
        parliamentaryConstituency: existing.parliamentary_constituency as
          string | null,
        assemblyConstituency:
          body.assemblyConstituency !== undefined
            ? body.assemblyConstituency
            : (existing.assembly_constituency as string | null),
        mandalOrMunicipality:
          body.mandalOrMunicipality !== undefined
            ? body.mandalOrMunicipality
            : (existing.mandal_or_municipality as string | null),
        villageOrGp:
          body.villageOrGp !== undefined
            ? body.villageOrGp
            : (existing.village_or_gp as string | null),
        wardOrSecretariat: existing.ward_or_secretariat as string | null,
      },
      hierarchy,
    );

    await this.db.query(
      `UPDATE mediasphere.office_data_custom_records
       SET values=$3::jsonb,
           state=$4,
           district=$5,
           parliamentary_constituency=$6,
           assembly_constituency=$7,
           mandal_or_municipality=$8,
           village_or_gp=$9,
           updated_by=$10, updated_at=now()
       WHERE workspace_id=$1 AND id=$2`,
      [
        principal.workspaceId,
        recordId,
        JSON.stringify(values),
        resolvedGeo.state,
        resolvedGeo.district,
        resolvedGeo.parliamentaryConstituency,
        resolvedGeo.assemblyConstituency,
        resolvedGeo.mandalOrMunicipality,
        resolvedGeo.villageOrGp,
        principal.email,
      ],
    );
    await this.recordAudit(
      principal,
      'custom_record.updated',
      'office_data_custom_records',
      recordId,
    );
    return { id: recordId, values };
  }

  async archiveCustomRecord(
    principal: AuthenticatedPrincipal,
    recordId: string,
    archive = true,
  ) {
    await this.ensureReady();
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE mediasphere.office_data_custom_records
       SET is_archived=$3, archived_at=CASE WHEN $3 THEN now() ELSE NULL END,
           updated_by=$4, updated_at=now()
       WHERE workspace_id=$1 AND id=$2 RETURNING id`,
      [principal.workspaceId, recordId, archive, principal.email],
    );
    if (!res.length) throw new NotFoundException('Custom record not found.');
    await this.recordAudit(
      principal,
      archive ? 'custom_record.archived' : 'custom_record.restored',
      'office_data_custom_records',
      recordId,
    );
    return { id: recordId, isArchived: archive };
  }

  // =========================================================================
  // EXISTING MODULE IMPORTS (CANONICAL jv_records & birthday_contacts)
  // =========================================================================

  async importToExistingModule(
    principal: AuthenticatedPrincipal,
    body: {
      targetModule:
        | 'grievances'
        | 'projects'
        | 'events'
        | 'followups'
        | 'schedules'
        | 'visits'
        | 'birthdays';
      rows: Array<Record<string, unknown>>;
      sourceDocumentId?: string;
      customMetadata?: Record<string, unknown>;
    },
  ): Promise<{
    targetModule: string;
    total: number;
    imported: number;
    duplicates: number;
    conflicts: number;
    createdIds: string[];
    failed: Array<{ row: number; reason: string }>;
  }> {
    await this.ensureReady();
    const target = body.targetModule;
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length) {
      throw new BadRequestException('No rows provided to import.');
    }

    const pick = (row: Record<string, unknown>, keys: string[]): string => {
      for (const [k, v] of Object.entries(row)) {
        const norm = k.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (keys.some((want) => norm === want || norm.includes(want))) {
          const s = String(v ?? '').trim();
          if (s) return s;
        }
      }
      return '';
    };

    const createdIds: string[] = [];
    const failed: Array<{ row: number; reason: string }> = [];
    let imported = 0;
    let duplicates = 0;
    let conflicts = 0;
    const now = new Date().toISOString();

    if (target === 'birthdays') {
      const coll = this.db.collection('birthday_contacts');
      const existing = await coll.find({}).toArray();
      const seenPhones = new Set(existing.map((c) => String(c.phone || '')));
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const name = pick(row, ['name', 'fullname', 'contactname']);
        const phoneRaw = pick(row, [
          'phone',
          'whatsapp',
          'mobile',
          'contactnumber',
          'number',
        ]);
        if (!name || !phoneRaw) {
          failed.push({
            row: i + 1,
            reason: 'Name and WhatsApp/phone number are required.',
          });
          continue;
        }
        let phone = '';
        try {
          phone = normalizeContactPhone(phoneRaw);
        } catch (err) {
          failed.push({
            row: i + 1,
            reason:
              err instanceof Error ? err.message : 'Invalid phone number.',
          });
          continue;
        }
        if (seenPhones.has(phone)) {
          duplicates += 1;
          continue;
        }
        const bdayRaw = pick(row, ['birthday', 'dob', 'birthdate', 'date']);
        let birthday = '';
        let birthYear: number | null = null;
        if (bdayRaw) {
          try {
            const parsed = parseBirthday(bdayRaw);
            birthday = parsed.birthday;
            birthYear = parsed.birthYear;
          } catch (err) {
            failed.push({
              row: i + 1,
              reason:
                err instanceof Error ? err.message : 'Invalid birthday format.',
            });
            continue;
          }
        }
        const lang = pick(row, ['language', 'lang'])
          .toLowerCase()
          .startsWith('te')
          ? 'te'
          : 'en';
        const ins = await coll.insertOne({
          name: name.slice(0, 80),
          phone,
          birthday,
          birthYear,
          place: pick(row, [
            'place',
            'village',
            'mandal',
            'constituency',
          ]).slice(0, 120),
          designation: pick(row, ['designation', 'role', 'title']).slice(
            0,
            120,
          ),
          notes: pick(row, ['notes', 'remarks']).slice(0, 500),
          language: lang,
          createdAt: now,
          lastWish: null,
          lastInboundAt: null,
          allowReplies: false,
          role: 'user',
          isArchived: false,
          sourceDocumentId: body.sourceDocumentId || null,
        });
        seenPhones.add(phone);
        createdIds.push(String(ins.insertedId));
        imported += 1;
      }
      await this.recordAudit(
        principal,
        'module_import.birthdays',
        'birthday_contacts',
        undefined,
        {
          imported,
          duplicates,
          failed: failed.length,
          sourceDocumentId: body.sourceDocumentId || null,
        },
      );
      return {
        targetModule: target,
        total: rows.length,
        imported,
        duplicates,
        conflicts,
        createdIds,
        failed,
      };
    }

    const coll = this.db.collection('jv_records');
    const existingRows = await coll
      .find({ section: target })
      .toArray()
      .catch(() => []);
    const wsExisting = existingRows.filter(
      (r) => String(r.workspaceId || 'default') === principal.workspaceId,
    );

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const title = pick(row, [
        'title',
        'projectname',
        'workname',
        'subject',
        'fullname',
        'name',
        'purpose',
      ]);
      const fullName =
        pick(row, ['fullname', 'applicantname', 'beneficiaryname', 'name']) ||
        title;
      const village = pick(row, ['village', 'villageorgp', 'place']);
      const mandal = pick(row, ['mandal', 'mandalormunicipality']);
      const assemblyConstituency = pick(row, [
        'assemblyconstituency',
        'assembly',
        'constituency',
      ]);
      const srNumber = pick(row, [
        'srnumber',
        'serial',
        'sno',
        'workid',
        'officialworkid',
      ]);
      const detail = pick(row, [
        'detail',
        'issuedetail',
        'description',
        'remarks',
        'actiontobetaken',
      ]);
      const place = pick(row, ['place', 'venue']) || village || mandal;
      const visitDate =
        normalizeOfficeDate(
          pick(row, ['visitdate', 'date', 'dateofvisit', 'sanctiondate']),
        ).value || now.slice(0, 10);
      const visitTime = pick(row, ['visittime', 'time']);
      const status =
        pick(row, ['resolutionstatus', 'projectstatus', 'status']) || 'Pending';

      if (!title && !fullName) {
        failed.push({ row: i + 1, reason: 'Title or name is required.' });
        continue;
      }

      if (target === 'grievances') {
        const dup = wsExisting.find(
          (r) =>
            (srNumber && String(r.srNumber || '').trim() === srNumber) ||
            (String(r.fullName || '')
              .trim()
              .toLowerCase() === fullName.toLowerCase() &&
              String(r.village || '')
                .trim()
                .toLowerCase() === village.toLowerCase() &&
              String(r.title || '')
                .trim()
                .toLowerCase() === (title || fullName).toLowerCase()),
        );
        if (dup) {
          duplicates += 1;
          continue;
        }
      } else if (target === 'projects') {
        const dup = wsExisting.find(
          (r) =>
            String(r.title || '')
              .trim()
              .toLowerCase() === (title || fullName).toLowerCase() &&
            String(r.village || '')
              .trim()
              .toLowerCase() === village.toLowerCase(),
        );
        if (dup) {
          const incomingAmount = pick(row, [
            'sanctionedamount',
            'sanctionedamountinr',
            'amount',
            'estimatedcost',
          ]);
          const existingAmount = String(dup.sanctionedAmount || '');
          if (
            incomingAmount &&
            existingAmount &&
            incomingAmount !== existingAmount
          ) {
            conflicts += 1;
            failed.push({
              row: i + 1,
              reason: `Financial conflict on existing project "${title}": existing=${existingAmount}, incoming=${incomingAmount}. Resolve manually without overwriting.`,
            });
          } else {
            duplicates += 1;
          }
          continue;
        }
      } else if (target === 'schedules' || target === 'visits') {
        const dup = wsExisting.find(
          (r) =>
            String(r.visitDate || '').slice(0, 10) === visitDate &&
            String(r.place || '')
              .trim()
              .toLowerCase() === place.toLowerCase() &&
            String(r.title || '')
              .trim()
              .toLowerCase() === (title || fullName).toLowerCase(),
        );
        if (dup) {
          duplicates += 1;
          continue;
        }
      }

      const categoryVal = pick(row, [
        'category',
        'categories',
        'benefitkind',
        'scheme',
        'schemename',
      ]);
      const doc: Record<string, unknown> = {
        section: target,
        workspaceId: principal.workspaceId,
        title: (title || fullName).slice(0, 200),
        detail: detail.slice(0, 2000),
        status,
        createdAt: now,
        createdBy: principal.email,
        createdByUserId: principal.id,
        fullName: fullName.slice(0, 120),
        srNumber: srNumber.slice(0, 40),
        contactNumber: pick(row, ['contactnumber', 'phone', 'mobile']).slice(
          0,
          20,
        ),
        address: pick(row, ['address']).slice(0, 300),
        email: pick(row, ['email']).slice(0, 120),
        village: village.slice(0, 80),
        mandal: mandal.slice(0, 80),
        division: (
          pick(row, ['division', 'district']) ||
          WORKSPACE_FIXED_GEOGRAPHY.district
        ).slice(0, 80),
        state: WORKSPACE_FIXED_GEOGRAPHY.state,
        parliamentaryConstituency:
          WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
        assemblyConstituency: assemblyConstituency.slice(0, 80),
        followUpDepartment: pick(row, [
          'department',
          'followupdepartment',
          'responsibledepartment',
        ]).slice(0, 120),
        assignedOfficer: pick(row, [
          'assignedofficer',
          'executingagency',
          'officer',
        ]).slice(0, 120),
        assignedOfficerPhone: pick(row, [
          'assignedofficerphone',
          'officerphone',
        ]).slice(0, 40),
        sanctionedAmount: pick(row, [
          'sanctionedamount',
          'sanctionedamountinr',
          'amount',
        ]),
        expenditure: pick(row, ['expenditure', 'expenditureinr', 'spent']),
        fundingSource: pick(row, [
          'fundingauthority',
          'fundingsource',
          'scheme',
        ]),
        deadline:
          normalizeOfficeDate(pick(row, ['deadline', 'expectedcompletiondate']))
            .value || '',
        place: place.slice(0, 120),
        visitDate,
        visitTime: visitTime.slice(0, 40),
        categories: categoryVal ? [categoryVal] : [],
        sourceDocumentId: body.sourceDocumentId || null,
        extraMetadata: {
          ...row,
          ...(body.customMetadata || {}),
        },
        ...(target === 'grievances' || target === 'projects'
          ? {
              progressToken: randomBytes(9).toString('hex'),
              progressStages: defaultStages(),
              progressUpdatedAt: now,
            }
          : {}),
      };

      const ins = await coll.insertOne(doc);
      wsExisting.push({ ...doc, _id: ins.insertedId });
      createdIds.push(String(ins.insertedId));
      imported += 1;
    }

    await this.recordAudit(
      principal,
      `module_import.${target}`,
      'jv_records',
      undefined,
      {
        imported,
        duplicates,
        conflicts,
        failed: failed.length,
        sourceDocumentId: body.sourceDocumentId || null,
      },
    );

    return {
      targetModule: target,
      total: rows.length,
      imported,
      duplicates,
      conflicts,
      createdIds,
      failed,
    };
  }

  async getConsolidatedOverview(principal: AuthenticatedPrincipal) {
    await this.ensureReady();
    const ws = principal.workspaceId;
    const [
      locCount,
      peopleCount,
      welfareAgg,
      devProjRows,
      actCount,
      docCount,
      customTplCount,
    ] = await Promise.all([
      this.db
        .query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM mediasphere.office_data_location_profiles WHERE workspace_id=$1 AND is_archived=false`,
          [ws],
        )
        .catch(() => [{ cnt: 0 }]),
      this.db
        .query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM mediasphere.office_data_people_directory WHERE workspace_id=$1 AND is_archived=false`,
          [ws],
        )
        .catch(() => [{ cnt: 0 }]),
      this.db
        .query<{
          cnt: number;
          beneficiaries: string;
          sanctioned: string;
          released: string;
          expenditure: string;
        }>(
          `SELECT count(*)::int AS cnt,
                COALESCE(SUM(aggregate_beneficiary_count), 0)::text AS beneficiaries,
                COALESCE(SUM(sanctioned_amount_inr), 0)::text AS sanctioned,
                COALESCE(SUM(released_amount_inr), 0)::text AS released,
                COALESCE(SUM(expenditure_amount_inr), 0)::text AS expenditure
         FROM mediasphere.office_data_welfare_financials
         WHERE workspace_id=$1 AND is_archived=false`,
          [ws],
        )
        .catch(() => [
          {
            cnt: 0,
            beneficiaries: '0',
            sanctioned: '0',
            released: '0',
            expenditure: '0',
          },
        ]),
      this.db
        .query<{
          cnt: number;
          sanctioned: string;
          expenditure: string;
        }>(
          `SELECT count(*)::int AS cnt,
                COALESCE(SUM(sanctioned_amount_inr), 0)::text AS sanctioned,
                COALESCE(SUM(expenditure_inr), 0)::text AS expenditure
         FROM mediasphere.office_data_development_projects
         WHERE workspace_id=$1 AND is_archived=false`,
          [ws],
        )
        .catch(() => [{ cnt: 0, sanctioned: '0', expenditure: '0' }]),
      this.db
        .query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM mediasphere.office_data_activities WHERE workspace_id=$1 AND is_archived=false`,
          [ws],
        )
        .catch(() => [{ cnt: 0 }]),
      this.db
        .query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM mediasphere.office_data_source_documents WHERE workspace_id=$1 AND COALESCE(is_deleted,false)=false AND is_archived=false`,
          [ws],
        )
        .catch(() => [{ cnt: 0 }]),
      this.db
        .query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM mediasphere.office_data_custom_templates WHERE workspace_id=$1 AND is_archived=false`,
          [ws],
        )
        .catch(() => [{ cnt: 0 }]),
    ]);

    return {
      locationProfiles: Number(locCount[0]?.cnt || 0),
      representativesAndOfficials: Number(peopleCount[0]?.cnt || 0),
      welfareRecords: Number(welfareAgg[0]?.cnt || 0),
      welfareBeneficiaries: Number(welfareAgg[0]?.beneficiaries || 0),
      welfareSanctionedInr: Number(welfareAgg[0]?.sanctioned || 0),
      welfareReleasedInr: Number(welfareAgg[0]?.released || 0),
      welfareExpenditureInr: Number(welfareAgg[0]?.expenditure || 0),
      developmentProjects: Number(devProjRows[0]?.cnt || 0),
      projectsSanctionedInr: Number(devProjRows[0]?.sanctioned || 0),
      projectsExpenditureInr: Number(devProjRows[0]?.expenditure || 0),
      officeActivities: Number(actCount[0]?.cnt || 0),
      activeDocuments: Number(docCount[0]?.cnt || 0),
      customTemplates: Number(customTplCount[0]?.cnt || 0),
    };
  }

  async getUploadsOverview(principal: AuthenticatedPrincipal) {
    await this.ensureReady();
    const ws = principal.workspaceId;
    const canConf = hasPermission(principal, 'office_data.confidential');
    const confClause = canConf
      ? ''
      : 'AND COALESCE(is_confidential, false) = false';

    const [docStatsRows, sectionDocRows, summary, customRecRows, tplRows] =
      await Promise.all([
        this.db
          .query<{
            cls_status: string;
            proc_status: string;
            cnt: string;
          }>(
            `SELECT COALESCE(classification_status, 'categorized') AS cls_status,
                    COALESCE(processing_status, 'uploaded') AS proc_status,
                    COUNT(*)::text AS cnt
             FROM mediasphere.office_data_source_documents
             WHERE workspace_id = $1 AND COALESCE(is_deleted, false) = false AND is_archived = false ${confClause}
             GROUP BY 1, 2`,
            [ws],
          )
          .catch(() => []),
        this.db
          .query<{ sec: string; cnt: string }>(
            `SELECT COALESCE(target_section, section) AS sec, COUNT(*)::text AS cnt
             FROM mediasphere.office_data_source_documents
             WHERE workspace_id = $1 AND COALESCE(is_deleted, false) = false AND is_archived = false
               AND COALESCE(classification_status, 'categorized') = 'categorized' ${confClause}
             GROUP BY 1`,
            [ws],
          )
          .catch(() => []),
        this.getSectionSummary(principal),
        this.db
          .query<{ sec: string; cnt: string }>(
            `SELECT section AS sec, COUNT(*)::text AS cnt
             FROM mediasphere.office_data_custom_records
             WHERE workspace_id = $1 AND is_archived = false
             GROUP BY 1`,
            [ws],
          )
          .catch(() => []),
        this.db
          .query<{ sec: string; cnt: string }>(
            `SELECT section AS sec, COUNT(*)::text AS cnt
             FROM mediasphere.office_data_custom_templates
             WHERE workspace_id = $1 AND is_archived = false
             GROUP BY 1`,
            [ws],
          )
          .catch(() => []),
      ]);

    let awaitingReviewCount = 0;
    let uncategorizedCount = 0;
    let categorySuggestedCount = 0;
    let reviewRequiredCount = 0;
    let organizedDocumentsCount = 0;
    let extractionFailedCount = 0;

    for (const r of docStatsRows) {
      const n = Number(r.cnt) || 0;
      if (r.proc_status === 'extraction_failed') extractionFailedCount += n;
      if (r.cls_status === 'categorized') {
        organizedDocumentsCount += n;
      } else {
        awaitingReviewCount += n;
        if (r.cls_status === 'uncategorized') uncategorizedCount += n;
        if (r.cls_status === 'category_suggested') categorySuggestedCount += n;
        if (r.cls_status === 'review_required') reviewRequiredCount += n;
      }
    }

    const bySection: Record<
      string,
      {
        documents: number;
        records: number;
        verified: number;
        customRecords: number;
        templates: number;
      }
    > = {};
    for (const sec of OFFICE_DATA_SECTIONS) {
      const sSum = summary.sections[sec.id] || { total: 0, verified: 0 };
      bySection[sec.id] = {
        documents: 0,
        records: sSum.total,
        verified: sSum.verified,
        customRecords: 0,
        templates: 0,
      };
    }
    for (const r of sectionDocRows) {
      if (bySection[r.sec]) bySection[r.sec].documents += Number(r.cnt) || 0;
    }
    for (const r of customRecRows) {
      if (bySection[r.sec])
        bySection[r.sec].customRecords += Number(r.cnt) || 0;
    }
    for (const r of tplRows) {
      if (bySection[r.sec]) bySection[r.sec].templates += Number(r.cnt) || 0;
    }

    const savedRecordsCount = Object.values(bySection).reduce(
      (sum, item) => sum + item.records + item.customRecords,
      0,
    );

    return {
      awaitingReviewCount,
      uncategorizedCount,
      categorySuggestedCount,
      reviewRequiredCount,
      organizedDocumentsCount,
      extractionFailedCount,
      savedRecordsCount,
      totalDocumentsCount: awaitingReviewCount + organizedDocumentsCount,
      openConflicts: summary.openConflicts,
      uploadBatches: summary.uploadBatches,
      bySection,
    };
  }

  async reviewDocument(
    principal: AuthenticatedPrincipal,
    documentId: string,
    body: {
      action?: 'confirm' | 'reclassify' | 'leave_uncategorized' | 'archive';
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
  ) {
    await this.ensureReady();
    const existing = await this.findAuthorizedDocumentRow(
      principal,
      documentId,
    );
    if (Boolean(existing.is_deleted)) {
      throw new BadRequestException('Cannot review a deleted document.');
    }

    const action = body.action || 'confirm';
    const docWs = String(existing.workspace_id);

    if (action === 'archive') {
      await this.db.query(
        `UPDATE mediasphere.office_data_source_documents
         SET is_archived = true, archived_at = now(), updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [docWs, documentId],
      );
      await this.recordAudit(
        principal,
        'document.archived_in_review',
        'office_data_source_documents',
        documentId,
        { notes: body.notes || null },
      );
      return { documentId, archived: true };
    }

    const nextSection = (body.targetSection ||
      existing.suggested_section ||
      existing.target_section ||
      'official_documents') as OfficeSectionId;
    getSectionOrThrow(nextSection);
    const fallbackCat = getSectionOrThrow(nextSection).categories[0].id;
    const rawCat =
      body.targetCategory ||
      (nextSection === existing.suggested_section
        ? (existing.suggested_category as string | null)
        : null) ||
      (nextSection === existing.target_section
        ? (existing.target_category as string | null)
        : null) ||
      fallbackCat;
    const nextCategory = getCategoryOrThrow(nextSection, rawCat).id;

    const hierarchy = await this.getHierarchy(principal.workspaceId);
    const explicitParlWide =
      body.locationAssignmentStatus === 'parliamentary_wide';
    const explicitUnassigned = body.locationAssignmentStatus === 'unassigned';

    const geoInput = explicitUnassigned
      ? {
          assemblyConstituency: null,
          mandalOrMunicipality: null,
          villageOrGp: null,
          geographicalScope: null,
        }
      : {
          state: WORKSPACE_FIXED_GEOGRAPHY.state,
          district: WORKSPACE_FIXED_GEOGRAPHY.district,
          parliamentaryConstituency:
            WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
          assemblyConstituency:
            body.assemblyConstituency !== undefined
              ? body.assemblyConstituency
              : explicitParlWide
                ? null
                : (existing.assembly_constituency as string | null),
          mandalOrMunicipality:
            body.mandalOrMunicipality !== undefined
              ? body.mandalOrMunicipality
              : explicitParlWide
                ? null
                : (existing.mandal_or_municipality as string | null),
          villageOrGp:
            body.villageOrGp !== undefined
              ? body.villageOrGp
              : explicitParlWide
                ? null
                : (existing.village_or_gp as string | null),
          geographicalScope: explicitParlWide
            ? WORKSPACE_FIXED_GEOGRAPHY.entireConstituencyLabel
            : undefined,
        };

    const resolvedGeo = resolveAndValidateWorkspaceGeography(
      geoInput,
      hierarchy,
    );
    const nextLocStatus: LocationAssignmentStatus = explicitUnassigned
      ? 'unassigned'
      : resolvedGeo.assemblyConstituency ||
          resolvedGeo.mandalOrMunicipality ||
          resolvedGeo.villageOrGp
        ? 'assigned'
        : explicitParlWide
          ? 'parliamentary_wide'
          : (existing.location_assignment_status as LocationAssignmentStatus) ||
            'unassigned';

    if (
      (action === 'confirm' || action === 'reclassify') &&
      nextLocStatus === 'unassigned'
    ) {
      throw new BadRequestException(
        'Please confirm a valid geographical scope (specific location or Entire Parliamentary Constituency) before approving.',
      );
    }

    const nextClassStatus: ClassificationStatus =
      action === 'leave_uncategorized' ? 'uncategorized' : 'categorized';
    const nextVersion = Number(existing.document_version || 1) + 1;
    const prevHistory = Array.isArray(existing.classification_history)
      ? existing.classification_history
      : [];
    const nextHistory = [
      ...prevHistory,
      {
        action,
        fromSection: existing.target_section || existing.section,
        fromCategory: existing.target_category || existing.document_category,
        toSection: nextSection,
        toCategory: nextCategory,
        locationAssignmentStatus: nextLocStatus,
        changedBy: principal.email,
        at: new Date().toISOString(),
        notes: body.notes || null,
      },
    ];

    await this.db.query(
      `UPDATE mediasphere.office_data_source_documents
       SET target_section = $3,
           target_category = $4,
           document_category = CASE WHEN $3 = 'official_documents' THEN $4 ELSE COALESCE(document_category, 'supporting_document') END,
           title = COALESCE(NULLIF($5, ''), title),
           issuing_department = COALESCE($6, issuing_department),
           issuing_authority = COALESCE($7, issuing_authority),
           state = $8,
           district = $9,
           parliamentary_constituency = $10,
           assembly_constituency = $11,
           mandal_or_municipality = $12,
           village_or_gp = $13,
           geographical_scope = $14,
           location_assignment_status = $15,
           classification_status = $16,
           classification_history = $17::jsonb,
           document_version = $18,
           geo_identifiers = $19::jsonb,
           geo_discrepancy = CASE WHEN $16 = 'categorized' THEN NULL ELSE geo_discrepancy END,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [
        docWs,
        documentId,
        nextSection,
        nextCategory,
        (body.title || '').trim(),
        body.issuingDepartment ?? null,
        body.issuingAuthority ?? null,
        resolvedGeo.state,
        resolvedGeo.district,
        resolvedGeo.parliamentaryConstituency,
        resolvedGeo.assemblyConstituency,
        resolvedGeo.mandalOrMunicipality,
        resolvedGeo.villageOrGp,
        nextLocStatus === 'unassigned'
          ? null
          : nextLocStatus === 'parliamentary_wide'
            ? WORKSPACE_FIXED_GEOGRAPHY.entireConstituencyLabel
            : resolvedGeo.geographicalScope,
        nextLocStatus,
        nextClassStatus,
        JSON.stringify(nextHistory),
        nextVersion,
        JSON.stringify(resolvedGeo.geoIdentifiers),
      ],
    );

    if (Array.isArray(body.linkGroups)) {
      for (const grp of body.linkGroups) {
        getSectionOrThrow(grp.section);
        await this.db.query(
          `INSERT INTO mediasphere.office_data_document_links (
             id, workspace_id, document_id, section, category, target_module, worksheet_name, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT DO NOTHING`,
          [
            randomUUID(),
            docWs,
            documentId,
            grp.section,
            grp.category || null,
            grp.targetModule || null,
            grp.worksheetName || null,
            'Linked during mixed-document review',
            principal.email,
          ],
        );
      }
    }

    await this.recordAudit(
      principal,
      'document.reviewed',
      'office_data_source_documents',
      documentId,
      {
        action,
        targetSection: nextSection,
        targetCategory: nextCategory,
        locationAssignmentStatus: nextLocStatus,
      },
    );

    return this.getFlexibleDocumentPreview(principal, documentId);
  }

  async bulkReviewDocuments(
    principal: AuthenticatedPrincipal,
    body: {
      documentIds: string[];
      action:
        'assign_category' | 'assign_location' | 'confirm_suggested' | 'archive';
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      locationAssignmentStatus?: LocationAssignmentStatus;
      notes?: string;
    },
  ) {
    await this.ensureReady();
    const ids = [...new Set((body.documentIds || []).filter(Boolean))];
    if (!ids.length) {
      throw new BadRequestException('Select at least one document.');
    }

    const updated: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];

    for (const id of ids) {
      try {
        if (body.action === 'archive') {
          await this.reviewDocument(principal, id, {
            action: 'archive',
            notes: body.notes,
          });
        } else if (body.action === 'confirm_suggested') {
          await this.reviewDocument(principal, id, {
            action: 'confirm',
            notes: body.notes,
          });
        } else if (body.action === 'assign_category') {
          if (!body.targetSection) {
            throw new BadRequestException('targetSection is required.');
          }
          await this.reviewDocument(principal, id, {
            action: 'reclassify',
            targetSection: body.targetSection,
            targetCategory: body.targetCategory,
            notes: body.notes,
          });
        } else if (body.action === 'assign_location') {
          await this.reviewDocument(principal, id, {
            action: 'confirm',
            assemblyConstituency: body.assemblyConstituency,
            mandalOrMunicipality: body.mandalOrMunicipality,
            villageOrGp: body.villageOrGp,
            locationAssignmentStatus: body.locationAssignmentStatus,
            notes: body.notes,
          });
        }
        updated.push(id);
      } catch (err) {
        failed.push({
          id,
          error: err instanceof Error ? err.message : 'Bulk action failed',
        });
      }
    }

    return { updatedCount: updated.length, updatedIds: updated, failed };
  }

  async createDocumentLink(
    principal: AuthenticatedPrincipal,
    documentId: string,
    body: {
      section: OfficeSectionId;
      category?: string;
      targetModule?: string | null;
      recordId?: string | null;
      worksheetName?: string | null;
      notes?: string | null;
    },
  ) {
    await this.ensureReady();
    const doc = await this.findAuthorizedDocumentRow(principal, documentId);
    getSectionOrThrow(body.section);
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO mediasphere.office_data_document_links (
         id, workspace_id, document_id, section, category, target_module, record_id, worksheet_name, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT DO NOTHING`,
      [
        id,
        String(doc.workspace_id),
        documentId,
        body.section,
        body.category || null,
        body.targetModule || null,
        body.recordId || null,
        body.worksheetName || null,
        body.notes || null,
        principal.email,
      ],
    );
    await this.recordAudit(
      principal,
      'document.linked',
      'office_data_source_documents',
      documentId,
      body,
    );
    return this.getFlexibleDocumentPreview(principal, documentId);
  }
}
