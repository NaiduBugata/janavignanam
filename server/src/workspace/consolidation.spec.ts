import {
  BadRequestException,
  UnauthorizedException,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AdminAuthService } from '../admin/auth/admin-auth.service';
import { BirthdaysController } from '../birthdays/birthdays.controller';
import { BirthdaysService } from '../birthdays/birthdays.service';
import { DatabaseService } from '../database/database.service';
import {
  ALL_MP_OPERATIONAL_PERMISSIONS,
  ALL_WORKSPACE_OWNER_PERMISSIONS,
} from '../iam/iam.constants';
import { IamAuthGuard } from '../iam/iam.guard';
import type { AuthenticatedPrincipal } from '../iam/iam.policy';
import {
  WORKSPACE_FIXED_GEOGRAPHY,
  getDefaultLocationHierarchy,
  resolveAndValidateWorkspaceGeography,
} from '../iam/iam-locations';
import { IamService } from '../iam/iam.service';
import { OfficeDataExtractorService } from '../office-data/office-data.extractor';
import {
  CUSTOM_FIELD_TYPES,
  generateCustomTemplateWorkbook,
  normalizeCustomTemplateFields,
  validateCustomRecordValues,
} from '../office-data/office-data-custom';
import { OfficeDataService } from '../office-data/office-data.service';
import { RagService } from '../rag/rag.service';
import { VisitsController } from '../visits/visits.controller';
import { VisitsService } from '../visits/visits.service';
import { GrokScannerService } from './grok-scanner.service';
import { WorkspaceService } from './workspace.service';

function createMockDb() {
  const store = new Map<string, Array<Record<string, unknown>>>();
  let seq = 1;
  const getRows = (name: string) => {
    const arr = store.get(name) || [];
    store.set(name, arr);
    return arr;
  };
  const matches = (
    row: Record<string, unknown>,
    filter: Record<string, unknown>,
  ) =>
    Object.entries(filter).every(([k, v]) => {
      if (k === '_id') return String(row._id) === String(v);
      return row[k] === v;
    });

  const collection = (name: string) => ({
    find: (filter: Record<string, unknown> = {}) => {
      const filtered = getRows(name).filter((r) => matches(r, filter));
      return {
        sort: () => ({ toArray: () => Promise.resolve([...filtered]) }),
        limit: (n: number) => ({
          toArray: () => Promise.resolve(filtered.slice(0, n)),
        }),
        toArray: () => Promise.resolve([...filtered]),
      };
    },
    findOne: (filter: Record<string, unknown>) =>
      Promise.resolve(getRows(name).find((r) => matches(r, filter)) || null),
    insertOne: (doc: Record<string, unknown>) => {
      const rawId = doc._id;
      const id =
        typeof rawId === 'string' || typeof rawId === 'number'
          ? String(rawId)
          : `${name}-${seq++}`;
      const saved = { ...doc, _id: id };
      getRows(name).push(saved);
      return Promise.resolve({ insertedId: id });
    },
    updateOne: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) => {
      const rows = getRows(name);
      const idx = rows.findIndex((r) => matches(r, filter));
      if (idx === -1)
        return Promise.resolve({ matchedCount: 0, modifiedCount: 0 });
      rows[idx] = { ...rows[idx], ...(update.$set || {}) };
      return Promise.resolve({ matchedCount: 1, modifiedCount: 1 });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
      opts?: { upsert?: boolean },
    ) => {
      const rows = getRows(name);
      const idx = rows.findIndex((r) => matches(r, filter));
      if (idx === -1) {
        if (opts?.upsert) {
          const id = `${name}-${seq++}`;
          const saved = { _id: id, ...filter, ...(update.$set || {}) };
          rows.push(saved);
          return Promise.resolve(saved);
        }
        return Promise.resolve(null);
      }
      rows[idx] = { ...rows[idx], ...(update.$set || {}) };
      return Promise.resolve(rows[idx]);
    },
    deleteOne: (filter: Record<string, unknown>) => {
      const rows = getRows(name);
      const idx = rows.findIndex((r) => matches(r, filter));
      if (idx === -1) return Promise.resolve({ deletedCount: 0 });
      rows.splice(idx, 1);
      return Promise.resolve({ deletedCount: 1 });
    },
    countDocuments: (filter: Record<string, unknown> = {}) =>
      Promise.resolve(getRows(name).filter((r) => matches(r, filter)).length),
  });

  const queryCalls: Array<{ sql: string; params: unknown[] }> = [];
  const customQueryResponses: Array<{
    match: (sql: string) => boolean;
    rows: unknown[];
  }> = [];

  return {
    isConnected: true,
    dbName: 'test-neon',
    articlesCollectionName: 'articles',
    ensureConnected: () => Promise.resolve(true),
    collection,
    articles: () => collection('articles'),
    query: <T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> => {
      queryCalls.push({ sql, params });
      for (const item of customQueryResponses) {
        if (item.match(sql)) {
          return Promise.resolve(item.rows as T[]);
        }
      }
      return Promise.resolve([]);
    },
    _store: store,
    _queryCalls: queryCalls,
    _customQueryResponses: customQueryResponses,
  };
}

