import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DatabaseService } from '../database/database.service';
import { IamAuthGuard } from '../iam/iam.guard';
import { IamService } from '../iam/iam.service';
import {
  ALL_MP_OPERATIONAL_PERMISSIONS,
  ALL_WORKSPACE_OWNER_PERMISSIONS,
  DEFAULT_DEPARTMENT_SCOPE,
  DEFAULT_LOCATION_SCOPE,
  RETIRED_ROLE_IDS,
  SYSTEM_ROLE_MAP,
} from '../iam/iam.constants';
import type { AuthenticatedPrincipal } from '../iam/iam.policy';
import { OfficeDataController } from './office-data.controller';
import { OfficeDataExtractorService } from './office-data.extractor';
import { OfficeDataService } from './office-data.service';
import {
  extractFlexibleSpreadsheet,
  normalizeMonetaryValue,
  normalizeOfficeDate,
  parseSpreadsheetBuffer,
  sanitizeExportCell,
  suggestColumnMapping,
  validateDocumentUpload,
  validateFlexibleUpload,
  validateSpreadsheetUpload,
} from './office-data.parsers';
import {
  buildRecordsCsvExport,
  buildRecordsPdfSummary,
  generateCategoryTemplateBuffer,
} from './office-data.templates';

function makePrincipal(
  overrides: Partial<AuthenticatedPrincipal> = {},
): AuthenticatedPrincipal {
  return {
    id: 'user-1',
    email: 'mp@example.com',
    name: 'MP User',
    role: 'mp',
    roleName: 'MP / Workspace Owner',
    workspaceId: 'ws-alpha',
    status: 'active',
    accessExpiresAt: null,
    mustChangePassword: false,
    temporaryPasswordExpiresAt: null,
    passwordChangedAt: null,
    onboardingCompleted: true,
    firstLoginStatus: 'Onboarding Completed',
    credentialDeliveryStatus: 'delivered',
    credentialEmailSentAt: null,
    credentialEmailProviderId: null,
    credentialDeliveryError: null,
    permissionVersion: 1,
    sessionId: 'sess-1',
    rolePermissions: [...ALL_WORKSPACE_OWNER_PERMISSIONS],
    permissionGrants: [],
    permissionDenials: [],
    effectivePermissions: [...ALL_WORKSPACE_OWNER_PERMISSIONS],
    locationScope: { ...DEFAULT_LOCATION_SCOPE },
    departmentScope: { ...DEFAULT_DEPARTMENT_SCOPE },
    recordScope: 'all',
    isProtectedOwner: true,
    isSuperAdmin: false,
    ...overrides,
  };
}

/**
 * Lightweight in-memory SQL mock tailored to OfficeDataService queries so controller/service
 * authorization, conflict detection, batch staging, idempotent retry, and exports run deterministically.
 */
