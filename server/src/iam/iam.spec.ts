import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DatabaseService } from '../database/database.service';
import { NewsController } from '../news/news.controller';
import { NewsService } from '../news/news.service';
import { RagController } from '../rag/rag.controller';
import { RagService } from '../rag/rag.service';
import { ScheduleService } from '../workspace/schedule.service';
import { GrokScannerService } from '../workspace/grok-scanner.service';
import { queryContacts } from '../workspace/contacts-directory';
import { WorkspaceController } from '../workspace/workspace.controller';
import { WorkspaceService } from '../workspace/workspace.service';
import { IamController } from './iam.controller';
import { getDefaultLocationHierarchy, recordMatchesLocationScope } from './iam-locations';
import { IamAuthGuard } from './iam.guard';
import { hashPassword, IamService, sha256Hex } from './iam.service';
import {
  authorizeRecordAccess,
  buildAuthenticatedPrincipal,
  hasPermission,
} from './iam.policy';

function createInMemoryDb() {
  const store = new Map<string, Array<Record<string, unknown>>>();
  let seq = 1;

  const ensureColl = (name: string) => {
    let list = store.get(name);
    if (!list) {
      list = [];
      store.set(name, list);
    }
    return list;
  };

  const matchFilter = (
    row: Record<string, unknown>,
    filter: Record<string, unknown>,
  ): boolean => {
    for (const [k, v] of Object.entries(filter || {})) {
      if (v && typeof v === 'object' && '$in' in (v as Record<string, unknown>)) {
        const arr = (v as { $in: unknown[] }).$in;
        if (!arr.includes(row[k])) return false;
      } else if (k === '_id') {
        if (String(row._id) !== String(v)) return false;
      } else if (row[k] !== v) {
        return false;
      }
    }
    return true;
  };

  const makeColl = (name: string) => ({
    findOne: async (filter: Record<string, unknown>) => {
      const rows = ensureColl(name);
      return rows.find((r) => matchFilter(r, filter)) || null;
    },
    insertOne: async (doc: Record<string, unknown>) => {
      const rows = ensureColl(name);
      const _id = doc._id ? String(doc._id) : `${name}-${seq++}`;
      const row = { ...doc, _id };
      rows.push(row);
      return { insertedId: _id };
    },
    findOneAndUpdate: async (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) => {
      const rows = ensureColl(name);
      const row = rows.find((r) => matchFilter(r, filter));
      if (!row) return null;
      Object.assign(row, update.$set || {});
      return row;
    },
    updateOne: async (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
      opts?: { upsert?: boolean },
    ) => {
      const rows = ensureColl(name);
      const row = rows.find((r) => matchFilter(r, filter));
      if (row) {
        Object.assign(row, update.$set || {});
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (opts?.upsert) {
        const _id = filter._id ? String(filter._id) : `${name}-${seq++}`;
        rows.push({ ...filter, ...(update.$set || {}), _id });
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    deleteOne: async (filter: Record<string, unknown>) => {
      const rows = ensureColl(name);
      const idx = rows.findIndex((r) => matchFilter(r, filter));
      if (idx < 0) return { deletedCount: 0 };
      rows.splice(idx, 1);
      return { deletedCount: 1 };
    },
    countDocuments: async (filter: Record<string, unknown> = {}) => {
      const rows = ensureColl(name);
      return rows.filter((r) => matchFilter(r, filter)).length;
    },
    find: (filter: Record<string, unknown> = {}) => {
      const matched = ensureColl(name).filter((r) => matchFilter(r, filter));
      const chain = {
        sort: () => chain,
        limit: (n: number) => ({
          toArray: async () => matched.slice(0, n),
        }),
        toArray: async () => matched,
      };
      return chain;
    },
  });

  const db = {
    dbName: 'test-neon',
    articlesCollectionName: 'articles',
    ensureConnected: async () => true,
    collection: (name: string) => makeColl(name),
    query: async () => [],
    withTransaction: async <T>(fn: (coll: (name: string) => unknown) => Promise<T>) =>
      fn((name) => makeColl(name)),
    _store: store,
  };

  return db;
}

describe('Enterprise IAM Module — Security & Regression Tests', () => {
  let db: ReturnType<typeof createInMemoryDb>;
  let config: ConfigService;
  let iam: IamService;
  let workspace: WorkspaceService;
  let schedules: ScheduleService;
  let rag: RagService;
  let legacyMpId: string;
  let legacyPaId: string;

  beforeEach(async () => {
    db = createInMemoryDb();
    config = new ConfigService({
      admin: { sessionSecret: 'test-iam-secret-must-be-long-enough-123' },
    });
    const dbSvc = db as unknown as DatabaseService;
    iam = new IamService(dbSvc, config);
    const grok = new GrokScannerService(config);
    workspace = new WorkspaceService(dbSvc, config, grok, iam);
    schedules = new ScheduleService(dbSvc, config, iam);
    rag = new RagService(config, dbSvc);

    // Seed legacy MP owner (role: null, workspaceId: null) and legacy PA (role: 'pa', workspaceId: 'default')
    const mpIns = await db.collection('jv_users').insertOne({
      email: 'mp@example.com',
      name: 'MP Owner',
      passwordHash: hashPassword('Password123!'),
      role: null,
      workspaceId: null,
      createdAt: new Date().toISOString(),
    });
    legacyMpId = mpIns.insertedId;

    const paIns = await db.collection('jv_users').insertOne({
      email: 'pa@example.com',
      name: 'Personal Assistant',
      passwordHash: hashPassword('Password123!'),
      role: 'pa',
      workspaceId: 'default',
      createdAt: new Date().toISOString(),
    });
    legacyPaId = paIns.insertedId;
  });

  it('preserves existing legacy MP and PA logins with accurate scoped permissions', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    expect(mpLogin.user.role).toBe('mp');
    expect(mpLogin.user.workspaceId).toBe('default');
    expect(mpLogin.user.isProtectedOwner).toBe(true);
    expect(mpLogin.user.effectivePermissions).toContain('iam.users.create');
    expect(mpLogin.user.effectivePermissions).toContain('schedule.share_whatsapp');

    const paLogin = await iam.login('pa@example.com', 'Password123!');
    expect(paLogin.user.role).toBe('pa');
    expect(paLogin.user.effectivePermissions).toContain('schedule.view');
    expect(paLogin.user.effectivePermissions).toContain('schedule.share_whatsapp');
    expect(paLogin.user.effectivePermissions).not.toContain('iam.users.view');
    expect(paLogin.user.effectivePermissions).not.toContain('grievances.delete');
    expect(paLogin.user.effectivePermissions).not.toContain('grievances.confidential');
  });

  it('allows MP to create multiple Personal Assistants and custom roles, and rejects duplicate emails', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mpPrincipal = await iam.authenticateToken(mpLogin.token);

    const pa1 = await iam.createUser(mpPrincipal, {
      name: 'PA One',
      email: 'pa1@example.com',
      role: 'pa',
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const pa2 = await iam.createUser(mpPrincipal, {
      name: 'PA Two',
      email: 'pa2@example.com',
      role: 'pa',
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    expect(pa1.user.role).toBe('pa');
    expect(pa2.user.role).toBe('pa');
    expect(pa1.user.id).not.toBe(pa2.user.id);

    await expect(
      iam.createUser(mpPrincipal, {
        name: 'PA Duplicate',
        email: 'PA1@example.com',
        role: 'pa',
        activationMode: 'invitation',
      }),
    ).rejects.toThrow(ConflictException);

    const customRole = await iam.createRole(mpPrincipal, {
      name: 'Constituency Grievance Lead',
      description: 'Scoped grievance updates',
      permissions: ['dashboard.view', 'grievances.view', 'grievances.update'],
    });
    expect(customRole.name).toBe('Constituency Grievance Lead');
    expect(customRole.permissions).toEqual([
      'dashboard.view',
      'grievances.view',
      'grievances.update',
    ]);
  });

  it('enforces Schedule-only access and blocks unauthorized schedule mutations or WhatsApp sharing', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);

    // Assign schedule.view ONLY via custom viewer with explicit grant
    const created = await iam.createUser(mp, {
      name: 'Schedule Viewer',
      email: 'sched-view@example.com',
      role: 'viewer',
      permissionGrants: ['schedule.view'],
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const viewerLogin = await iam.login('sched-view@example.com', 'TempPass123!');
    const viewer = await iam.authenticateToken(viewerLogin.token);

    expect(hasPermission(viewer, 'schedule.view')).toBe(true);
    expect(hasPermission(viewer, 'grievances.view')).toBe(false);

    const listRes = await schedules.listSchedules({ view: 'today', user: viewer });
    expect(Array.isArray(listRes.items)).toBe(true);

    await expect(
      schedules.createSchedule(
        {
          title: 'Unauthorized Event',
          scheduleDate: '2026-12-28',
          startTime: '10:00',
          venue: 'Office',
        },
        viewer,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      schedules.renderScheduleImages({ mode: 'daily', user: viewer }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      schedules.sendScheduleToMp(
        { mode: 'daily', templateId: 1, confirmed: true },
        viewer,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(workspace.list('grievances', viewer)).rejects.toThrow(
      ForbiddenException,
    );
    expect(created.user.effectivePermissions).toEqual(['schedule.view']);
  });

  it('allows PA with schedule.update to edit schedules while blocking WhatsApp share unless permitted', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);

    await iam.createUser(mp, {
      name: 'Schedule Editor PA',
      email: 'pa-edit@example.com',
      role: 'pa',
      permissionDenials: ['schedule.share_whatsapp'],
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });

    const editLogin = await iam.login('pa-edit@example.com', 'TempPass123!');
    const editPrincipal = await iam.authenticateToken(editLogin.token);

    const saved = await schedules.createSchedule(
      {
        title: 'Review Meeting',
        scheduleDate: '2026-12-29',
        startTime: '09:30',
        eventType: 'Review Meeting',
        status: 'Scheduled',
        venue: 'Narasaraopet Camp Office',
      },
      editPrincipal,
    );
    expect(saved.saved).toBe(true);

    await expect(
      schedules.sendScheduleToMp(
        { mode: 'daily', templateId: 1, confirmed: true },
        editPrincipal,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Authorized PA (with schedule.share_whatsapp) passes IAM gate (reaches WhatsApp sender check instead of 403)
    const authPaLogin = await iam.login('pa@example.com', 'Password123!');
    const authPa = await iam.authenticateToken(authPaLogin.token);
    await expect(
      schedules.sendScheduleToMp(
        { mode: 'daily', templateId: 1, confirmed: true },
        authPa,
        fetch,
        { WHATSAPP_ENABLED: 'false' } as unknown as NodeJS.ProcessEnv,
      ),
    ).rejects.toThrow(/WhatsApp Cloud API is not configured/);
  });

  it('enforces API-level guards against PA accessing IAM, Viewer editing, Data Entry deleting, and self-registration', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [IamController, WorkspaceController, NewsController, RagController],
      providers: [
        IamAuthGuard,
        { provide: DatabaseService, useValue: db },
        { provide: ConfigService, useValue: config },
        { provide: IamService, useValue: iam },
        { provide: WorkspaceService, useValue: workspace },
        { provide: GrokScannerService, useValue: new GrokScannerService(config) },
        {
          provide: NewsService,
          useValue: { collectedProblems: async () => ({ articles: 0, problemsCollected: 0, byCategory: [] }) },
        },
        { provide: RagService, useValue: rag },
      ],
    }).compile();

    const app: INestApplication<App> = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    try {
      const paLogin = await iam.login('pa@example.com', 'Password123!');
      const mpLogin = await iam.login('mp@example.com', 'Password123!');
      const mp = await iam.authenticateToken(mpLogin.token);

      // PA blocked from IAM endpoints (GET & POST)
      await request(app.getHttpServer())
        .get('/api/workspace/iam/overview')
        .set('Authorization', `Bearer ${paLogin.token}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/workspace/iam/users')
        .set('Authorization', `Bearer ${paLogin.token}`)
        .send({ name: 'Rogue', email: 'rogue@example.com', role: 'mp' })
        .expect(403);

      // Unauthenticated request blocked with 401
      await request(app.getHttpServer())
        .get('/api/workspace/iam/users')
        .expect(401);

      // Public self-registration disabled
      await request(app.getHttpServer())
        .post('/api/workspace/register')
        .send({ email: 'outsider@example.com', password: 'Password123!' })
        .expect(403);

      // Viewer cannot edit records
      await iam.createUser(mp, {
        name: 'Viewer User',
        email: 'viewer@example.com',
        role: 'viewer',
        permissionGrants: ['grievances.view'],
        activationMode: 'immediate',
        temporaryPassword: 'TempPass123!',
      });
      const viewerLogin = await iam.login('viewer@example.com', 'TempPass123!');
      const gRec = await workspace.create(
        {
          section: 'grievances',
          fullName: 'Citizen A',
          assemblyConstituency: 'Narasaraopet',
          createdBy: mp.email,
        },
        mp,
      );

      await request(app.getHttpServer())
        .patch(`/api/workspace/records/${gRec.id}`)
        .set('Authorization', `Bearer ${viewerLogin.token}`)
        .send({ section: 'grievances', fullName: 'Tampered' })
        .expect(403);

      // Data Entry Operator cannot delete records
      await iam.createUser(mp, {
        name: 'Data Entry',
        email: 'entry@example.com',
        role: 'data_entry',
        activationMode: 'immediate',
        temporaryPassword: 'TempPass123!',
      });
      const entryLogin = await iam.login('entry@example.com', 'TempPass123!');
      await request(app.getHttpServer())
        .delete(`/api/workspace/records/${gRec.id}`)
        .set('Authorization', `Bearer ${entryLogin.token}`)
        .expect(403);

      // PA cannot export restricted news report
      await request(app.getHttpServer())
        .get('/api/news/reports/export?format=csv')
        .set('Authorization', `Bearer ${paLogin.token}`)
        .expect(403);

      // Unknown DTO field rejected cleanly by ValidationPipe? Extra unknown permission rejected
      await request(app.getHttpServer())
        .put(`/api/workspace/iam/users/${legacyPaId}/permissions`)
        .set('Authorization', `Bearer ${mpLogin.token}`)
        .send({ permissionGrants: ['not.a.real.perm'], permissionDenials: [] })
        .expect(400);
    } finally {
      await app.close();
    }
  });

  it('prevents privilege escalation, self-elevation, out-of-scope delegation, and last owner suspension', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);

    // Delegated IAM admin without grievances.confidential or iam.roles.manage
    const delCreated = await iam.createUser(mp, {
      name: 'Delegated Admin',
      email: 'delegated@example.com',
      role: 'viewer',
      permissionGrants: [
        'iam.overview.view',
        'iam.users.view',
        'iam.users.create',
        'iam.users.update',
        'iam.permissions.manage',
        'grievances.view',
      ],
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const delLogin = await iam.login('delegated@example.com', 'TempPass123!');
    const delegated = await iam.authenticateToken(delLogin.token);

    // Cannot modify own permissions
    await expect(
      iam.updateUserPermissions(delegated, delCreated.user.id, {
        permissionGrants: ['grievances.confidential'],
        permissionDenials: [],
      }),
    ).rejects.toThrow(ForbiddenException);

    // Cannot grant permissions they don't hold
    await expect(
      iam.createUser(delegated, {
        name: 'Escalated',
        email: 'esc@example.com',
        role: 'viewer',
        permissionGrants: ['grievances.confidential'],
        activationMode: 'invitation',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Cannot assign protected MP or Superadmin role
    await expect(
      iam.createUser(delegated, {
        name: 'Fake Owner',
        email: 'fakeowner@example.com',
        role: 'mp',
        activationMode: 'invitation',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      iam.createUser(mp, {
        name: 'Fake Superadmin',
        email: 'fakesa@example.com',
        role: 'superadmin',
        activationMode: 'invitation',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Cannot suspend protected MP owner
    await expect(iam.suspendUser(delegated, legacyMpId)).rejects.toThrow(
      ForbiddenException,
    );

    // Last protected owner cannot be suspended even by themselves
    await expect(iam.suspendUser(mp, legacyMpId)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('enforces workspace isolation and blocks record ID manipulation across workspaces', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mpA = await iam.authenticateToken(mpLogin.token);

    // Create a user & record in Workspace B
    const mpBIns = await db.collection('jv_users').insertOne({
      email: 'mpb@example.com',
      name: 'MP B',
      passwordHash: hashPassword('Password123!'),
      role: 'mp',
      workspaceId: 'workspace-b',
      iamManaged: true,
      createdAt: new Date().toISOString(),
    });
    const mpBLogin = await iam.login('mpb@example.com', 'Password123!');
    const mpB = await iam.authenticateToken(mpBLogin.token);

    const recB = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Secret B Petitioner',
        assemblyConstituency: 'Narasaraopet',
        createdBy: mpB.email,
      },
      mpB,
    );

    await expect(workspace.get(recB.id, mpA)).rejects.toThrow(ForbiddenException);
    await expect(
      workspace.update(recB.id, { fullName: 'Cross WS Tamper' }, mpA),
    ).rejects.toThrow(ForbiddenException);
    await expect(iam.getUserById(mpA, mpBIns.insertedId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('enforces Constituency, Mandal, Village, Department, Ownership, Confidential & Explicit Denial rules', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);

    const recNrt = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Narasaraopet Citizen',
        assemblyConstituency: 'Narasaraopet',
        mandal: 'Narasaraopet',
        village: 'Lingamguntla',
        createdBy: mp.email,
      },
      mp,
    );
    await db.collection('jv_records').findOneAndUpdate(
      { _id: recNrt.id },
      { $set: { followUpDepartment: 'Water supply' } },
    );

    const recNrtOtherVillage = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Other Village Citizen',
        assemblyConstituency: 'Narasaraopet',
        mandal: 'Narasaraopet',
        village: 'Kesapalle',
        createdBy: mp.email,
      },
      mp,
    );

    const recMacherla = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Macherla Citizen',
        assemblyConstituency: 'Macherla',
        mandal: 'Macherla',
        village: 'Macherla',
        createdBy: mp.email,
      },
      mp,
    );

    const recConfidential = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Confidential Case',
        assemblyConstituency: 'Narasaraopet',
        mandal: 'Narasaraopet',
        village: 'Lingamguntla',
        createdBy: mp.email,
      },
      mp,
    );
    await db.collection('jv_records').findOneAndUpdate(
      { _id: recConfidential.id },
      { $set: { isConfidential: true } },
    );

    // Constituency Officer restricted to Narasaraopet
    await iam.createUser(mp, {
      name: 'NRT Officer',
      email: 'nrt-officer@example.com',
      role: 'constituency_officer',
      locationScope: {
        mode: 'constituencies',
        constituencies: ['Narasaraopet'],
        mandals: [],
        villages: [],
      },
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const nrtPrincipal = await iam.authenticateToken(
      (await iam.login('nrt-officer@example.com', 'TempPass123!')).token,
    );

    const visibleNrt = await workspace.list('grievances', nrtPrincipal);
    expect(visibleNrt.map((r) => r.id)).toContain(recNrt.id);
    expect(visibleNrt.map((r) => r.id)).not.toContain(recMacherla.id);
    expect(visibleNrt.map((r) => r.id)).not.toContain(recConfidential.id);
    await expect(workspace.get(recMacherla.id, nrtPrincipal)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(workspace.get(recConfidential.id, nrtPrincipal)).rejects.toThrow(
      ForbiddenException,
    );

    // Mandal-scoped officer cannot access a neighboring mandal (Rompicherla) in the same constituency
    const recRompicherla = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Rompicherla Citizen',
        assemblyConstituency: 'Narasaraopet',
        mandal: 'Rompicherla',
        village: 'Rompicherla',
        createdBy: mp.email,
      },
      mp,
    );
    await iam.createUser(mp, {
      name: 'Mandal Officer',
      email: 'mandal-officer@example.com',
      role: 'constituency_officer',
      locationScope: {
        mode: 'mandals',
        constituencies: ['Narasaraopet'],
        mandals: ['Narasaraopet'],
        villages: [],
      },
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const mandalPrincipal = await iam.authenticateToken(
      (await iam.login('mandal-officer@example.com', 'TempPass123!')).token,
    );
    await expect(
      workspace.get(recRompicherla.id, mandalPrincipal),
    ).rejects.toThrow(ForbiddenException);

    // Village-scoped officer cannot access neighboring village in same mandal
    await iam.createUser(mp, {
      name: 'Village Officer',
      email: 'village-officer@example.com',
      role: 'constituency_officer',
      locationScope: {
        mode: 'villages',
        constituencies: [],
        mandals: [],
        villages: ['Lingamguntla'],
      },
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const villagePrincipal = await iam.authenticateToken(
      (await iam.login('village-officer@example.com', 'TempPass123!')).token,
    );
    expect((await workspace.list('grievances', villagePrincipal)).map((r) => r.id)).toEqual([
      recNrt.id,
    ]);
    await expect(
      workspace.get(recNrtOtherVillage.id, villagePrincipal),
    ).rejects.toThrow(ForbiddenException);

    // Forged location identifier rejected
    await expect(
      iam.updateUserLocations(mp, nrtPrincipal.id, {
        locationScope: {
          mode: 'constituencies',
          constituencies: ['Forged-Constituency-XYZ'],
          mandals: [],
          villages: [],
        },
      }),
    ).rejects.toThrow(BadRequestException);

    // Department Coordinator restricted to Electricity cannot access Water supply record
    await iam.createUser(mp, {
      name: 'Elec Coordinator',
      email: 'elec@example.com',
      role: 'department_coordinator',
      departmentScope: { mode: 'selected', departments: ['Electricity'] },
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const elecPrincipal = await iam.authenticateToken(
      (await iam.login('elec@example.com', 'TempPass123!')).token,
    );
    await expect(workspace.get(recNrt.id, elecPrincipal)).rejects.toThrow(
      ForbiddenException,
    );

    // Explicit denial overrides role grant
    await iam.createUser(mp, {
      name: 'Denied Create Officer',
      email: 'no-create@example.com',
      role: 'constituency_officer',
      permissionDenials: ['grievances.create'],
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const deniedCreatePrincipal = await iam.authenticateToken(
      (await iam.login('no-create@example.com', 'TempPass123!')).token,
    );
    expect(hasPermission(deniedCreatePrincipal, 'grievances.create')).toBe(false);
    await expect(
      workspace.create(
        { section: 'grievances', fullName: 'Blocked', createdBy: 'no-create@example.com' },
        deniedCreatePrincipal,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('filters Search, Analytics summary, RAG AI context, and Contacts directory by scope before returning results', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);

    await workspace.create(
      {
        section: 'grievances',
        fullName: 'Secret Macherla Water Issue',
        detail: 'Macherla drinking water pipeline',
        assemblyConstituency: 'Macherla',
        createdBy: mp.email,
      },
      mp,
    );
    await workspace.create(
      {
        section: 'grievances',
        fullName: 'Narasaraopet School Repair',
        detail: 'Narasaraopet water tank repair',
        assemblyConstituency: 'Narasaraopet',
        createdBy: mp.email,
      },
      mp,
    );

    await iam.createUser(mp, {
      name: 'Scoped Research',
      email: 'research@example.com',
      role: 'viewer',
      permissionGrants: ['rag.query', 'grievances.view', 'dashboard.view'],
      locationScope: {
        mode: 'constituencies',
        constituencies: ['Narasaraopet'],
        mandals: [],
        villages: [],
      },
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const scoped = await iam.authenticateToken(
      (await iam.login('research@example.com', 'TempPass123!')).token,
    );

    const ragResult = await rag.query({ question: 'water' }, scoped);
    expect(ragResult.answer).not.toContain('Secret Macherla');
    expect(
      ragResult.sources.every((s) => !s.content.includes('Macherla Citizen')),
    ).toBe(true);

    const sum = await workspace.summary(scoped);
    expect(sum.counts.grievances).toBe(1);
    expect(sum.counts.projects).toBe(0);
    expect(sum.news).toBe(0);

    // Constituency contacts directory scoped by Narasaraopet excludes Macherla
    const hierarchy = getDefaultLocationHierarchy();
    const contacts = queryContacts({
      assembly: 'Macherla',
      scopeFilter: (row) =>
        recordMatchesLocationScope(
          scoped.locationScope,
          { assemblyConstituency: row.assembly, mandal: row.mandal, village: row.village },
          hierarchy,
        ),
    });
    expect(contacts.total).toBe(0);
  });

  it('immediately enforces suspension, expiry, session revocation, permission revocation, and single-use invitations', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);

    // 1. Invitation token single-use + expiry check
    const invited = await iam.createUser(mp, {
      name: 'Invited Staff',
      email: 'invited@example.com',
      role: 'pa',
      activationMode: 'invitation',
    });
    const rawToken = invited.inviteUrl!.split('/invite/')[1];
    const accepted = await iam.acceptInvitation({
      token: rawToken,
      password: 'NewStrongPassword1!',
    });
    expect(accepted.user.status).toBe('active');
    await expect(
      iam.acceptInvitation({ token: rawToken, password: 'AnotherPassword1!' }),
    ).rejects.toThrow(BadRequestException);

    // 2. Permission revocation during active session invalidates cache & denies immediately
    const activeToken = accepted.token;
    const beforeRevoke = await iam.authenticateToken(activeToken);
    expect(hasPermission(beforeRevoke, 'schedule.share_whatsapp')).toBe(true);

    await iam.updateUserPermissions(mp, invited.user.id, {
      role: 'pa',
      permissionGrants: [],
      permissionDenials: ['schedule.share_whatsapp'],
    });
    const afterRevoke = await iam.authenticateToken(activeToken);
    expect(hasPermission(afterRevoke, 'schedule.share_whatsapp')).toBe(false);
    await expect(
      schedules.sendScheduleToMp(
        { mode: 'daily', templateId: 1, confirmed: true },
        afterRevoke,
      ),
    ).rejects.toThrow(ForbiddenException);

    // 3. Session revocation rejects existing JWT immediately
    const revRes = await iam.revokeUserSessions(mp, invited.user.id);
    expect(revRes.revokedCount).toBeGreaterThanOrEqual(1);
    await expect(iam.authenticateToken(activeToken)).rejects.toThrow(
      UnauthorizedException,
    );

    // 4. Suspension rejects new login and active sessions immediately
    const freshLogin = await iam.login('invited@example.com', 'NewStrongPassword1!');
    await iam.suspendUser(mp, invited.user.id);
    await expect(iam.authenticateToken(freshLogin.token)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      iam.login('invited@example.com', 'NewStrongPassword1!'),
    ).rejects.toThrow(UnauthorizedException);

    // 5. Expired account rejected on authenticateToken and login
    await iam.reactivateUser(mp, invited.user.id);
    await iam.updateUser(mp, invited.user.id, {
      accessExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await expect(
      iam.login('invited@example.com', 'NewStrongPassword1!'),
    ).rejects.toThrow(UnauthorizedException);

    // 6. Audit logs capture key events cleanly without plaintext passwords
    const logs = await iam.listAuditLogs(mp, { limit: 50 });
    const actions = logs.items.map((l) => l.action);
    expect(actions).toContain('user.created');
    expect(actions).toContain('user.activated');
    expect(actions).toContain('permission.revoked');
    expect(actions).toContain('session.revoked');
    expect(actions).toContain('user.suspended');
    expect(actions).toContain('user.reactivated');
    expect(JSON.stringify(logs.items)).not.toContain('NewStrongPassword1!');

    // 7. Authorization latency check (cached lookup sub-millisecond in memory)
    const t0 = performance.now();
    await iam.authenticateToken(mpLogin.token);
    const firstMs = performance.now() - t0;
    const t1 = performance.now();
    for (let i = 0; i < 50; i++) {
      await iam.authenticateToken(mpLogin.token);
    }
    const cachedAvgMs = (performance.now() - t1) / 50;
    expect(firstMs).toBeLessThan(100);
    expect(cachedAvgMs).toBeLessThan(5);
  });

  it('rejects expired invitation tokens safely', async () => {
    await db.collection('jv_iam_invitations').insertOne({
      userId: legacyPaId,
      email: 'pa@example.com',
      workspaceId: 'default',
      tokenHash: sha256Hex('expired-invite-token-value-123456'),
      expiresAt: new Date(Date.now() - 3600_000).toISOString(),
      usedAt: null,
      revokedAt: null,
    });
    await expect(
      iam.acceptInvitation({
        token: 'expired-invite-token-value-123456',
        password: 'NewPassword123!',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('supports concurrent permission updates with deterministic cache invalidation and append-only audit API', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const staff = await iam.createUser(mp, {
      name: 'Concurrent Staff',
      email: 'concurrent@example.com',
      role: 'pa',
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const staffLogin = await iam.login('concurrent@example.com', 'TempPass123!');

    // Prime auth cache
    const cachedBefore = await iam.authenticateToken(staffLogin.token);
    expect(hasPermission(cachedBefore, 'grievances.export')).toBe(false);

    // Concurrent updates on role/permissions
    await Promise.all([
      iam.updateUserPermissions(mp, staff.user.id, {
        role: 'pa',
        permissionGrants: ['grievances.export'],
        permissionDenials: [],
      }),
      iam.updateUser(mp, staff.user.id, {
        designation: 'Senior Personal Assistant',
      }),
    ]);

    const after = await iam.authenticateToken(staffLogin.token);
    expect(hasPermission(after, 'grievances.export')).toBe(true);

    // Record ownership ('own') blocks editing records created by another user
    const mpGrievance = await workspace.create(
      {
        section: 'grievances',
        fullName: 'MP Created Grievance',
        createdBy: mp.email,
      },
      mp,
    );
    await iam.createUser(mp, {
      name: 'Data Entry Own',
      email: 'own-only@example.com',
      role: 'data_entry',
      activationMode: 'immediate',
      temporaryPassword: 'TempPass123!',
    });
    const ownUser = await iam.authenticateToken(
      (await iam.login('own-only@example.com', 'TempPass123!')).token,
    );
    await expect(
      workspace.update(mpGrievance.id, { fullName: 'Hijacked' }, ownUser),
    ).rejects.toThrow(ForbiddenException);

    // Verify IamController has no HTTP mutation endpoints on audit-logs
    const moduleRef = await Test.createTestingModule({
      controllers: [IamController],
      providers: [
        IamAuthGuard,
        { provide: DatabaseService, useValue: db },
        { provide: ConfigService, useValue: config },
        { provide: IamService, useValue: iam },
      ],
    }).compile();
    const app: INestApplication<App> = moduleRef.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer())
        .delete('/api/workspace/iam/audit-logs/any')
        .set('Authorization', `Bearer ${mpLogin.token}`)
        .expect(404);
      await request(app.getHttpServer())
        .patch('/api/workspace/iam/audit-logs')
        .set('Authorization', `Bearer ${mpLogin.token}`)
        .send({})
        .expect(404);
    } finally {
      await app.close();
    }
  });
});