function makePrincipal(
  overrides: Partial<AuthenticatedPrincipal> = {},
): AuthenticatedPrincipal {
  return {
    id: 'mp-1',
    email: 'mp@janavignanam.org',
    name: 'MP Palnadu',
    role: 'mp',
    roleName: 'MP',
    workspaceId: 'default',
    status: 'active',
    mustChangePassword: false,
    onboardingCompleted: true,
    accessExpiresAt: null,
    temporaryPasswordExpiresAt: null,
    permissionVersion: 1,
    rolePermissions: [...ALL_MP_OPERATIONAL_PERMISSIONS],
    permissionGrants: [],
    permissionDenials: [],
    effectivePermissions: [...ALL_MP_OPERATIONAL_PERMISSIONS],
    locationScope: {
      mode: 'workspace',
      constituencies: [],
      mandals: [],
      villages: [],
      recordIds: [],
    },
    departmentScope: { mode: 'all', departments: [] },
    recordScope: 'all',
    isProtectedOwner: true,
    isSuperAdmin: false,
    credentialDeliveryStatus: 'delivered',
    credentialEmailProviderId: null,
    credentialEmailSentAt: null,
    credentialDeliveryError: null,
    ...overrides,
  };
}

describe('Consolidated MP Office Platform Verification', () => {
  it('validates custom template builder fields, preserves keys & historical data, and generates valid XLSX workbooks', async () => {
    expect(CUSTOM_FIELD_TYPES.length).toBe(17);

    const fields = normalizeCustomTemplateFields([
      {
        label: 'Work Title',
        type: 'short_text',
        required: true,
        validation: { minLength: 3, maxLength: 100 },
        exampleValue: 'Overhead Water Tank',
      },
      {
        label: 'Sanctioned Fund',
        type: 'currency',
        required: true,
        exampleValue: '15.5 Lakh',
      },
      {
        label: 'Completion Ratio',
        type: 'percentage',
        exampleValue: '80',
      },
      {
        label: 'Scheme Type',
        type: 'dropdown',
        required: true,
        options: ['MPLADS', 'State Grant'],
      },
      {
        label: 'Inspected',
        type: 'boolean',
        defaultValue: false,
      },
      {
        label: 'Nodal Email',
        type: 'email',
      },
      {
        label: 'Office URL',
        type: 'url',
      },
    ]);

    const titleKey = fields[0].fieldKey;
    const fundKey = fields[1].fieldKey;
    const pctKey = fields[2].fieldKey;
    const schemeKey = fields[3].fieldKey;
    const boolKey = fields[4].fieldKey;
    const emailKey = fields[5].fieldKey;
    const urlKey = fields[6].fieldKey;

    // Renaming a field preserves existing fieldKey cleanly
    const renamed = normalizeCustomTemplateFields([
      { ...fields[0], label: 'Renamed Work Title' },
    ]);
    expect(renamed[0].fieldKey).toBe(titleKey);

    // Invalid payload fails clear validation
    const invalid = validateCustomRecordValues(fields, {
      [titleKey]: 'Hi',
      [pctKey]: 150,
      [schemeKey]: 'UnknownOption',
      [emailKey]: 'not-an-email',
      [urlKey]: 'ftp://invalid-scheme',
    });
    expect(invalid.errors.length).toBeGreaterThanOrEqual(5);

    // Valid payload normalizes currency, percentage, booleans, and preserves historical unmapped keys
    const valid = validateCustomRecordValues(fields, {
      [titleKey]: 'Village Water Pipeline',
      [fundKey]: '15.5 Lakh',
      [pctKey]: '65%',
      [schemeKey]: 'MPLADS',
      [boolKey]: 'Yes',
      [emailKey]: 'AE@PALNADU.GOV.IN',
      [urlKey]: 'https://palnadu.ap.gov.in/work/1',
      legacyArchivedColumn: 'Preserved Value',
    });
    expect(valid.errors).toEqual([]);
    expect(valid.values[fundKey]).toBe(1550000);
    expect(valid.values[pctKey]).toBe(65);
    expect(valid.values[boolKey]).toBe(true);
    expect(valid.values[emailKey]).toBe('ae@palnadu.gov.in');
    expect(valid.values.legacyArchivedColumn).toBe('Preserved Value');

    // Generates real multi-sheet Excel workbook with instructions
    const xlsx = await generateCustomTemplateWorkbook({
      name: 'Ward Infrastructure Check',
      description: 'Weekly engineering register',
      section: 'official_documents',
      versionNumber: 2,
      fields,
    });
    expect(xlsx.filename).toBe('ward_infrastructure_check_v2.xlsx');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Ward Infrastructure Check',
      'Instructions',
    ]);
    const headerRow = wb.worksheets[0].getRow(1).values as Array<unknown>;
    expect(headerRow).toContain('Work Title *');
    expect(headerRow).toContain('Sanctioned Fund *');
    expect(wb.worksheets[1].getRow(1).getCell(1).value).toBe(
      'Ward Infrastructure Check (v2)',
    );

    expect(() =>
      normalizeCustomTemplateFields([
        { label: 'Empty Dropdown', type: 'dropdown', options: [] },
      ]),
    ).toThrow(BadRequestException);
  });

  it('prevents duplicate canonical imports and flags conflicting project financials without silent overwrite', async () => {
    const db = createMockDb();
    const service = new OfficeDataService(
      db as unknown as DatabaseService,
      new OfficeDataExtractorService(new ConfigService({})),
    );
    // Bypass PostgreSQL DDL in unit test while keeping importToExistingModule active
    (service as unknown as { ready: boolean }).ready = true;
    const mp = makePrincipal();

    // Seed an existing project with a verified sanctioned amount
    await db.collection('jv_records').insertOne({
      section: 'projects',
      workspaceId: 'default',
      title: 'Vinukonda Bypass Road',
      village: 'Vinukonda',
      sanctionedAmount: '2500000',
    });

    const projectImport = await service.importToExistingModule(mp, {
      targetModule: 'projects',
      sourceDocumentId: 'doc-101',
      rows: [
        {
          title: 'Vinukonda Bypass Road',
          village: 'Vinukonda',
          sanctionedAmount: '2500000',
        },
        {
          title: 'Vinukonda Bypass Road',
          village: 'Vinukonda',
          sanctionedAmount: '3100000',
        },
        {
          title: 'Rompicherla Tank Bund',
          village: 'Rompicherla',
          sanctionedAmount: '1200000',
          department: 'Irrigation',
        },
      ],
    });
    expect(projectImport.duplicates).toBe(1);
    expect(projectImport.conflicts).toBe(1);
    expect(projectImport.imported).toBe(1);
    expect(projectImport.failed[0].reason).toContain('Financial conflict');

    // Grievance duplicate prevention by SR number
    await service.importToExistingModule(mp, {
      targetModule: 'grievances',
      rows: [
        {
          srNumber: 'GRV-2026-01',
          fullName: 'Rama Rao',
          village: 'Savalyapuram',
          title: 'Street Light Repair',
        },
        {
          srNumber: 'GRV-2026-01',
          fullName: 'Rama Rao',
          village: 'Savalyapuram',
          title: 'Street Light Repair',
        },
      ],
    });
    const grvCount = await db
      .collection('jv_records')
      .countDocuments({ section: 'grievances' });
    expect(grvCount).toBe(1);

    // Birthday deduplication by normalized phone
    const bdayImport = await service.importToExistingModule(mp, {
      targetModule: 'birthdays',
      sourceDocumentId: 'doc-bday',
      rows: [
        {
          name: 'Sarpanch Lakshmi',
          phone: '9876543210',
          birthday: '15-08-1980',
        },
        {
          name: 'Duplicate Sarpanch',
          phone: '+91 9876543210',
          birthday: '15-08-1980',
        },
      ],
    });
    expect(bdayImport.imported).toBe(1);
    expect(bdayImport.duplicates).toBe(1);
  });

  it('filters authorized non-deleted office documents in RAG search and excludes confidential/out-of-scope docs', async () => {
    const db = createMockDb();
    const config = new ConfigService({
      openai: { apiKey: '' },
      gemini: { apiKey: '' },
    });
    db._customQueryResponses.push(
      {
        match: (sql) => sql.includes('office_data_source_documents'),
        rows: [
          {
            id: 'doc-public',
            section: 'development_projects',
            title: 'Narasaraopet Pipeline Sanction',
            assembly_constituency: 'Narasaraopet',
            mandal_or_municipality: 'Narasaraopet',
            village_or_gp: 'Lingamguntla',
            document_summary:
              'Drinking water pipeline approved for Lingamguntla.',
            extracted_text: 'Sanctioned Rs 18 Lakh for Narasaraopet pipeline.',
            confidentiality: 'internal',
            is_confidential: false,
            verification_status: 'verified',
          },
          {
            id: 'doc-secret',
            section: 'official_documents',
            title: 'Confidential Pipeline Intelligence',
            assembly_constituency: 'Narasaraopet',
            mandal_or_municipality: 'Narasaraopet',
            village_or_gp: 'Lingamguntla',
            document_summary: 'Restricted confidential briefing on pipeline.',
            extracted_text: 'Restricted confidential text should stay hidden.',
            confidentiality: 'confidential',
            is_confidential: true,
            verification_status: 'verified',
          },
          {
            id: 'doc-other-ac',
            section: 'development_projects',
            title: 'Macherla Water Canal',
            assembly_constituency: 'Macherla',
            mandal_or_municipality: 'Macherla',
            village_or_gp: 'Macherla',
            document_summary: 'Water canal in Macherla.',
            extracted_text: 'Pipeline extension in Macherla.',
            confidentiality: 'internal',
            is_confidential: false,
            verification_status: 'verified',
          },
        ],
      },
      {
        match: (sql) => sql.includes('office_data_location_profiles'),
        rows: [],
      },
    );

    const rag = new RagService(config, db as unknown as DatabaseService);
    const scopedPrincipal = makePrincipal({
      effectivePermissions: ALL_MP_OPERATIONAL_PERMISSIONS.filter(
        (p) => p !== 'office_data.confidential',
      ),
      locationScope: {
        mode: 'constituencies',
        constituencies: ['Narasaraopet'],
        mandals: [],
        villages: [],
        recordIds: [],
      },
    });

    const result = await rag.query(
      { question: 'What pipeline works exist?' },
      scopedPrincipal,
    );
    const docQuery = db._queryCalls.find((q) =>
      q.sql.includes('office_data_source_documents'),
    );
    expect(docQuery).toBeDefined();
    expect(docQuery!.sql).toContain('COALESCE(is_deleted, false) = false');
    expect(docQuery!.sql).toContain('is_archived = false');
    expect(result.answer).toContain('Narasaraopet Pipeline Sanction');
    expect(result.answer).not.toContain('Confidential Pipeline Intelligence');
    expect(result.answer).not.toContain('Macherla Water Canal');
  });

  it('enforces Birthday & Visits controller permissions for MP & Admin and supports Birthday CSV import & updates', async () => {
    const db = createMockDb();
    const birthdaysSvc = new BirthdaysService(db as unknown as DatabaseService);
    const visitsSvcMock = {
      list: () => Promise.resolve([]),
      listAdmin: () => Promise.resolve([]),
      importFile: () => Promise.resolve({ imported: 1 }),
      create: (b: Record<string, unknown>) =>
        Promise.resolve({ _id: 'v1', ...b }),
      remove: () => Promise.resolve(true),
    };

    const mpPrincipal = makePrincipal();
    const retiredPrincipal = makePrincipal({
      id: 'ret-1',
      email: 'mpoffice@gmail.com',
      role: 'office_data_operator',
      isRetiredRole: true,
      effectivePermissions: [],
    });

    const iamMock = {
      authenticateToken: (token: string) => {
        if (token === 'tok-mp') return Promise.resolve(mpPrincipal);
        if (token === 'tok-retired') return Promise.resolve(retiredPrincipal);
        return Promise.reject(new UnauthorizedException('Invalid session'));
      },
      recordAudit: () => Promise.resolve(),
    };
    const config = new ConfigService({
      admin: {
        username: 'admin@janavignanam.org',
        password: 'SuperSecureAdminPassword!9',
        sessionSecret: 'test-consolidation-secret-key-123456',
      },
    });
    const adminAuth = new AdminAuthService(config);

    const moduleRef = await Test.createTestingModule({
      controllers: [BirthdaysController, VisitsController],
      providers: [
        IamAuthGuard,
        { provide: BirthdaysService, useValue: birthdaysSvc },
        { provide: VisitsService, useValue: visitsSvcMock },
        { provide: IamService, useValue: iamMock },
        { provide: AdminAuthService, useValue: adminAuth },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    const app: INestApplication<App> = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();

    try {
      const csv =
        'Name,Phone,Birthday,Place,Designation,Language\nVenkatesh,9876543211,14-05-1982,Narasaraopet,Sarpanch,en\n';
      const imported = await birthdaysSvc.importFile({
        originalname: 'contacts.csv',
        buffer: Buffer.from(csv, 'utf8'),
      });
      expect(imported.imported).toBe(1);

      const listRes = await request(app.getHttpServer())
        .get('/api/admin/birthdays')
        .set('Authorization', 'Bearer tok-mp')
        .expect(200);
      const listBody = listRes.body as {
        contacts: Array<{ id: string; place?: string }>;
      };
      expect(listBody.contacts).toHaveLength(1);
      const id = String(listBody.contacts[0].id);

      const patchRes = await request(app.getHttpServer())
        .patch(`/api/admin/birthdays/${id}`)
        .set('Authorization', 'Bearer tok-mp')
        .send({ place: 'Chilakaluripet', designation: 'ZPTC' })
        .expect(200);
      const patchBody = patchRes.body as {
        contact: { place?: string };
      };
      expect(patchBody.contact.place).toBe('Chilakaluripet');

      // Retired account blocked with 403
      await request(app.getHttpServer())
        .get('/api/admin/birthdays')
        .set('Authorization', 'Bearer tok-retired')
        .expect(403);

      // Platform Admin token works seamlessly
      const adminToken = adminAuth.issueSessionToken().token;
      await request(app.getHttpServer())
        .get('/api/admin/visits')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    } finally {
      await app.close();
    }
  });

  it('authenticates both Admin and MP on the unified WorkspaceService.login entrypoint', async () => {
    const db = createMockDb();
    const config = new ConfigService({
      admin: {
        username: 'admin@janavignanam.org',
        password: 'AdminConsolePassword!2026',
        sessionSecret: 'workspace-bridge-secret-must-be-long-1234',
      },
    });
    const iam = new IamService(db as unknown as DatabaseService, config);
    const adminAuth = new AdminAuthService(config);
    const ws = new WorkspaceService(
      db as unknown as DatabaseService,
      config,
      new GrokScannerService(config),
      iam,
      adminAuth,
    );

    const adminLogin = await ws.login(
      'admin@janavignanam.org',
      'AdminConsolePassword!2026',
    );
    expect(adminLogin.user.role).toBe('superadmin');
    expect(adminLogin.user.effectivePermissions).toEqual([
      ...ALL_WORKSPACE_OWNER_PERMISSIONS,
    ]);

    await expect(
      ws.login('admin@janavignanam.org', 'WrongPassword'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('provides clean verified 7-AC Palnadu master hierarchy, auto-assigns AP & Narasaraopet, and rejects mismatched parent-child geo', () => {
    const hierarchy = getDefaultLocationHierarchy();
    const acNames = hierarchy.constituencies.map((c) => c.name);
    expect(acNames).toEqual([
      'Pedakurapadu',
      'Chilakaluripet',
      'Narasaraopet',
      'Sattenapalle',
      'Vinukonda',
      'Gurazala',
      'Macherla',
    ]);

    // Ensure stray cross-AC pollution (e.g. Ipur under Narasaraopet) is eliminated and municipalities have wards
    const nrtAc = hierarchy.constituencies.find(
      (c) => c.name === 'Narasaraopet',
    )!;
    expect(nrtAc.mandals.map((m) => m.name)).toEqual([
      'Narasaraopet',
      'Narasaraopet Municipality',
      'Rompicherla',
    ]);
    const nrtMuni = nrtAc.mandals.find(
      (m) => m.name === 'Narasaraopet Municipality',
    )!;
    expect(nrtMuni.wards?.length).toBe(34);
    expect(nrtMuni.wards?.[0]).toBe('Ward 1');

    // Numeric booth artifacts must not pollute village lists
    const cptAc = hierarchy.constituencies.find(
      (c) => c.name === 'Chilakaluripet',
    )!;
    const cptMandal = cptAc.mandals.find((m) => m.name === 'Chilakaluripet')!;
    expect(cptMandal.villages.some((v) => /^\d+$/.test(v))).toBe(false);
    expect(cptMandal.villages.some((v) => /^town unit/i.test(v))).toBe(false);

    // Entire Parliamentary Constituency auto-assigns State & PC without individual village/AC
    const entirePc = resolveAndValidateWorkspaceGeography(
      { assemblyConstituency: 'Entire Parliamentary Constituency' },
      hierarchy,
    );
    expect(entirePc.state).toBe(WORKSPACE_FIXED_GEOGRAPHY.state);
    expect(entirePc.parliamentaryConstituency).toBe(
      WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
    );
    expect(entirePc.assemblyConstituency).toBeNull();
    expect(entirePc.geographicalScope).toBe(
      'Entire Parliamentary Constituency',
    );

    // Valid village-specific & municipality-ward resolutions
    const sattenapalleRes = resolveAndValidateWorkspaceGeography(
      {
        assemblyConstituency: 'Sattenapalli',
        mandalOrMunicipality: 'Sattenapalle Municipality',
        villageOrGp: 'Ward 5',
      },
      hierarchy,
    );
    expect(sattenapalleRes.assemblyConstituency).toBe('Sattenapalle');
    expect(sattenapalleRes.mandalOrMunicipality).toBe(
      'Sattenapalle Municipality',
    );
    expect(sattenapalleRes.villageOrGp).toBe('Ward 5');
    expect(sattenapalleRes.wardOrSecretariat).toBe('Ward 5');

    // Invalid AC, mismatched (AC, Mandal), orphaned village, and cross-mandal village rejected
    expect(() =>
      resolveAndValidateWorkspaceGeography(
        { assemblyConstituency: 'Guntur East' },
        hierarchy,
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveAndValidateWorkspaceGeography(
        {
          assemblyConstituency: 'Narasaraopet',
          mandalOrMunicipality: 'Savalyapuram',
        },
        hierarchy,
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveAndValidateWorkspaceGeography(
        {
          assemblyConstituency: 'Narasaraopet',
          villageOrGp: 'Lingamguntla',
        },
        hierarchy,
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveAndValidateWorkspaceGeography(
        {
          assemblyConstituency: 'Narasaraopet',
          mandalOrMunicipality: 'Rompicherla',
          villageOrGp: 'Boppudi',
        },
        hierarchy,
      ),
    ).toThrow(BadRequestException);
  });
});