function createOfficeSqlMock() {
  const tables = new Map<string, Array<Record<string, unknown>>>();
  const table = (name: string) => {
    const clean = name.replace(/^mediasphere\./, '');
    if (!tables.has(clean)) tables.set(clean, []);
    return tables.get(clean)!;
  };

  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (s.startsWith('CREATE ') || s.startsWith('ALTER ')) return [];

    const geoOnlyUpdate =
      /^UPDATE mediasphere\.(office_data_[a-z_]+) SET geo_identifiers = \$2::jsonb WHERE id = \$1/.exec(
        s,
      );
    if (geoOnlyUpdate) {
      const targetRow = table(geoOnlyUpdate[1]).find((r) => r.id === params[0]);
      if (targetRow) {
        targetRow.geo_identifiers = JSON.parse(String(params[1] || '{}'));
      }
      return [];
    }

    if (s.includes('FROM mediasphere.office_data_migrations')) {
      return table('office_data_migrations');
    }
    if (s.startsWith('INSERT INTO mediasphere.office_data_migrations')) {
      table('office_data_migrations').push({
        version: params[0],
        name: params[1],
        applied_at: new Date(),
      });
      return [];
    }

    // Document blobs
    if (s.startsWith('INSERT INTO mediasphere.office_data_document_blobs')) {
      table('office_data_document_blobs').push({
        document_id: params[0],
        data: params[1],
      });
      return [];
    }
    if (s.includes('FROM mediasphere.office_data_document_blobs')) {
      if (s.includes('JOIN mediasphere.office_data_source_documents')) {
        const doc = table('office_data_source_documents').find(
          (d) => d.workspace_id === params[0] && d.id === params[1],
        );
        if (!doc) return [];
        const blob = table('office_data_document_blobs').find(
          (b) => b.document_id === doc.id,
        );
        return blob ? [blob] : [];
      }
      return table('office_data_document_blobs').filter(
        (b) => b.document_id === params[0],
      );
    }

    // Source documents
    if (s.startsWith('INSERT INTO mediasphere.office_data_source_documents')) {
      const isSimple = s.includes("'internal',false,'pending_verification'");
      if (isSimple) {
        table('office_data_source_documents').push({
          id: params[0],
          workspace_id: params[1],
          section: params[2],
          document_category: params[3],
          title: params[4],
          state: params[5],
          district: params[6],
          parliamentary_constituency: params[7],
          assembly_constituency: params[8],
          mandal_or_municipality: params[9],
          village_or_gp: params[10],
          extracted_text: params[11],
          extraction_status: params[12],
          extraction_confidence: params[13],
          original_filename: params[14],
          file_type: params[15],
          mime_type: params[16],
          file_size: params[17],
          file_checksum: params[18],
          confidentiality: 'internal',
          is_confidential: false,
          verification_status: 'pending_verification',
          is_archived: false,
          fingerprint: params[19],
          uploaded_by: params[20],
          uploaded_by_user_id: params[21],
          document_version: 1,
          created_at: new Date(),
          updated_at: new Date(),
          uploaded_at: new Date(),
        });
      } else if (s.includes('reporting_period_start')) {
        table('office_data_source_documents').push({
          id: params[0],
          workspace_id: params[1],
          section: 'official_documents',
          document_category: params[2],
          target_section: params[3],
          target_category: params[4],
          title: params[5],
          reference_number: params[6],
          issuing_authority: params[7],
          issuing_department: params[8],
          document_date: params[9],
          state: params[10],
          district: params[11],
          parliamentary_constituency: params[12],
          assembly_constituency: params[13],
          mandal_or_municipality: params[14],
          village_or_gp: params[15],
          ward_or_secretariat: params[16],
          geographical_scope: params[17],
          reporting_period_start: params[18],
          reporting_period_end: params[19],
          document_summary: params[20],
          extracted_text: params[21],
          extraction_status: params[22],
          processing_status: params[23],
          extraction_confidence: params[24],
          extraction_error: params[25],
          original_filename: params[26],
          file_type: params[27],
          mime_type: params[28],
          file_size: params[29],
          file_checksum: params[30],
          document_version: 1,
          confidentiality: params[31],
          is_confidential: params[32],
          verification_status: 'pending_verification',
          is_archived: false,
          is_deleted: false,
          fingerprint: params[33],
          uploaded_by: params[34],
          uploaded_by_user_id: params[35],
          metadata: JSON.parse(String(params[36] || '{}')),
          classification_status: params[37] || null,
          suggested_section: params[38] || null,
          suggested_category: params[39] || null,
          suggested_subcategory: params[40] || null,
          suggested_target_module: params[41] || null,
          suggested_location: params[42]
            ? JSON.parse(String(params[42]))
            : null,
          suggested_reporting_period: params[43] || null,
          suggested_source_authority: params[44] || null,
          classification_confidence: params[45] ?? null,
          classification_reason: params[46] || null,
          detected_groups: params[47] ? JSON.parse(String(params[47])) : [],
          classification_history: params[48]
            ? JSON.parse(String(params[48]))
            : [],
          location_assignment_status: params[49] || null,
          geo_identifiers: params[50] ? JSON.parse(String(params[50])) : null,
          geo_discrepancy: params[51] ? JSON.parse(String(params[51])) : null,
          created_at: new Date(),
          updated_at: new Date(),
          uploaded_at: new Date(),
        });
      } else {
        table('office_data_source_documents').push({
          id: params[0],
          workspace_id: params[1],
          section: 'official_documents',
          document_category: params[2],
          target_section: params[3],
          target_category: params[4],
          title: params[5],
          reference_number: params[6],
          issuing_authority: params[7],
          issuing_department: params[8],
          document_date: params[9],
          sender: params[10],
          official_recipient: params[11],
          subject: params[12],
          state: params[13],
          district: params[14],
          parliamentary_constituency: params[15],
          assembly_constituency: params[16],
          mandal_or_municipality: params[17],
          village_or_gp: params[18],
          ward_or_secretariat: params[19],
          geographical_scope: params[20],
          related_reference: params[21],
          document_summary: params[22],
          extracted_text: params[23],
          extraction_status: params[24],
          processing_status: params[25],
          extraction_confidence: params[26],
          extraction_error: params[27],
          original_filename: params[28],
          file_type: params[29],
          mime_type: params[30],
          file_size: params[31],
          file_checksum: params[32],
          source_url: params[33],
          document_version: 1,
          confidentiality: params[34],
          is_confidential: params[35],
          verification_status: 'pending_verification',
          is_archived: false,
          is_deleted: false,
          fingerprint: params[36],
          uploaded_by: params[37],
          uploaded_by_user_id: params[38],
          metadata: JSON.parse(String(params[39] || '{}')),
          created_at: new Date(),
          updated_at: new Date(),
          uploaded_at: new Date(),
        });
      }
      return [];
    }

    if (s.startsWith('INSERT INTO mediasphere.office_data_processing_jobs')) {
      const exists = table('office_data_processing_jobs').some(
        (j) =>
          j.document_id === params[2] && j.job_type === 'extract_and_classify',
      );
      if (!exists) {
        table('office_data_processing_jobs').push({
          id: params[0],
          workspace_id: params[1],
          document_id: params[2],
          job_type: 'extract_and_classify',
          status: params[3] || 'queued',
          attempts: params[4] ?? 0,
          max_attempts: 3,
          priority: params[5] ?? 100,
          payload: JSON.parse(String(params[6] || '{}')),
          locked_at: null,
          last_error: null,
          created_at: new Date(),
          updated_at: new Date(),
        });
      }
      return [];
    }
    if (
      s.startsWith(
        'UPDATE mediasphere.office_data_processing_jobs j SET status =',
      )
    ) {
      const nowMs = Date.now();
      const next = table('office_data_processing_jobs').find(
        (j) =>
          j.status === 'queued' ||
          (j.status === 'processing' &&
            j.locked_at instanceof Date &&
            nowMs - j.locked_at.getTime() > 3 * 60 * 1000),
      );
      if (!next) return [];
      next.status = 'processing';
      next.worker_id = params[0];
      next.locked_at = new Date();
      next.attempts = Number(next.attempts || 0) + 1;
      next.updated_at = new Date();
      return [next];
    }
    if (
      s.startsWith(
        'UPDATE mediasphere.office_data_processing_jobs SET status =',
      )
    ) {
      const job = table('office_data_processing_jobs').find(
        (j) => j.id === params[0],
      );
      if (job) {
        if (s.includes("SET status = 'completed'")) {
          job.status = 'completed';
          job.completed_at = new Date();
          job.locked_at = null;
          job.last_error = null;
        } else if (s.includes("SET status = 'failed'")) {
          job.status = 'failed';
          job.last_error = params[1];
          job.locked_at = null;
        } else if (s.includes("SET status = 'queued'")) {
          job.status = 'queued';
          job.last_error = params[1];
          job.locked_at = null;
        }
        job.updated_at = new Date();
      }
      return [];
    }

    if (s.startsWith('UPDATE mediasphere.office_data_source_documents')) {
      const row = table('office_data_source_documents').find((d) =>
        s.includes('WHERE id = $1 AND workspace_id = $26')
          ? d.id === params[0] && d.workspace_id === params[25]
          : d.workspace_id === params[0] && d.id === params[1],
      );
      if (row) {
        if (s.includes('SET target_section = CASE')) {
          if (params[10] === true) {
            row.target_section = params[11] || row.target_section;
            row.target_category = params[12] || row.target_category;
          }
          row.issuing_authority = row.issuing_authority ?? params[1];
          row.issuing_department = row.issuing_department ?? params[2];
          row.extracted_text = params[4];
          row.extraction_status = params[5];
          row.processing_status = params[6];
          row.extraction_confidence = params[7];
          row.extraction_error = params[8];
          row.metadata = JSON.parse(String(params[9] || '{}'));
          row.classification_status = params[13];
          row.suggested_section = params[14];
          row.suggested_category = params[15];
          row.suggested_subcategory = params[16];
          row.suggested_target_module = params[17];
          row.suggested_location = JSON.parse(String(params[18] || '{}'));
          row.suggested_reporting_period = params[19];
          row.suggested_source_authority = params[20];
          row.classification_confidence = params[21];
          row.classification_reason = params[22];
          row.detected_groups = JSON.parse(String(params[23] || '[]'));
          if (params[24]) row.geo_discrepancy = JSON.parse(String(params[24]));
        } else if (s.includes('SET target_section = $3')) {
          row.target_section = params[2];
          row.target_category = params[3];
          row.title = params[4] || row.title;
          row.state = params[7];
          row.district = params[8];
          row.parliamentary_constituency = params[9];
          row.assembly_constituency = params[10];
          row.mandal_or_municipality = params[11];
          row.village_or_gp = params[12];
          row.geographical_scope = params[13];
          row.location_assignment_status = params[14];
          row.classification_status = params[15];
          row.classification_history = JSON.parse(String(params[16] || '[]'));
          row.document_version = params[17];
          row.geo_identifiers = JSON.parse(String(params[18] || '{}'));
          if (params[15] === 'categorized') row.geo_discrepancy = null;
        }
        row.updated_at = new Date();
      }
      return [];
    }

    // Upload batches
    if (s.startsWith('INSERT INTO mediasphere.office_data_upload_batches')) {
      table('office_data_upload_batches').push({
        id: params[0],
        workspace_id: params[1],
        section: params[2],
        category: params[3],
        filename: params[4],
        file_type: params[5],
        file_size: params[6],
        file_checksum: params[7],
        source_document_id: params[8],
        processing_status: 'staged',
        total_records: params[9],
        imported_records: 0,
        failed_records: 0,
        duplicate_records: 0,
        conflict_records: 0,
        column_mapping: JSON.parse(String(params[10] || '{}')),
        default_location: JSON.parse(String(params[11] || '{}')),
        staged_rows: JSON.parse(String(params[12] || '[]')),
        failed_rows: [],
        retry_count: 0,
        uploaded_by: params[13],
        uploaded_by_user_id: params[14],
        created_at: new Date(),
        updated_at: new Date(),
      });
      return [];
    }
    if (s.startsWith('UPDATE mediasphere.office_data_upload_batches')) {
      const batch = table('office_data_upload_batches').find(
        (b) => b.workspace_id === params[0] && b.id === params[1],
      );
      if (!batch) return [];
      if (s.includes("processing_status = 'cancelled'")) {
        batch.processing_status = 'cancelled';
      } else if (s.includes('retry_count = retry_count + 1')) {
        batch.retry_count = Number(batch.retry_count || 0) + 1;
      } else if (s.includes('staged_rows =')) {
        batch.total_records = params[2];
        batch.column_mapping = JSON.parse(String(params[3] || '{}'));
        batch.default_location = JSON.parse(String(params[4] || '{}'));
        batch.staged_rows = JSON.parse(String(params[5] || '[]'));
      } else if (s.includes('imported_records =')) {
        batch.processing_status = params[2];
        batch.imported_records = params[3];
        batch.failed_records = params[4];
        batch.duplicate_records = params[5];
        batch.conflict_records = params[6];
        batch.failed_rows = JSON.parse(String(params[7] || '[]'));
      }
      batch.updated_at = new Date();
      return [];
    }

    // Welfare & Financials
    if (
      s.startsWith('INSERT INTO mediasphere.office_data_welfare_financials')
    ) {
      table('office_data_welfare_financials').push({
        id: params[0],
        workspace_id: params[1],
        category: params[2],
        scheme_name: params[3],
        scheme_code: params[4],
        scheme_type: params[5],
        funding_authority: params[6],
        responsible_department: params[7],
        financial_year: params[8],
        reporting_period_start: params[9],
        reporting_period_end: params[10],
        state: params[11],
        district: params[12],
        parliamentary_constituency: params[13],
        assembly_constituency: params[14],
        mandal_or_municipality: params[15],
        village_or_gp: params[16],
        ward_or_secretariat: params[17],
        aggregate_beneficiary_count: params[18],
        sanctioned_amount_inr: params[19],
        released_amount_inr: params[20],
        disbursed_amount_inr: params[21],
        expenditure_amount_inr: params[22],
        pending_amount_inr: params[23],
        original_amount_raw: params[24],
        original_unit: params[25],
        go_number: params[26],
        sanction_date: params[27],
        source_authority: params[28],
        source_reference: params[29],
        last_updated_date: params[30],
        remarks: params[31],
        verification_status: params[32],
        is_confidential: params[33],
        is_archived: false,
        version: 1,
        fingerprint: params[34],
        created_by: params[35],
        created_by_user_id: params[36],
        verified_by: null,
        verified_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      });
      return [];
    }
    if (s.startsWith('UPDATE mediasphere.office_data_welfare_financials')) {
      const row = table('office_data_welfare_financials').find(
        (r) => r.workspace_id === params[0] && r.id === params[1],
      );
      if (!row) return [];
      if (s.includes('SET scheme_name=')) {
        row.scheme_name = params[2];
        row.sanctioned_amount_inr = params[18];
        row.released_amount_inr = params[19];
        row.disbursed_amount_inr = params[20];
        row.expenditure_amount_inr = params[21];
        row.pending_amount_inr = params[22];
        row.verification_status = params[31];
        row.is_confidential = params[32];
        row.version = params[33];
        row.fingerprint = params[34];
        if (s.includes('verified_by =')) row.verified_by = 'mp@example.com';
      } else if (s.includes("SET verification_status = 'conflict_detected'")) {
        row.verification_status = 'conflict_detected';
      } else if (s.includes('SET is_archived =')) {
        row.is_archived = params[2];
        row.verification_status = params[3];
      } else if (s.includes('SET verification_status = $3')) {
        row.verification_status = params[2];
        if (params.length >= 4) row.verified_by = params[3];
      }
      row.updated_at = new Date();
      return [];
    }

    // Development Projects
    if (
      s.startsWith('INSERT INTO mediasphere.office_data_development_projects')
    ) {
      table('office_data_development_projects').push({
        id: params[0],
        workspace_id: params[1],
        category: params[2],
        official_work_id: params[3],
        project_name: params[4],
        project_category: params[5],
        project_description: params[6],
        scheme_name: params[7],
        funding_authority: params[8],
        executing_agency: params[9],
        responsible_department: params[10],
        contractor_name: params[11],
        state: params[12],
        district: params[13],
        parliamentary_constituency: params[14],
        assembly_constituency: params[15],
        mandal_or_municipality: params[16],
        village_or_gp: params[17],
        ward_or_secretariat: params[18],
        geographical_coverage: params[19],
        covered_villages: JSON.parse(String(params[20] || '[]')),
        estimated_cost_inr: params[21],
        sanctioned_amount_inr: params[22],
        released_amount_inr: params[23],
        expenditure_inr: params[24],
        original_amount_raw: params[25],
        original_unit: params[26],
        physical_progress_pct: params[27],
        financial_progress_pct: params[28],
        sanction_date: params[29],
        commencement_date: params[30],
        expected_completion_date: params[31],
        actual_completion_date: params[32],
        project_status: params[33],
        verification_status: params[44],
        is_confidential: params[45],
        is_archived: false,
        version: 1,
        fingerprint: params[46],
        created_by: params[47],
        created_by_user_id: params[48],
        created_at: new Date(),
        updated_at: new Date(),
      });
      return [];
    }

    // Record Sources / Versions / Logs / Conflicts / Audit
    if (s.startsWith('INSERT INTO mediasphere.office_data_record_sources')) {
      table('office_data_record_sources').push({
        id: params[0],
        workspace_id: params[1],
        entity_table: params[2],
        record_id: params[3],
        source_type: params[4],
        source_authority: params[5],
        source_document_id: params[6],
        upload_batch_id: params[7],
        original_filename: params[8],
        worksheet_name: params[9],
        excel_row_number: params[10],
        pdf_page_number: params[11],
        original_extracted_value: params[12]
          ? JSON.parse(String(params[12]))
          : null,
        recorded_by: params[14],
        created_at: new Date(),
      });
      return [];
    }
    if (s.startsWith('INSERT INTO mediasphere.office_data_record_versions')) {
      table('office_data_record_versions').push({
        id: params[0],
        workspace_id: params[1],
        entity_table: params[2],
        record_id: params[3],
        version_number: params[4],
        snapshot: JSON.parse(String(params[5] || '{}')),
        change_summary: params[6],
        changed_by: params[7],
        changed_by_user_id: params[8],
        created_at: new Date(),
      });
      return [];
    }
    if (s.startsWith('INSERT INTO mediasphere.office_data_verification_logs')) {
      table('office_data_verification_logs').push({
        id: params[0],
        workspace_id: params[1],
        entity_table: params[2],
        record_id: params[3],
        from_status: params[4],
        to_status: params[5],
        action: params[6],
        notes: params[7],
        actor_name: params[8],
        actor_email: params[9],
        created_at: new Date(),
      });
      return [];
    }
    if (s.startsWith('INSERT INTO mediasphere.office_data_conflicts')) {
      table('office_data_conflicts').push({
        id: params[0],
        workspace_id: params[1],
        entity_table: params[2],
        record_id: params[3],
        conflicting_fields: JSON.parse(String(params[4] || '[]')),
        existing_values: JSON.parse(String(params[5] || '{}')),
        incoming_values: JSON.parse(String(params[6] || '{}')),
        existing_source_ref: JSON.parse(String(params[7] || '{}')),
        incoming_source_ref: JSON.parse(String(params[8] || '{}')),
        status: 'open',
        created_at: new Date(),
      });
      return [];
    }
    if (s.startsWith('UPDATE mediasphere.office_data_conflicts')) {
      const c = table('office_data_conflicts').find(
        (x) => x.workspace_id === params[0] && x.id === params[1],
      );
      if (c) {
        c.status = 'resolved';
        c.resolution_choice = params[2];
        c.resolution_reason = params[3];
        c.resolved_by = params[4];
      }
      return [];
    }
    if (s.startsWith('INSERT INTO mediasphere.office_data_audit_logs')) {
      table('office_data_audit_logs').push({
        id: params[0],
        workspace_id: params[1],
        action: params[5],
      });
      return [];
    }

    // SELECT queries
    if (s.includes('FROM mediasphere.office_data_upload_batches')) {
      if (s.includes('SELECT COUNT(*)')) {
        const list = table('office_data_upload_batches').filter(
          (b) => b.workspace_id === params[0],
        );
        return [{ cnt: String(list.length) }];
      }
      if (s.includes('AND file_checksum = $2')) {
        return table('office_data_upload_batches').filter(
          (b) =>
            b.workspace_id === params[0] &&
            b.file_checksum === params[1] &&
            ['completed', 'partial'].includes(String(b.processing_status)),
        );
      }
      if (s.includes('AND id = $2')) {
        return table('office_data_upload_batches').filter(
          (b) => b.workspace_id === params[0] && b.id === params[1],
        );
      }
      return table('office_data_upload_batches').filter(
        (b) => b.workspace_id === params[0],
      );
    }

    if (s.includes('FROM mediasphere.office_data_conflicts')) {
      if (s.includes('SELECT COUNT(*)')) {
        return [
          {
            cnt: String(
              table('office_data_conflicts').filter(
                (c) => c.workspace_id === params[0] && c.status === 'open',
              ).length,
            ),
          },
        ];
      }
      if (s.includes('AND id = $2')) {
        return table('office_data_conflicts').filter(
          (c) => c.workspace_id === params[0] && c.id === params[1],
        );
      }
      if (s.includes('AND entity_table = $2 AND record_id = $3')) {
        return table('office_data_conflicts').filter(
          (c) =>
            c.workspace_id === params[0] &&
            c.entity_table === params[1] &&
            c.record_id === params[2],
        );
      }
      return table('office_data_conflicts').filter(
        (c) => c.workspace_id === params[0],
      );
    }

    if (s.includes('FROM mediasphere.office_data_record_sources')) {
      if (s.includes('AND upload_batch_id = $2')) {
        return table('office_data_record_sources').filter(
          (r) =>
            r.workspace_id === params[0] && r.upload_batch_id === params[1],
        );
      }
      return table('office_data_record_sources').filter(
        (r) =>
          r.workspace_id === params[0] &&
          r.entity_table === params[1] &&
          r.record_id === params[2],
      );
    }

    if (s.includes('FROM mediasphere.office_data_record_versions')) {
      return table('office_data_record_versions').filter(
        (r) =>
          r.workspace_id === params[0] &&
          r.entity_table === params[1] &&
          r.record_id === params[2],
      );
    }

    if (s.includes('FROM mediasphere.office_data_verification_logs')) {
      return table('office_data_verification_logs').filter(
        (r) =>
          r.workspace_id === params[0] &&
          r.entity_table === params[1] &&
          r.record_id === params[2],
      );
    }

    // Generic domain table SELECTs
    const tblMatch = /FROM mediasphere\.(office_data_[a-z_]+)/.exec(s);
    if (tblMatch) {
      const tblName = tblMatch[1];
      if (s.includes('WHERE id = $1 AND workspace_id = $2')) {
        return table(tblName).filter(
          (r) => r.id === params[0] && r.workspace_id === params[1],
        );
      }
      if (s.includes('WHERE id = $1') && !s.includes('workspace_id =')) {
        return table(tblName).filter((r) => r.id === params[0]);
      }
      let list = table(tblName).filter((r) => r.workspace_id === params[0]);
      if (s.includes('is_archived = false')) {
        list = list.filter((r) => !r.is_archived);
      }
      if (s.includes('is_confidential = false')) {
        list = list.filter((r) => !r.is_confidential);
      }
      if (s.includes('AND file_checksum = ANY($2::text[])')) {
        const hashes = (params[1] as string[]) || [];
        return list.filter((r) =>
          hashes.includes(String(r.file_checksum || '')),
        );
      }
      if (s.includes('AND id = $2')) {
        return list.filter((r) => r.id === params[1]);
      }
      if (s.includes('AND fingerprint = $2')) {
        return list.filter((r) => r.fingerprint === params[1]);
      }
      if (
        s.includes("verification_status = 'verified'") ||
        params.includes('verified')
      ) {
        if (s.includes('verification_status = $')) {
          const vsIdx = params.findIndex((p) => p === 'verified');
          if (vsIdx >= 0) {
            list = list.filter((r) => r.verification_status === 'verified');
          }
        }
      }
      if (s.includes('LOWER(COALESCE(assembly_constituency')) {
        const acParam = params.find((p) => Array.isArray(p)) as
          string[] | undefined;
        if (acParam) {
          list = list.filter((r) =>
            acParam.includes(
              String(r.assembly_constituency || '').toLowerCase(),
            ),
          );
        }
      }
      if (s.includes('SELECT COUNT(*)')) {
        return [{ cnt: String(list.length) }];
      }
      return list;
    }

    return [];
  };

  return {
    isConnected: true,
    ensureConnected: async () => true,
    query,
  };
}

describe('OfficeData Parsers, Security & Templates (Unit)', () => {
  it('distinguishes missing monetary values (null) from explicit zero (0) and handles Lakhs/Crores', () => {
    expect(normalizeMonetaryValue('')).toEqual({
      valueInr: null,
      originalRaw: null,
      originalUnit: null,
    });
    expect(normalizeMonetaryValue('N/A')).toEqual({
      valueInr: null,
      originalRaw: null,
      originalUnit: null,
    });
    expect(normalizeMonetaryValue('-')).toEqual({
      valueInr: null,
      originalRaw: null,
      originalUnit: null,
    });
    expect(normalizeMonetaryValue('0')).toEqual({
      valueInr: 0,
      originalRaw: '0',
      originalUnit: 'rupees',
    });
    expect(normalizeMonetaryValue('₹0.00')).toEqual({
      valueInr: 0,
      originalRaw: '₹0.00',
      originalUnit: 'rupees',
    });
    expect(normalizeMonetaryValue('12.5 Lakhs')).toEqual({
      valueInr: 1250000,
      originalRaw: '12.5 Lakhs',
      originalUnit: 'lakhs',
    });
    expect(normalizeMonetaryValue('2.25 Cr')).toEqual({
      valueInr: 22500000,
      originalRaw: '2.25 Cr',
      originalUnit: 'crores',
    });
  });

  it('normalizes Indian DD-MM-YYYY and ISO dates and rejects invalid dates', () => {
    expect(normalizeOfficeDate('31-03-2026').value).toBe('2026-03-31');
    expect(normalizeOfficeDate('2026-09-15').value).toBe('2026-09-15');
    expect(normalizeOfficeDate('15 Aug 2026').value).toBe('2026-08-15');
    expect(normalizeOfficeDate('31-02-2026').error).toBeDefined();
  });

  it('rejects disguised executables and invalid file signatures', () => {
    const mzExe = Buffer.from('MZ\x90\x00executable-payload');
    expect(() =>
      validateSpreadsheetUpload('report.xlsx', mzExe, mzExe.length),
    ).toThrow(/Executable/i);
    expect(() =>
      validateDocumentUpload('letter.pdf', mzExe, mzExe.length),
    ).toThrow(/Executable/i);
    expect(() =>
      validateDocumentUpload('fake.pdf', Buffer.from('plain text not pdf'), 20),
    ).toThrow(/not a valid PDF/i);
  });

  it('parses multi-worksheet XLSX and CSV workbooks without executing formulas', async () => {
    const wb = new ExcelJS.Workbook();
    const s1 = wb.addWorksheet('SheetOne');
    s1.addRow([
      'Scheme Name',
      'Financial Year',
      'Sanctioned Amount',
      'Assembly Constituency',
    ]);
    s1.addRow(['PMKSY', '2025-26', '10 Lakhs', 'Vinukonda']);
    const s2 = wb.addWorksheet('SheetTwo');
    s2.addRow(['Scheme Name', 'Financial Year', 'Sanctioned Amount']);
    s2.addRow(['MGNREGS', '2025-26', '0']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const parsed = await parseSpreadsheetBuffer('xlsx', buf);
    expect(parsed.worksheets).toHaveLength(2);
    expect(parsed.worksheets[0].name).toBe('SheetOne');
    expect(parsed.worksheets[0].rows).toHaveLength(1);
    const mapping = suggestColumnMapping(
      parsed.worksheets[0].headers,
      'welfare_financial',
    );
    expect(mapping['Scheme Name']).toBe('schemeName');
    expect(mapping['Sanctioned Amount']).toBe('sanctionedAmountInr');
  });

  it('neutralizes CSV formula injection and builds downloadable Excel templates and PDF summaries', async () => {
    expect(sanitizeExportCell('=CMD("calc")')).toBe('\'=CMD("calc")');
    expect(sanitizeExportCell('+1+1')).toBe("'+1+1");
    expect(sanitizeExportCell('Normal Text')).toBe('Normal Text');

    const csv = buildRecordsCsvExport({
      columns: [{ key: 'name', label: 'Name' }],
      rows: [{ name: '=HYPERLINK("http://evil.com","click")' }],
    }).toString('utf8');
    expect(csv).toContain("'=HYPERLINK");

    const tpl = await generateCategoryTemplateBuffer(
      'development_projects',
      'mplads_work',
    );
    expect(tpl.filename).toBe('development_projects_mplads_work_template.xlsx');
    expect(tpl.buffer.subarray(0, 2).toString('latin1')).toBe('PK');

    const pdf = buildRecordsPdfSummary({
      title: 'Test Summary',
      subtitle: 'Unit Test',
      columns: [{ key: 'projectName', label: 'Project' }],
      rows: [{ projectName: 'Vinukonda CC Road' }],
    });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});

describe('OfficeData Integration, IAM Scoping, Conflicts & Extraction', () => {
  let app: INestApplication;
  let principalsByToken: Record<string, AuthenticatedPrincipal>;
  let sqlMock: ReturnType<typeof createOfficeSqlMock>;

  beforeEach(async () => {
    sqlMock = createOfficeSqlMock();
    principalsByToken = {
      'tok-mp-alpha': makePrincipal({ id: 'u1', workspaceId: 'ws-alpha' }),
      'tok-mp-role': makePrincipal({
        id: 'u1-mp',
        email: 'mp-user@example.com',
        role: 'mp',
        roleName: 'MP',
        workspaceId: 'ws-alpha',
        isProtectedOwner: false,
        isSuperAdmin: false,
        effectivePermissions: [...ALL_MP_OPERATIONAL_PERMISSIONS],
      }),
      'tok-admin-alpha': makePrincipal({
        id: 'admin1',
        email: 'admin@example.com',
        role: 'superadmin',
        roleName: 'Admin',
        workspaceId: 'ws-alpha',
        isSuperAdmin: true,
        effectivePermissions: [
          ...ALL_MP_OPERATIONAL_PERMISSIONS,
          'iam.overview.view',
          'admin.fetch.view',
        ],
      }),
      'tok-ws-beta': makePrincipal({
        id: 'u2',
        email: 'beta@example.com',
        workspaceId: 'ws-beta',
      }),
      'tok-vinukonda-noconf': makePrincipal({
        id: 'u3',
        email: 'vinu@example.com',
        workspaceId: 'ws-alpha',
        role: 'constituency_officer',
        isProtectedOwner: false,
        effectivePermissions: [
          'office_data.view',
          'office_data.create',
          'office_data.upload',
        ],
        locationScope: {
          mode: 'constituencies',
          constituencies: ['Vinukonda'],
          mandals: [],
          villages: [],
          recordIds: [],
        },
      }),
      'tok-no-perm': makePrincipal({
        id: 'u4',
        email: 'viewer@example.com',
        workspaceId: 'ws-alpha',
        role: 'viewer',
        isProtectedOwner: false,
        effectivePermissions: ['dashboard.view'],
      }),
    };

    const iamMock = {
      authenticateToken: async (tok: string) => {
        const p = principalsByToken[tok];
        if (!p) throw new Error('Invalid token');
        return p;
      },
      recordAudit: async () => undefined,
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [OfficeDataController],
      providers: [
        OfficeDataService,
        OfficeDataExtractorService,
        IamAuthGuard,
        { provide: DatabaseService, useValue: sqlMock },
        { provide: IamService, useValue: iamMock },
        {
          provide: ConfigService,
          useValue: { get: () => undefined },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('blocks unauthenticated requests and users lacking office_data permissions', async () => {
    await request(app.getHttpServer() as App)
      .get('/api/office-data/catalog')
      .expect(401);

    await request(app.getHttpServer() as App)
      .get('/api/office-data/catalog')
      .set('Authorization', 'Bearer tok-no-perm')
      .expect(403);
  });

  it('supports manual creation, verification, version history, conflict detection & resolution, and verified-knowledge retrieval', async () => {
    // 1. Create welfare record with explicit 0 pending and 15 Lakhs sanctioned
    const created = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'central_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'PM-KISAN',
          financialYear: '2025-26',
          assemblyConstituency: 'Vinukonda',
          sanctionedAmountInr: '15 Lakhs',
          pendingAmountInr: '0',
          sourceAuthority: 'Dept of Agriculture',
        },
      })
      .expect(201);

    const recId = created.body.record.id as string;
    expect(created.body.record.sanctionedAmountInr).toBe(1500000);
    expect(created.body.record.pendingAmountInr).toBe(0);
    expect(created.body.record.releasedAmountInr).toBeNull();
    expect(created.body.record.verificationStatus).toBe('pending_verification');

    // 2. Verify record
    const verified = await request(app.getHttpServer() as App)
      .post(`/api/office-data/records/welfare_financial/${recId}/verify`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({ action: 'verify', notes: 'Checked GO' })
      .expect(201);
    expect(verified.body.record.verificationStatus).toBe('verified');

    // 3. Verified-knowledge retrieval returns it
    const vk = await request(app.getHttpServer() as App)
      .get('/api/office-data/verified-knowledge?section=welfare_financial')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(vk.body.rows).toHaveLength(1);
    expect(vk.body.rows[0].sources).toHaveLength(1);

    // 4. Workspace isolation: ws-beta cannot see ws-alpha record
    await request(app.getHttpServer() as App)
      .get(`/api/office-data/records/welfare_financial/${recId}`)
      .set('Authorization', 'Bearer tok-ws-beta')
      .expect(404);

    // 5. Submit conflicting incoming record for same scheme/FY/constituency via Excel upload -> conflict detected, existing NOT overwritten
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Welfare');
    sheet.addRow([
      'Scheme Name',
      'Financial Year',
      'Assembly Constituency',
      'Sanctioned Amount',
    ]);
    sheet.addRow(['PM-KISAN', '2025-26', 'Vinukonda', '20 Lakhs']); // conflicts with 15 Lakhs!
    sheet.addRow(['', '2025-26', 'Vinukonda', '5 Lakhs']); // invalid missing schemeName
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const staged = await request(app.getHttpServer() as App)
      .post('/api/office-data/uploads/spreadsheet/stage')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .field('section', 'welfare_financial')
      .field('category', 'central_welfare_scheme')
      .attach('file', xlsxBuf, 'welfare.xlsx')
      .expect(201);

    expect(staged.body.summary.conflict).toBe(1);
    expect(staged.body.summary.invalid).toBe(1);

    const committed = await request(app.getHttpServer() as App)
      .post(
        `/api/office-data/uploads/spreadsheet/${staged.body.batchId}/commit`,
      )
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({ saveMode: 'valid_only' })
      .expect(201);
    expect(committed.body.conflicts).toBe(1);
    expect(committed.body.failed).toBe(1);

    // Verify original amount was preserved while conflict is open
    const details = await request(app.getHttpServer() as App)
      .get(`/api/office-data/records/welfare_financial/${recId}`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(details.body.record.sanctionedAmountInr).toBe(1500000);
    expect(details.body.record.verificationStatus).toBe('conflict_detected');
    expect(details.body.conflicts).toHaveLength(1);

    // Resolve conflict accepting incoming 20 Lakhs
    const conflictId = details.body.conflicts[0].id as string;
    const resolved = await request(app.getHttpServer() as App)
      .post(`/api/office-data/conflicts/${conflictId}/resolve`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        choice: 'accept_incoming',
        reason: 'Updated per revised GO',
      })
      .expect(201);
    expect(resolved.body.record.sanctionedAmountInr).toBe(2000000);
    expect(resolved.body.record.verificationStatus).toBe('verified');
    expect(resolved.body.versions.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces idempotent retry on spreadsheet batches without duplicating rows', async () => {
    const csvContent =
      'Scheme Name,Financial Year,Assembly Constituency,Sanctioned Amount\n' +
      'Aarogyasri,2025-26,Vinukonda,500000\n';

    const staged = await request(app.getHttpServer() as App)
      .post('/api/office-data/uploads/spreadsheet/stage')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .field('section', 'welfare_financial')
      .field('category', 'state_welfare_scheme')
      .attach('file', Buffer.from(csvContent, 'utf8'), 'schemes.csv')
      .expect(201);

    const first = await request(app.getHttpServer() as App)
      .post(
        `/api/office-data/uploads/spreadsheet/${staged.body.batchId}/commit`,
      )
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({ saveMode: 'valid_only' })
      .expect(201);
    expect(first.body.imported).toBe(1);

    // Retry must not import the same row again
    const retried = await request(app.getHttpServer() as App)
      .post(`/api/office-data/uploads/spreadsheet/${staged.body.batchId}/retry`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(201);
    expect(retried.body.imported).toBe(0);
    expect(retried.body.duplicates).toBe(1);
  });

  it('protects confidential documents and geographical boundaries from unauthorized staff', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Confidential Briefing Narasaraopet</w:t></w:r></w:p></w:body></w:document>',
    );
    const docxBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const uploaded = await request(app.getHttpServer() as App)
      .post('/api/office-data/documents/upload')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .field('documentCategory', 'pre_visit_briefing_doc')
      .field('title', 'Restricted MP Note')
      .field('confidentiality', 'confidential')
      .field('assemblyConstituency', 'Narasaraopet')
      .attach('file', docxBuf, 'confidential.docx')
      .expect(201);

    const docId = uploaded.body.documentId as string;

    // Restricted Vinukonda officer without confidential permission is blocked
    await request(app.getHttpServer() as App)
      .get(`/api/office-data/documents/${docId}/download`)
      .set('Authorization', 'Bearer tok-vinukonda-noconf')
      .expect(403);

    // Authorized MP owner downloads successfully
    const dl = await request(app.getHttpServer() as App)
      .get(`/api/office-data/documents/${docId}/download`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
  });

  it('supports multi-village development projects without duplicating sanctioned amount and exports filtered XLSX/CSV/PDF', async () => {
    const created = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'development_projects',
        category: 'mplads_work',
        submitForVerification: true,
        data: {
          officialWorkId: 'MPLADS-2026-88',
          projectName: '=SUM(1,2) Multi-Village Pipeline',
          assemblyConstituency: 'Vinukonda',
          sanctionedAmountInr: '1.5 Cr',
          projectStatus: 'Sanctioned but not started',
          coveredVillages: ['Enugupalem', 'Ummadivaram'],
        },
      })
      .expect(201);

    expect(created.body.record.sanctionedAmountInr).toBe(15000000);
    expect(created.body.record.coveredVillages).toEqual([
      'Enugupalem',
      'Ummadivaram',
    ]);

    const csvRes = await request(app.getHttpServer() as App)
      .get('/api/office-data/export?section=development_projects&format=csv')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(csvRes.text).toContain("'=SUM(1,2) Multi-Village Pipeline");

    const pdfRes = await request(app.getHttpServer() as App)
      .get('/api/office-data/export?section=development_projects&format=pdf')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(pdfRes.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('retires Office Data Operator role and grants full Office Data operational access to MP within workspace', async () => {
    expect(RETIRED_ROLE_IDS.has('office_data_operator')).toBe(true);
    expect(SYSTEM_ROLE_MAP.get('office_data_operator')).toBeUndefined();
    const mpPreset = SYSTEM_ROLE_MAP.get('mp');
    expect(mpPreset).toBeDefined();
    expect(mpPreset!.permissions).toEqual([...ALL_MP_OPERATIONAL_PERMISSIONS]);
    expect(mpPreset!.permissions).toContain('dashboard.view');
    expect(mpPreset!.permissions).toContain('office_data.view');
    expect(mpPreset!.permissions).toContain('office_data.upload');
    expect(mpPreset!.permissions).toContain('office_data.verify');
    expect(mpPreset!.permissions).toContain('office_data.archive');
    expect(mpPreset!.permissions).toContain('office_data.documents.restore');

    const retiredOperator = makePrincipal({
      id: 'op-1',
      email: 'mpoffice@gmail.com',
      name: 'Retired Office Data Operator',
      role: 'office_data_operator',
      roleName: 'Office Data Operator',
      workspaceId: 'ws-alpha',
      isProtectedOwner: false,
      effectivePermissions: [],
    });
    expect(retiredOperator.effectivePermissions).toEqual([]);

    const mpAlpha = makePrincipal({
      id: 'mp-alpha-2',
      email: 'mp2@example.com',
      name: 'MP Alpha',
      role: 'mp',
      roleName: 'MP',
      workspaceId: 'ws-alpha',
      isProtectedOwner: true,
      effectivePermissions: [...mpPreset!.permissions],
    });
    principalsByToken['tok-mp-op-check'] = mpAlpha;

    const created = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-op-check')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'MP Consolidated Entry Scheme',
          financialYear: '2025-26',
          assemblyConstituency: 'Vinukonda',
        },
      })
      .expect(201);

    const recId = created.body.record.id as string;

    await request(app.getHttpServer() as App)
      .post(`/api/office-data/records/welfare_financial/${recId}/verify`)
      .set('Authorization', 'Bearer tok-mp-op-check')
      .send({ action: 'verify' })
      .expect(201);

    await request(app.getHttpServer() as App)
      .post(`/api/office-data/records/welfare_financial/${recId}/archive`)
      .set('Authorization', 'Bearer tok-mp-op-check')
      .send({ archive: true })
      .expect(201);
  });

  it('extracts arbitrary non-template multi-sheet & multi-table Excel files and retains failed .xls/.doc extractions safely', async () => {
    // 1. Custom non-template Excel with 2 sheets, extra columns, shifted header, and 2 tables separated by a blank row
    const wb = new ExcelJS.Workbook();
    const sheet1 = wb.addWorksheet('CustomSummary');
    sheet1.addRow(['MP Office Custom Register — Non-Template']);
    sheet1.addRow([
      'Sl No',
      'Custom Village Label',
      'Custom Fund Ref',
      'Extra Notes Column',
    ]);
    sheet1.addRow([1, 'Rompicherla', 'REF-01', 'Note A']);
    sheet1.addRow([]);
    sheet1.addRow(['Second Table Header']);
    sheet1.addRow(['Item Code', 'Item Title', 'Remark']);
    sheet1.addRow(['T2-1', 'Handpump Repair', 'Completed']);
    const sheet2 = wb.addWorksheet('ExtraSheet');
    sheet2.addRow(['Officer', 'Phone']);
    sheet2.addRow(['Mandal Officer', '08647-222222']);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const validatedXlsx = validateFlexibleUpload(
      'custom_register.xlsx',
      xlsxBuf,
      xlsxBuf.length,
    );
    expect(validatedXlsx.fileType).toBe('xlsx');

    const extracted = await extractFlexibleSpreadsheet('xlsx', xlsxBuf);
    expect(extracted.status).toBe('completed');
    expect(extracted.worksheets).toHaveLength(2);
    expect(extracted.worksheets[0].name).toBe('CustomSummary');
    expect(extracted.worksheets[0].headers).toContain('Extra Notes Column');
    expect(extracted.worksheets[0].tables.length).toBeGreaterThanOrEqual(2);
    expect(extracted.worksheets[1].name).toBe('ExtraSheet');

    // 2. Validates .doc (RTF), .jpg, .png and rejects disguised .exe
    const rtfDoc = Buffer.from(
      '{\\rtf1\\ansi Government Order GO 99 Sanctioned }',
      'utf8',
    );
    expect(
      validateFlexibleUpload('order.doc', rtfDoc, rtfDoc.length).fileType,
    ).toBe('doc');

    const jpegStub = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(
      validateFlexibleUpload('photo.jpeg', jpegStub, jpegStub.length).fileType,
    ).toBe('image');

    const exeHeader = Buffer.from('MZ\x90\x00test', 'latin1');
    expect(() =>
      validateFlexibleUpload('bad.doc', exeHeader, exeHeader.length),
    ).toThrow();

    // 3. Binary legacy OLE .xls: validates cleanly and reports extraction_failed without throwing
    const biffStub = Buffer.from([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00,
    ]);
    expect(
      validateFlexibleUpload('legacy_office.xls', biffStub, biffStub.length)
        .fileType,
    ).toBe('xls');
    const failedBiff = await extractFlexibleSpreadsheet('xls', biffStub);
    expect(failedBiff.status).toBe('failed');
    expect(failedBiff.errorMessage).toContain('stored securely');
  });

  it('auto-assigns Andhra Pradesh & Narasaraopet PC, accepts municipality wards, and rejects mismatched parent-child geography over HTTP', async () => {
    const cat = await request(app.getHttpServer() as App)
      .get('/api/office-data/catalog')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(cat.body.geography.fixedScope.state).toBe('Andhra Pradesh');
    expect(cat.body.geography.fixedScope.parliamentaryConstituency).toBe(
      'Narasaraopet',
    );
    expect(
      cat.body.geography.constituencies.map((c: { name: string }) => c.name),
    ).toEqual([
      'Pedakurapadu',
      'Chilakaluripet',
      'Narasaraopet',
      'Sattenapalle',
      'Vinukonda',
      'Gurazala',
      'Macherla',
    ]);

    // 1. Mismatched (Assembly Constituency, Mandal) is rejected with 400
    await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Mismatch Geo Scheme',
          financialYear: '2025-26',
          assemblyConstituency: 'Narasaraopet',
          mandalOrMunicipality: 'Savalyapuram',
        },
      })
      .expect(400);

    // 2. Valid municipality + ward record automatically receives Andhra Pradesh & Narasaraopet PC
    const validRec = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Sattenapalle Urban Ward Grant',
          financialYear: '2025-26',
          assemblyConstituency: 'Sattenapalle',
          mandalOrMunicipality: 'Sattenapalle Municipality',
          villageOrGp: 'Ward 10',
        },
      })
      .expect(201);
    expect(validRec.body.record.state).toBe('Andhra Pradesh');
    expect(validRec.body.record.parliamentaryConstituency).toBe('Narasaraopet');
    expect(validRec.body.record.assemblyConstituency).toBe('Sattenapalle');
    expect(validRec.body.record.mandalOrMunicipality).toBe(
      'Sattenapalle Municipality',
    );
    expect(validRec.body.record.villageOrGp).toBe('Ward 10');

    // 3. Entire Parliamentary Constituency document upload succeeds cleanly without individual village/AC
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('DistrictSummary');
    sheet.addRow(['Constituency', 'Total Works']);
    sheet.addRow(['Narasaraopet PC', 42]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const pcUpload = await request(app.getHttpServer() as App)
      .post('/api/office-data/documents/flexible-upload')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .field('section', 'official_documents')
      .field('category', 'official_notification')
      .field('title', 'Parliamentary Constituency Annual Abstract')
      .field('assemblyConstituency', 'Entire Parliamentary Constituency')
      .attach('files', xlsxBuf, 'pc_abstract.xlsx')
      .expect(201);
    const pcDocId = pcUpload.body.documents[0].documentId as string;

    const pcDetail = await request(app.getHttpServer() as App)
      .get(`/api/office-data/documents/${pcDocId}/preview`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(pcDetail.body.document.state).toBe('Andhra Pradesh');
    expect(pcDetail.body.document.parliamentaryConstituency).toBe(
      'Narasaraopet',
    );
    expect(pcDetail.body.document.assemblyConstituency).toBeNull();
  });

  it('enforces Admin-only access on /overview and /bulk-review while preserving normal MP upload access', async () => {
    await request(app.getHttpServer() as App)
      .get('/api/office-data/overview')
      .set('Authorization', 'Bearer tok-mp-role')
      .expect(403);

    await request(app.getHttpServer() as App)
      .post('/api/office-data/documents/bulk-review')
      .set('Authorization', 'Bearer tok-mp-role')
      .send({ documentIds: ['doc-1'], action: 'confirm_suggested' })
      .expect(403);

    const adminOverview = await request(app.getHttpServer() as App)
      .get('/api/office-data/overview')
      .set('Authorization', 'Bearer tok-admin-alpha')
      .expect(200);
    expect(typeof adminOverview.body.awaitingReviewCount).toBe('number');
  });

  it('enforces mandatory cascading geo validation, broader scopes, geoIdentifiers persistence, and location discrepancy flagging', async () => {
    // 1. Reject missing Assembly Constituency on normal manual entry & normal upload
    const noAcRec = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Missing AC Work',
          financialYear: '2025-26',
          strictGeo: true,
        },
      })
      .expect(400);
    expect(String(noAcRec.body.message)).toContain(
      'Please select an assembly constituency.',
    );

    // 2. Reject specific AC without Mandal when strictGeo=true
    const noMandalRec = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Missing Mandal Work',
          financialYear: '2025-26',
          assemblyConstituency: 'Vinukonda',
          strictGeo: true,
        },
      })
      .expect(400);
    expect(String(noMandalRec.body.message)).toContain(
      'Please select a mandal or municipality.',
    );

    // 3. Reject specific Mandal without Village when strictGeo=true
    const noVillageRec = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Missing Village Work',
          financialYear: '2025-26',
          assemblyConstituency: 'Vinukonda',
          mandalOrMunicipality: 'Nuzendla',
          strictGeo: true,
        },
      })
      .expect(400);
    expect(String(noVillageRec.body.message)).toContain(
      'Please select a village or applicable geographical scope.',
    );

    // 4. Reject external Parliamentary Constituency & State
    await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'External PC Work',
          financialYear: '2025-26',
          parliamentaryConstituency: 'Guntur',
          assemblyConstituency: 'Vinukonda',
          mandalOrMunicipality: 'Entire Assembly Constituency',
          strictGeo: true,
        },
      })
      .expect(400);

    // 5. Accept explicit Entire Assembly Constituency & All Villages within Mandal with geoIdentifiers
    const entireAcRec = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Gurazala Assembly Scheme',
          financialYear: '2025-26',
          assemblyConstituency: 'Gurazala',
          mandalOrMunicipality: 'Entire Assembly Constituency',
          strictGeo: true,
        },
      })
      .expect(201);
    expect(entireAcRec.body.record.assemblyConstituency).toBe('Gurazala');
    expect(entireAcRec.body.record.mandalOrMunicipality).toBeNull();
    expect(entireAcRec.body.record.geoIdentifiers?.stateId).toBe('state:AP');
    expect(
      entireAcRec.body.record.geoIdentifiers?.parliamentaryConstituencyId,
    ).toBe('pc:narasaraopet');
    expect(entireAcRec.body.record.geoIdentifiers?.assemblyConstituencyId).toBe(
      'ac:gurazala',
    );
    expect(entireAcRec.body.record.geoIdentifiers?.mandalId).toBeNull();
    expect(entireAcRec.body.record.geoIdentifiers?.villageId).toBeNull();

    const allVillagesRec = await request(app.getHttpServer() as App)
      .post('/api/office-data/records')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .send({
        section: 'welfare_financial',
        category: 'state_welfare_scheme',
        submitForVerification: true,
        data: {
          schemeName: 'Karempudi Mandal Scheme',
          financialYear: '2025-26',
          assemblyConstituency: 'Macherla',
          mandalOrMunicipality: 'Karempudi',
          villageOrGp: 'All Villages within selected Mandal',
          strictGeo: true,
        },
      })
      .expect(201);
    expect(allVillagesRec.body.record.assemblyConstituency).toBe('Macherla');
    expect(allVillagesRec.body.record.mandalOrMunicipality).toBe('Karempudi');
    expect(allVillagesRec.body.record.villageOrGp).toBeNull();
    expect(allVillagesRec.body.record.geoIdentifiers?.mandalId).toBe(
      'mdl:macherla_karempudi',
    );
    expect(allVillagesRec.body.record.geoIdentifiers?.villageId).toBeNull();

    // 6. Strict file upload rejects missing AC, flags external PC mismatch for Admin review
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('MismatchSheet');
    sheet.addRow(['Parliamentary Constituency', 'Assembly', 'Notes']);
    sheet.addRow([
      'Guntur Parliamentary Constituency',
      'Macherla',
      'External PC data inside Narasaraopet upload',
    ]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    await request(app.getHttpServer() as App)
      .post('/api/office-data/documents/flexible-upload')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .field('section', 'official_documents')
      .field('category', 'government_order')
      .field('title', 'Strict No AC Upload')
      .field('strictGeo', 'true')
      .attach('files', xlsxBuf, 'no_ac.xlsx')
      .expect(400);

    const discrepancyUpload = await request(app.getHttpServer() as App)
      .post('/api/office-data/documents/flexible-upload')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .field('section', 'official_documents')
      .field('category', 'government_order')
      .field('title', 'Vinukonda Order With External Content')
      .field('strictGeo', 'true')
      .field('assemblyConstituency', 'Vinukonda')
      .field('mandalOrMunicipality', 'Nuzendla')
      .field('villageOrGp', 'All Villages')
      .attach('files', xlsxBuf, 'discrepancy_order.xlsx')
      .expect(201);

    const discDoc = discrepancyUpload.body.documents[0];
    expect(discDoc.processingStatus).toBe('uploaded');
    expect(discDoc.extractionStatus).toBe('pending');
    expect(discDoc.jobStatus).toBe('queued');

    // Trigger durable DB-backed worker to execute background extraction & geo discrepancy check
    const drainRes = await request(app.getHttpServer() as App)
      .post('/api/office-data/jobs/drain')
      .set('Authorization', 'Bearer tok-admin-alpha')
      .send({})
      .expect(201);
    expect(drainRes.body.processed).toBeGreaterThanOrEqual(1);
    expect(drainRes.body.completed).toBeGreaterThanOrEqual(1);

    const discPreview = await request(app.getHttpServer() as App)
      .get(`/api/office-data/documents/${discDoc.documentId}/preview`)
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(discPreview.body.document.classificationStatus).toBe(
      'review_required',
    );
    expect(discPreview.body.document.geoDiscrepancy?.hasDiscrepancy).toBe(true);
    expect(
      String(discPreview.body.document.geoDiscrepancy?.reason || ''),
    ).toContain('Guntur');

    // 7. Admin bulk intake cannot confirm classification without valid geographical scope
    const intakeUpload = await request(app.getHttpServer() as App)
      .post('/api/office-data/documents/flexible-upload')
      .set('Authorization', 'Bearer tok-admin-alpha')
      .field('autoUpload', 'true')
      .attach('files', xlsxBuf, 'unassigned_intake.xlsx')
      .expect(201);
    const intakeDocId = intakeUpload.body.documents[0].documentId as string;

    await request(app.getHttpServer() as App)
      .post(`/api/office-data/documents/${intakeDocId}/review`)
      .set('Authorization', 'Bearer tok-admin-alpha')
      .send({
        action: 'confirm',
        targetSection: 'official_documents',
        targetCategory: 'government_order',
        locationAssignmentStatus: 'unassigned',
      })
      .expect(400);

    const confirmedIntake = await request(app.getHttpServer() as App)
      .post(`/api/office-data/documents/${intakeDocId}/review`)
      .set('Authorization', 'Bearer tok-admin-alpha')
      .send({
        action: 'confirm',
        targetSection: 'official_documents',
        targetCategory: 'government_order',
        locationAssignmentStatus: 'parliamentary_wide',
      })
      .expect(201);
    expect(
      confirmedIntake.body.document.geoIdentifiers?.parliamentaryConstituencyId,
    ).toBe('pc:narasaraopet');
  });

  it('serves lightweight catalog summary and lazy cascading mandal/village geography endpoints', async () => {
    const summaryCatalog = await request(app.getHttpServer() as App)
      .get('/api/office-data/catalog?geoMode=summary')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(summaryCatalog.body.geography.constituencies).toHaveLength(7);
    expect(summaryCatalog.body.geography.constituencies[0].mandals).toEqual([]);
    expect(
      summaryCatalog.body.geography.constituencies[0].mandalCount,
    ).toBeGreaterThan(0);

    const vinukondaMandals = await request(app.getHttpServer() as App)
      .get('/api/office-data/geography/mandals?assemblyConstituency=Vinukonda')
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(vinukondaMandals.body.assemblyConstituency).toBe('Vinukonda');
    expect(
      vinukondaMandals.body.mandals.some(
        (m: { name: string }) => m.name === 'Nuzendla',
      ),
    ).toBe(true);

    const nuzendlaVillages = await request(app.getHttpServer() as App)
      .get(
        '/api/office-data/geography/villages?assemblyConstituency=Vinukonda&mandal=Nuzendla',
      )
      .set('Authorization', 'Bearer tok-mp-alpha')
      .expect(200);
    expect(nuzendlaVillages.body.items.length).toBeGreaterThan(0);
  });
});
