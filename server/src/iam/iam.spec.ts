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
import { ScheduleController } from '../workspace/schedule.controller';
import { ScheduleService } from '../workspace/schedule.service';
import { GrokScannerService } from '../workspace/grok-scanner.service';
import { queryContacts } from '../workspace/contacts-directory';
import { WorkspaceController } from '../workspace/workspace.controller';
import { WorkspaceService } from '../workspace/workspace.service';
import { IamController } from './iam.controller';
import { type CreateIamUserDto } from './iam.dto';
import {
  getDefaultLocationHierarchy,
  recordMatchesLocationScope,
} from './iam-locations';
import {
  generateTemporaryPassword,
  validateNewPasswordStrength,
} from './iam-passwords';
import { IamAuthGuard } from './iam.guard';
import { hashPassword, IamService } from './iam.service';
import { hasPermission, type AuthenticatedPrincipal } from './iam.policy';

interface CapturedEmail {
  to: string[];
  from: string;
  subject: string;
  text: string;
  html: string;
}

function createEmailMock(options: { fail?: boolean; lastEvent?: string } = {}) {
  const sent: CapturedEmail[] = [];
  const fetchMock: typeof fetch = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (
      url === 'https://api.resend.com/emails' &&
      (init?.method || 'GET') === 'POST'
    ) {
      if (options.fail) {
        return {
          ok: false,
          status: 502,
          text: async () => 'Provider outage',
        } as unknown as Response;
      }
      const body = JSON.parse(String(init?.body || '{}')) as CapturedEmail;
      sent.push(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: `re_msg_${sent.length}` }),
      } as unknown as Response;
    }
    if (url.startsWith('https://api.resend.com/emails/')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: url.split('/').pop(),
          last_event: options.lastEvent || 'delivered',
        }),
      } as unknown as Response;
    }
    throw new Error(`Unexpected fetch URL in IAM test: ${url}`);
  };

  return { sent, fetchMock };
}

function extractTempPasswordFromEmail(text: string): string {
  const match = /Temporary Password:\s*([^\r\n]+)/.exec(text);
  if (!match?.[1]) {
    throw new Error('Temporary password not found in welcome email text');
  }
  return match[1].trim();
}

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
      if (
        v &&
        typeof v === 'object' &&
        '$in' in (v as Record<string, unknown>)
      ) {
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
    withTransaction: async <T>(
      fn: (coll: (name: string) => unknown) => Promise<T>,
    ) => fn((name) => makeColl(name)),
    _store: store,
  };

  return db;
}

describe('Enterprise IAM Module & Onboarding — Security & Regression Tests', () => {
  const prevEnv = { ...process.env };
  let db: ReturnType<typeof createInMemoryDb>;
  let config: ConfigService;
  let iam: IamService;
  let workspace: WorkspaceService;
  let schedules: ScheduleService;
  let rag: RagService;
  let legacyMpId: string;
  let legacyPaId: string;
  let legacyOperatorId: string;

  async function loginAsAdmin() {
    const adminLogin = await iam.loginPlatformAdmin(
      'admin@janavignanam.org',
      'jest-test',
    );
    const admin = await iam.authenticateToken(adminLogin.token);
    return { adminLogin, admin };
  }

  async function createAndOnboard(
    actor: AuthenticatedPrincipal,
    dto: CreateIamUserDto,
    permanentPassword: string,
  ) {
    const emailer = createEmailMock();
    const created = await iam.createUser(actor, dto, emailer.fetchMock);
    expect(emailer.sent).toHaveLength(1);
    expect(emailer.sent[0].to).toEqual([dto.email.trim().toLowerCase()]);
    const tempPass = extractTempPasswordFromEmail(emailer.sent[0].text);
    const firstLogin = await iam.login(
      dto.email.trim().toLowerCase(),
      tempPass,
    );
    expect(firstLogin.onboardingRequired).toBe(true);
    expect(firstLogin.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const onboardPrincipal = await iam.authenticateToken(firstLogin.token, {
      allowOnboarding: true,
    });
    const completed = await iam.changePassword(onboardPrincipal, {
      currentPassword: tempPass,
      newPassword: permanentPassword,
      confirmPassword: permanentPassword,
    });
    const activePrincipal = await iam.authenticateToken(completed.token);
    return {
      created,
      tempPass,
      firstLoginToken: firstLogin.token,
      token: completed.token,
      principal: activePrincipal,
      sentEmail: emailer.sent[0],
    };
  }

  beforeEach(async () => {
    process.env.IAM_CREDENTIAL_DELIVERY_CHANNEL = 'email';
    process.env.EMAIL_ENABLED = 'true';
    process.env.RESEND_API_KEY = 're_test_dummy_key_not_real';
    process.env.SMTP_FROM_EMAIL = 'onboarding@resend.dev';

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

    const opIns = await db.collection('jv_users').insertOne({
      email: 'mpoffice@gmail.com',
      name: 'Office Data Operator',
      passwordHash: hashPassword('Password123!'),
      role: 'office_data_operator',
      workspaceId: 'default',
      createdAt: new Date().toISOString(),
    });
    legacyOperatorId = opIns.insertedId;
  });

  afterAll(() => {
    process.env = prevEnv;
  });

  it('preserves existing legacy MP login, enables platform Admin IAM login, and safely retires legacy staff accounts without deleting records', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    expect(mpLogin.onboardingRequired).toBeUndefined();
    expect(mpLogin.user.role).toBe('mp');
    expect(mpLogin.user.workspaceId).toBe('default');
    expect(mpLogin.user.isProtectedOwner).toBe(true);
    expect(mpLogin.user.effectivePermissions).toContain('office_data.upload');
    expect(mpLogin.user.effectivePermissions).toContain('birthdays.view');
    expect(mpLogin.user.effectivePermissions).toContain(
      'schedule.share_whatsapp',
    );
    expect(mpLogin.user.effectivePermissions).not.toContain('iam.users.create');

    const { adminLogin, admin } = await loginAsAdmin();
    expect(adminLogin.user.role).toBe('superadmin');
    expect(admin.isSuperAdmin).toBe(true);
    expect(admin.effectivePermissions).toContain('iam.users.create');
    expect(admin.effectivePermissions).toContain('admin.desk.manage');

    await expect(iam.login('pa@example.com', 'Password123!')).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      iam.login('mpoffice@gmail.com', 'Password123!'),
    ).rejects.toThrow(UnauthorizedException);

    const retired = await iam.retireLegacyAccounts();
    expect(retired.deactivatedCount).toBeGreaterThanOrEqual(2);
    const paRow = await db.collection('jv_users').findOne({ _id: legacyPaId });
    const opRow = await db
      .collection('jv_users')
      .findOne({ _id: legacyOperatorId });
    expect(paRow?.status).toBe('inactive');
    expect(opRow?.status).toBe('inactive');
  });

  it('automatically generates 16+ char temp passwords, hashes them cleanly, rejects retired roles, and sends the exact welcome email', async () => {
    const { admin } = await loginAsAdmin();
    const emailer = createEmailMock();

    await expect(
      iam.createUser(
        admin,
        {
          name: 'Blocked PA',
          email: 'blocked-pa@example.com',
          role: 'pa',
        },
        emailer.fetchMock,
      ),
    ).rejects.toThrow(BadRequestException);

    const pa1Res = await iam.createUser(
      admin,
      {
        name: 'Kiran Kumar',
        email: 'pa1@example.com',
        designation: 'MP Office Coordinator',
        role: 'mp',
        idempotencyKey: 'create-pa1-key',
      },
      emailer.fetchMock,
    );

    // Duplicate double-click idempotent & multiple MP accounts supported
    const pa1Retry = await iam.createUser(
      admin,
      {
        name: 'Kiran Kumar',
        email: 'pa1@example.com',
        designation: 'MP Office Coordinator',
        role: 'mp',
        idempotencyKey: 'create-pa1-key',
      },
      emailer.fetchMock,
    );
    expect(pa1Retry.user.id).toBe(pa1Res.user.id);
    expect(emailer.sent).toHaveLength(1);

    await iam.createUser(
      admin,
      {
        name: 'Second MP User',
        email: 'pa2@example.com',
        role: 'mp',
      },
      emailer.fetchMock,
    );
    expect(emailer.sent).toHaveLength(2);

    // Verify exact welcome email specification (Section 9)
    const mail = emailer.sent[0];
    expect(mail.subject).toBe('JanaVignanam – Your Account Login Credentials');
    expect(mail.to).toEqual(['pa1@example.com']);
    expect(mail.text).toContain('Dear Kiran Kumar,');
    expect(mail.text).toContain(
      'Your JanaVignanam account has been created successfully.',
    );
    expect(mail.text).toContain('Your login details are:');
    expect(mail.text).toContain('Full Name: Kiran Kumar');
    expect(mail.text).toContain('Designation: MP Office Coordinator');
    expect(mail.text).toContain('Assigned Role: MP');
    expect(mail.text).toContain('Login Email: pa1@example.com');
    expect(mail.text).toContain(
      'Your temporary password is valid for 24 hours.',
    );
    expect(mail.text).toContain(
      'You must change your password immediately after your first successful login before accessing the dashboard.',
    );
    expect(mail.text).toContain('https://janavignanam-three.vercel.app');
    expect(mail.text).toContain('JanaVignanam Administration');
    expect(mail.html).toContain('#eab308');

    const extractedTemp = extractTempPasswordFromEmail(mail.text);
    expect(extractedTemp.length).toBeGreaterThanOrEqual(16);

    // Never return plaintext password in API response or store in DB/audit logs
    expect(JSON.stringify(pa1Res)).not.toContain(extractedTemp);
    const storedUsers = db._store.get('jv_users') || [];
    const storedPa1 = storedUsers.find((u) => u.email === 'pa1@example.com')!;
    expect(String(storedPa1.passwordHash)).toMatch(/^[a-f0-9]+:[a-f0-9]+$/);
    expect(JSON.stringify(storedPa1)).not.toContain(extractedTemp);
    expect(storedPa1.mustChangePassword).toBe(true);
    expect(storedPa1.credentialDeliveryStatus).toBe('submitted');

    const logs = await iam.listAuditLogs(admin, { limit: 50 });
    expect(JSON.stringify(logs.items)).not.toContain(extractedTemp);

    // Delivery status tracking confirms 'submitted' -> 'delivered' only via Resend tracking check
    const tracked = await iam.checkEmailDeliveryStatus(
      admin,
      pa1Res.user.id,
      emailer.fetchMock,
    );
    expect(tracked.user.credentialDeliveryStatus).toBe('delivered');

    // Duplicate email rejected cleanly
    await expect(
      iam.createUser(
        admin,
        { name: 'Dup MP', email: 'PA1@example.com', role: 'mp' },
        emailer.fetchMock,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('keeps created user intact and marks delivery failed when email provider fails', async () => {
    const { admin } = await loginAsAdmin();
    const failingEmailer = createEmailMock({ fail: true });

    const res = await iam.createUser(
      admin,
      {
        name: 'Outage Staff',
        email: 'outage@example.com',
        role: 'mp',
      },
      failingEmailer.fetchMock,
    );
    expect(res.user.credentialDeliveryStatus).toBe('failed');
    expect(res.emailDelivery.emailSent).toBe(false);
    expect(res.emailDelivery.message).toBe(
      'User account created successfully, but credential email delivery failed. Please use Resend Credentials.',
    );
    const fetched = await iam.getUserById(admin, res.user.id);
    expect(fetched.email).toBe('outage@example.com');
  });

  it('blocks all business endpoints until mandatory first-login password change is completed', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        IamController,
        WorkspaceController,
        ScheduleController,
        NewsController,
        RagController,
      ],
      providers: [
        IamAuthGuard,
        { provide: DatabaseService, useValue: db },
        { provide: ConfigService, useValue: config },
        { provide: IamService, useValue: iam },
        { provide: WorkspaceService, useValue: workspace },
        { provide: ScheduleService, useValue: schedules },
        {
          provide: GrokScannerService,
          useValue: new GrokScannerService(config),
        },
        {
          provide: NewsService,
          useValue: {
            collectedProblems: async () => ({
              articles: 0,
              problemsCollected: 0,
              byCategory: [],
            }),
          },
        },
        { provide: RagService, useValue: rag },
      ],
    }).compile();

    const app: INestApplication<App> = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();

    try {
      const { admin } = await loginAsAdmin();
      const emailer = createEmailMock();

      await iam.createUser(
        admin,
        {
          name: 'Schedule Scoped MP',
          email: 'sched-onboard@example.com',
          role: 'mp',
          permissionDenials: ['grievances.view', 'dashboard.view'],
        },
        emailer.fetchMock,
      );
      const tempPass = extractTempPasswordFromEmail(emailer.sent[0].text);

      // First login returns restricted onboarding session
      const firstLogin = await request(app.getHttpServer())
        .post('/api/workspace/login')
        .send({ email: 'sched-onboard@example.com', password: tempPass })
        .expect(201);
      expect(firstLogin.body.onboardingRequired).toBe(true);
      expect(firstLogin.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect(firstLogin.body.user.effectivePermissions).toEqual([]);
      const onboardingToken = firstLogin.body.token as string;

      // Restricted session can read /me (mustChangePassword=true)
      const meRes = await request(app.getHttpServer())
        .get('/api/workspace/me')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .expect(200);
      expect(meRes.body.mustChangePassword).toBe(true);

      // Restricted session BLOCKED with 403 PASSWORD_CHANGE_REQUIRED on EVERY business API
      const blockSummary = await request(app.getHttpServer())
        .get('/api/workspace/summary')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .expect(403);
      expect(blockSummary.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

      await request(app.getHttpServer())
        .get('/api/workspace/schedules')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/workspace/schedules/share/send-to-mp')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .send({ mode: 'daily', templateId: 1, confirmed: true })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/rag/query')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .send({ question: 'water' })
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/workspace/iam/users')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .expect(403);

      // Weak / mismatched / reused password rejected cleanly
      await request(app.getHttpServer())
        .post('/api/workspace/change-password')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .send({
          currentPassword: tempPass,
          newPassword: 'short',
          confirmPassword: 'short',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/workspace/change-password')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .send({
          currentPassword: tempPass,
          newPassword: 'StrongPassword!123',
          confirmPassword: 'DifferentPassword!123',
        })
        .expect(400);

      // Complete mandatory password change with a strong 64-char passphrase
      const longPassphrase =
        'Palnadu-Constituency-Secure-Governance-Onboarding-Passphrase-2026!';
      const changed = await request(app.getHttpServer())
        .post('/api/workspace/change-password')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .send({
          currentPassword: tempPass,
          newPassword: longPassphrase,
          confirmPassword: longPassphrase,
        })
        .expect(201);
      expect(changed.body.changed).toBe(true);
      expect(changed.body.token).toBeTruthy();

      // Previous onboarding session revoked immediately
      await request(app.getHttpServer())
        .get('/api/workspace/schedules')
        .set('Authorization', `Bearer ${onboardingToken}`)
        .expect(401);

      // Temporary password never works again
      await request(app.getHttpServer())
        .post('/api/workspace/login')
        .send({ email: 'sched-onboard@example.com', password: tempPass })
        .expect(401);

      // New password logs in normally and enforces restricted permissions
      const fullLogin = await request(app.getHttpServer())
        .post('/api/workspace/login')
        .send({ email: 'sched-onboard@example.com', password: longPassphrase })
        .expect(201);
      expect(fullLogin.body.onboardingRequired).toBeUndefined();
      await request(app.getHttpServer())
        .get('/api/workspace/schedules')
        .set('Authorization', `Bearer ${fullLogin.body.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get('/api/workspace/records?section=grievances')
        .set('Authorization', `Bearer ${fullLogin.body.token}`)
        .expect(403);
    } finally {
      await app.close();
    }
  });

  it('handles Resend Credentials, invalidates previous temp passwords, rejects expired temp passwords, and locks concurrent resend vs password change', async () => {
    const { admin } = await loginAsAdmin();
    const emailer = createEmailMock();

    const created = await iam.createUser(
      admin,
      {
        name: 'Resend Staff',
        email: 'resend-staff@example.com',
        role: 'mp',
        permissionGrants: ['schedule.view'],
      },
      emailer.fetchMock,
    );
    const firstTemp = extractTempPasswordFromEmail(emailer.sent[0].text);

    // Resend credentials generates a new temp password and invalidates the old one
    const resent = await iam.resendCredentials(
      admin,
      created.user.id,
      emailer.fetchMock,
    );
    expect(resent.emailDelivery.emailSent).toBe(true);
    const secondTemp = extractTempPasswordFromEmail(emailer.sent[1].text);
    expect(secondTemp).not.toBe(firstTemp);

    await expect(
      iam.login('resend-staff@example.com', firstTemp),
    ).rejects.toThrow(UnauthorizedException);

    // Concurrent resend & changePassword serialized cleanly without corrupting state
    const firstAuth = await iam.login('resend-staff@example.com', secondTemp);
    const onboardPrincipal = await iam.authenticateToken(firstAuth.token, {
      allowOnboarding: true,
    });
    const newPerm = 'BlueRiverConstituency!98765';
    const [changeRes, resendRes] = await Promise.allSettled([
      iam.changePassword(onboardPrincipal, {
        currentPassword: secondTemp,
        newPassword: newPerm,
        confirmPassword: newPerm,
      }),
      iam.resendCredentials(admin, created.user.id, emailer.fetchMock),
    ]);
    expect(changeRes.status).toBe('fulfilled');
    expect(resendRes.status).toBe('rejected');
    // Because changePassword ran first in user lock, resendCredentials saw onboardingCompleted=true and refused!
    const refreshed = await iam.getUserById(admin, created.user.id);
    expect(refreshed.mustChangePassword).toBe(false);
    expect(refreshed.onboardingCompleted).toBe(true);
    const finalLogin = await iam.login('resend-staff@example.com', newPerm);
    expect(finalLogin.user.email).toBe('resend-staff@example.com');

    // Resend credentials after onboarding completed rejects cleanly
    await expect(
      iam.resendCredentials(admin, created.user.id, emailer.fetchMock),
    ).rejects.toThrow(BadRequestException);

    // Expired temporary password rejected on login and audited
    const expUser = await iam.createUser(
      admin,
      {
        name: 'Expired Temp',
        email: 'expired-temp@example.com',
        role: 'mp',
      },
      emailer.fetchMock,
    );
    const expTemp = extractTempPasswordFromEmail(
      emailer.sent[emailer.sent.length - 1].text,
    );
    await db.collection('jv_users').findOneAndUpdate(
      { _id: expUser.user.id },
      {
        $set: {
          temporaryPasswordExpiresAt: new Date(
            Date.now() - 60_000,
          ).toISOString(),
        },
      },
    );
    await expect(
      iam.login('expired-temp@example.com', expTemp),
    ).rejects.toThrow(UnauthorizedException);

    // Audit log contains required lifecycle actions with zero plaintext leaks
    const logs = await iam.listAuditLogs(admin, { limit: 100 });
    const actions = logs.items.map((l) => l.action);
    expect(actions).toContain('USER_CREATED');
    expect(actions).toContain('TEMPORARY_CREDENTIAL_GENERATED');
    expect(actions).toContain('CREDENTIAL_EMAIL_SUBMITTED');
    expect(actions).toContain('CREDENTIALS_RESENT');
    expect(actions).toContain('FIRST_LOGIN_AUTHENTICATED');
    expect(actions).toContain('PASSWORD_CHANGE_REQUIRED');
    expect(actions).toContain('PASSWORD_CHANGED');
    expect(actions).toContain('TEMPORARY_CREDENTIAL_EXPIRED');
    const serialized = JSON.stringify(logs.items);
    expect(serialized).not.toContain(firstTemp);
    expect(serialized).not.toContain(secondTemp);
    expect(serialized).not.toContain(newPerm);
  });

  it('enforces Schedule-only access, WhatsApp separation, privilege escalation protection, workspace isolation, and location/dept/ownership scopes after onboarding', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const { admin } = await loginAsAdmin();

    // Scoped account onboarded with Schedule access only (grievances & WhatsApp share denied)
    const schedUser = await createAndOnboard(
      admin,
      {
        name: 'Schedule Viewer',
        email: 'sched-view@example.com',
        role: 'mp',
        permissionDenials: [
          'grievances.view',
          'dashboard.view',
          'schedule.share_whatsapp',
        ],
      },
      'PalnaduOfficeVault!2026',
    );
    expect(hasPermission(schedUser.principal, 'schedule.view')).toBe(true);
    expect(hasPermission(schedUser.principal, 'grievances.view')).toBe(false);
    await expect(
      schedules.sendScheduleToMp(
        { mode: 'daily', templateId: 1, confirmed: true },
        schedUser.principal,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      workspace.list('grievances', schedUser.principal),
    ).rejects.toThrow(ForbiddenException);

    // Delegated admin privilege escalation & self-modification blocked
    const delAdmin = await createAndOnboard(
      admin,
      {
        name: 'Delegated Admin',
        email: 'delegated@example.com',
        role: 'mp',
        permissionGrants: [
          'iam.overview.view',
          'iam.users.view',
          'iam.users.create',
          'iam.users.update',
          'iam.users.reset_password',
          'iam.permissions.manage',
        ],
        permissionDenials: ['grievances.confidential'],
      },
      'ExecutiveGovernanceKey!2026',
    );
    await expect(
      iam.updateUserPermissions(delAdmin.principal, delAdmin.created.user.id, {
        permissionGrants: ['grievances.confidential'],
        permissionDenials: [],
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      iam.suspendUser(delAdmin.principal, legacyMpId),
    ).rejects.toThrow(ForbiddenException);
    await expect(iam.suspendUser(mp, legacyMpId)).rejects.toThrow(
      ForbiddenException,
    );

    // Cross-workspace credential reset & record ID manipulation denied
    const mpBIns = await db.collection('jv_users').insertOne({
      email: 'mpb@example.com',
      name: 'MP B',
      passwordHash: hashPassword('Password123!'),
      role: 'mp',
      workspaceId: 'workspace-b',
      iamManaged: true,
      createdAt: new Date().toISOString(),
    });
    await expect(
      iam.resetUserPassword(delAdmin.principal, mpBIns.insertedId),
    ).rejects.toThrow(NotFoundException);

    const mpBPrincipal = await iam.authenticateToken(
      (await iam.login('mpb@example.com', 'Password123!')).token,
    );
    const recB = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Workspace B Record',
        createdBy: mpBPrincipal.email,
      },
      mpBPrincipal,
    );
    await expect(workspace.get(recB.id, mp)).rejects.toThrow(
      ForbiddenException,
    );

    // Location & RAG isolation enforced cleanly
    const recNrt = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Narasaraopet Citizen',
        detail: 'water pipeline narasaraopet',
        assemblyConstituency: 'Narasaraopet',
        mandal: 'Narasaraopet',
        village: 'Lingamguntla',
        createdBy: mp.email,
      },
      mp,
    );
    const recMacherla = await workspace.create(
      {
        section: 'grievances',
        fullName: 'Macherla Secret Citizen',
        detail: 'water pipeline macherla',
        assemblyConstituency: 'Macherla',
        mandal: 'Macherla',
        village: 'Macherla',
        createdBy: mp.email,
      },
      mp,
    );
    const nrtOfficer = await createAndOnboard(
      admin,
      {
        name: 'NRT Officer',
        email: 'nrt-officer@example.com',
        role: 'mp',
        permissionGrants: ['rag.query'],
        locationScope: {
          mode: 'constituencies',
          constituencies: ['Narasaraopet'],
          mandals: [],
          villages: [],
        },
      },
      'ConstituencyDeskVault!2026',
    );
    const listNrt = await workspace.list('grievances', nrtOfficer.principal);
    expect(listNrt.map((r) => r.id)).toEqual([recNrt.id]);
    await expect(
      workspace.get(recMacherla.id, nrtOfficer.principal),
    ).rejects.toThrow(ForbiddenException);
    const ragRes = await rag.query({ question: 'water' }, nrtOfficer.principal);
    expect(ragRes.answer).not.toContain('Macherla Secret');

    const contactsMacherla = queryContacts({
      assembly: 'Macherla',
      scopeFilter: (row) =>
        recordMatchesLocationScope(
          nrtOfficer.principal.locationScope,
          {
            assemblyConstituency: row.assembly,
            mandal: row.mandal,
            village: row.village,
          },
          getDefaultLocationHierarchy(),
        ),
    });
    expect(contactsMacherla.total).toBe(0);

    // Password helper self-check
    const generated = generateTemporaryPassword(16, [
      'Tester',
      'test@example.com',
    ]);
    expect(generated.length).toBeGreaterThanOrEqual(16);
    expect(
      validateNewPasswordStrength('password1234', { temporaryPassword: 'x' })
        .valid,
    ).toBe(false);
    expect(
      validateNewPasswordStrength('StrongPassphraseForGov2026!').valid,
    ).toBe(true);
    expect(legacyPaId).toBeTruthy();
  });

  it('rejects suspended accounts and revoked sessions immediately', async () => {
    const { admin } = await loginAsAdmin();
    const emailer = createEmailMock();

    const created = await iam.createUser(
      admin,
      {
        name: 'Suspend Target',
        email: 'suspend-target@example.com',
        role: 'mp',
      },
      emailer.fetchMock,
    );
    const temp = extractTempPasswordFromEmail(emailer.sent[0].text);

    await iam.suspendUser(admin, created.user.id);
    await expect(iam.login('suspend-target@example.com', temp)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('persists permission deduplication, location hierarchy checks, and role updates across restarts', async () => {
    const { admin } = await loginAsAdmin();
    const emailer = createEmailMock();

    const created = await iam.createUser(
      admin,
      {
        name: 'Persist Officer',
        email: 'persist-officer@example.com',
        role: 'mp',
        permissionGrants: [
          'grievances.view',
          'grievances.view',
          'schedule.view',
        ],
        locationScope: {
          mode: 'mandals',
          constituencies: ['Vinukonda'],
          mandals: ['Savalyapuram'],
          villages: [],
        },
      },
      emailer.fetchMock,
    );
    expect(created.user.permissionGrants).toEqual([
      'grievances.view',
      'schedule.view',
    ]);

    // Rejects mismatched parent/child location hierarchy cleanly
    await expect(
      iam.updateUserLocations(admin, created.user.id, {
        locationScope: {
          mode: 'mandals',
          constituencies: ['Narasaraopet'],
          mandals: ['Savalyapuram'],
          villages: [],
        },
      }),
    ).rejects.toThrow(BadRequestException);

    // Preserves explicit denials alongside new grants
    const updatedPerms = await iam.updateUserPermissions(
      admin,
      created.user.id,
      {
        role: 'mp',
        permissionGrants: ['news.view', 'news.view'],
        permissionDenials: ['dashboard.view'],
      },
    );
    expect(updatedPerms.permissionGrants).toEqual(['news.view']);
    expect(updatedPerms.permissionDenials).toEqual(['dashboard.view']);
    expect(updatedPerms.effectivePermissions).toContain('news.view');
    expect(updatedPerms.effectivePermissions).not.toContain('dashboard.view');

    // Simulates backend restart with a fresh IamService instance against same DB store
    const restartedIam = new IamService(db, config);
    const persisted = await restartedIam.getUserById(admin, created.user.id);
    expect(persisted.effectivePermissions).toContain('news.view');
    expect(persisted.effectivePermissions).not.toContain('dashboard.view');
    expect(persisted.locationScope.mandals).toEqual(['Savalyapuram']);
  });

  it('isolates IAM recipient from REPORT_RECIPIENTS, classifies failures accurately, and falls back to SMTP on Resend 403', async () => {
    const { deliverCredentialEmail, sanitizeEmailErrorMessage } =
      await import('./iam-email');

    const prevRecipients = process.env.REPORT_RECIPIENTS;
    process.env.REPORT_RECIPIENTS = 'news-only-digest@gmail.com';
    const { admin } = await loginAsAdmin();
    const emailer = createEmailMock();
    await iam.createUser(
      admin,
      {
        name: 'Isolated Recipient',
        email: 'staff-isolated@gmail.com',
        role: 'mp',
      },
      emailer.fetchMock,
    );
    expect(emailer.sent[0].to).toEqual(['staff-isolated@gmail.com']);
    expect(emailer.sent[0].to).not.toContain('news-only-digest@gmail.com');
    if (prevRecipients === undefined) delete process.env.REPORT_RECIPIENTS;
    else process.env.REPORT_RECIPIENTS = prevRecipients;

    const sanitized403 = sanitizeEmailErrorMessage(
      'resend_http_403: {"message":"You can only send testing emails to your own email address (owner@gmail.com). To send emails to other recipients, please verify a domain at resend.com/domains"}',
    );
    expect(sanitized403).toContain(
      'sender domain onboarding@resend.dev is not verified',
    );
    expect(sanitized403).not.toContain('re_');

    // Sandbox 403 from Resend automatically falls back to SMTP when SMTP is configured
    const smtpSent: string[] = [];
    const fallbackResult = await deliverCredentialEmail(
      {
        to: 'staff.member@gmail.com',
        subject: 'JanaVignanam – Your Account Login Credentials',
        text: 'Temp pass test',
        html: '<p>Temp pass test</p>',
        operationType: 'resend_credentials',
      },
      {
        env: {
          EMAIL_ENABLED: 'true',
          RESEND_API_KEY: 're_test_key',
          SMTP_FROM_EMAIL: 'onboarding@resend.dev',
          SMTP_FROM_NAME: 'JanaVignanam Administration',
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '465',
          SMTP_USE_SSL: 'true',
          SMTP_USERNAME: 'office@gmail.com',
          SMTP_PASSWORD: 'app-password',
        },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              message:
                'You can only send testing emails to your own email address (owner@gmail.com). To send emails to other recipients, please verify a domain at resend.com/domains',
            }),
            { status: 403 },
          ),
        smtpSender: async (cfg, input) => {
          expect(cfg.secure).toBe(true);
          expect(cfg.fromName).toBe('JanaVignanam Administration');
          smtpSent.push(`${cfg.fromEmail}->${input.to}`);
          return {
            submitted: true,
            provider: 'smtp',
            providerId: null,
            error: null,
            errorCode: null,
            diagnostics: {
              operationType: 'resend_credentials',
              emailProvider: 'smtp',
              errorCode: null,
              errorMessage: null,
              providerMessageId: null,
              attemptTimestamp: new Date().toISOString(),
              submissionStatus: 'submitted',
              retryCount: 0,
            },
          };
        },
      },
    );
    expect(fallbackResult.submitted).toBe(true);
    expect(fallbackResult.provider).toBe('smtp');
    expect(fallbackResult.diagnostics.emailProvider).toBe('smtp');
    expect(fallbackResult.diagnostics.operationType).toBe('resend_credentials');
    expect(smtpSent).toEqual(['office@gmail.com->staff.member@gmail.com']);

    // AggregateError with empty .message (e.g., Node 24 ENETUNREACH/ECONNREFUSED) surfaces exact socket error codes cleanly
    const { classifyEmailFailure } = await import('./iam-email');
    const aggErr = new AggregateError(
      [
        Object.assign(new Error('connect ENETUNREACH'), {
          code: 'ENETUNREACH',
        }),
        Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      ],
      '',
    );
    const classifiedAgg = classifyEmailFailure(aggErr);
    expect(classifiedAgg.code).toBe('SMTP_CONNECTION_TIMEOUT');
    expect(classifiedAgg.message).toContain('ENETUNREACH');
    expect(classifiedAgg.message).toContain('ETIMEDOUT');
  });

  it('delivers single-use WhatsApp activation links, enforces number/consent/uniqueness, handles 24h window & template status, tracks webhooks, recovers failed MP user, and activates password securely', async () => {
    process.env.IAM_CREDENTIAL_DELIVERY_CHANNEL = 'whatsapp';
    process.env.WHATSAPP_ENABLED = 'true';
    process.env.WHATSAPP_ACCESS_TOKEN = 'test-meta-token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '100200300';
    process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = '999888777';
    process.env.WHATSAPP_IAM_TEMPLATE_NAME = 'jv_iam_account_activation';
    process.env.WHATSAPP_IAM_TEMPLATE_LANGUAGE = 'en';

    const { admin } = await loginAsAdmin();

    // 1. Validation & consent checks
    await expect(
      iam.createUser(admin, {
        name: 'Bad Phone',
        email: 'badphone@example.com',
        whatsappNumber: '12345',
        whatsappOwnershipConfirmed: true,
        role: 'mp',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      iam.createUser(admin, {
        name: 'No Consent',
        email: 'noconsent@example.com',
        whatsappNumber: '9876543210',
        whatsappOwnershipConfirmed: false,
        role: 'mp',
      }),
    ).rejects.toThrow(BadRequestException);

    // 2. Closed 24h window + PENDING template => graceful awaiting_template_approval without free-form text
    const pendingTemplateFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/message_templates')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'tpl_1',
                name: 'jv_iam_account_activation',
                status: 'PENDING',
                category: 'UTILITY',
                language: 'en',
              },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected outbound send when template PENDING: ${url}`);
    };

    const pendingUserRes = await iam.createUser(
      admin,
      {
        name: 'Pending Template MP User',
        email: 'pending-wa-pa@example.com',
        whatsappNumber: '9876543210',
        whatsappOwnershipConfirmed: true,
        role: 'mp',
        permissionDenials: ['grievances.view'],
      },
      pendingTemplateFetch,
    );
    expect(pendingUserRes.user.whatsappNumberMasked).toBe('+91 ••••••3210');
    expect(pendingUserRes.whatsappDelivery?.status).toBe(
      'awaiting_template_approval',
    );
    expect(pendingUserRes.whatsappDelivery?.message).toBe(
      'WhatsApp account activation is temporarily unavailable because the onboarding template is awaiting Meta approval.',
    );

    // 3. Duplicate WhatsApp number rejected across accounts (even with +91 prefix variants)
    await expect(
      iam.createUser(
        admin,
        {
          name: 'Dup WhatsApp',
          email: 'dup-wa@example.com',
          whatsappNumber: '+91 9876543210',
          whatsappOwnershipConfirmed: true,
          role: 'mp',
        },
        pendingTemplateFetch,
      ),
    ).rejects.toThrow(ConflictException);

    // 4. Open 24h window allows immediate permitted session message even while template is PENDING
    await db.collection('whatsapp_webhook_events').insertOne({
      event_category: 'message',
      sender_wa_id: '919876543210',
      message_timestamp: String(Math.floor(Date.now() / 1000) - 60),
      received_at: new Date().toISOString(),
    });
    const sentWaMessages: Array<{
      to: string;
      type: string;
      bodyText?: string;
      templateName?: string;
      buttonToken?: string;
    }> = [];
    const openWindowFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/message_templates')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'tpl_1',
                name: 'jv_iam_account_activation',
                status: 'PENDING',
                category: 'UTILITY',
                language: 'en',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/messages')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          to: string;
          type: string;
          text?: { body: string };
          template?: {
            name: string;
            components?: Array<{
              type: string;
              parameters?: Array<{ text?: string }>;
            }>;
          };
        };
        sentWaMessages.push({
          to: body.to,
          type: body.type,
          bodyText: body.text?.body,
          templateName: body.template?.name,
        });
        return new Response(
          JSON.stringify({
            messages: [{ id: `wamid.open.${sentWaMessages.length}` }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const resendOpenRes = await iam.resendCredentials(
      admin,
      pendingUserRes.user.id,
      openWindowFetch,
    );
    expect(resendOpenRes.whatsappDelivery?.sent).toBe(true);
    expect(resendOpenRes.whatsappDelivery?.status).toBe('submitted');
    expect(sentWaMessages[0].to).toBe('919876543210');
    expect(sentWaMessages[0].type).toBe('text');
    expect(sentWaMessages[0].bodyText).toContain(
      'https://janavignanam-three.vercel.app/activate-account/',
    );

    const openMatch = /\/activate-account\/([^\s]+)/.exec(
      sentWaMessages[0].bodyText || '',
    );
    expect(openMatch?.[1]).toBeTruthy();
    const firstToken = openMatch![1];

    // 5. Webhook updates delivery status monotonically & idempotently (sent -> delivered -> read; out-of-order sent ignored)
    await iam.handleWhatsAppStatusWebhook({
      event_category: 'status',
      event_type: 'sent',
      waba_id: '999888777',
      phone_number_id: '100200300',
      display_phone_number: null,
      change_field: 'messages',
      sender_wa_id: '919876543210',
      sender_profile_name: null,
      message_id: 'wamid.open.1',
      message_timestamp: null,
      message_text: null,
      status: 'sent',
      error_codes: [],
      media_ids: [],
      interactive_response: null,
      template_status: null,
      raw_change: {},
    });
    await iam.handleWhatsAppStatusWebhook({
      event_category: 'status',
      event_type: 'delivered',
      waba_id: '999888777',
      phone_number_id: '100200300',
      display_phone_number: null,
      change_field: 'messages',
      sender_wa_id: '919876543210',
      sender_profile_name: null,
      message_id: 'wamid.open.1',
      message_timestamp: null,
      message_text: null,
      status: 'delivered',
      error_codes: [],
      media_ids: [],
      interactive_response: null,
      template_status: null,
      raw_change: {},
    });
    // Out-of-order stale 'sent' should not downgrade 'delivered'
    await iam.handleWhatsAppStatusWebhook({
      event_category: 'status',
      event_type: 'sent',
      waba_id: '999888777',
      phone_number_id: '100200300',
      display_phone_number: null,
      change_field: 'messages',
      sender_wa_id: '919876543210',
      sender_profile_name: null,
      message_id: 'wamid.open.1',
      message_timestamp: null,
      message_text: null,
      status: 'sent',
      error_codes: [],
      media_ids: [],
      interactive_response: null,
      template_status: null,
      raw_change: {},
    });
    const afterWebhook = await iam.getUserById(admin, pendingUserRes.user.id);
    expect(afterWebhook.whatsappDeliveryStatus).toBe('delivered');

    // 6. Closed 24h window + APPROVED template sends jv_iam_account_activation and invalidates previous token
    const closedPhone = '919123456789';
    const approvedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/message_templates')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'tpl_1',
                name: 'jv_iam_account_activation',
                status: 'APPROVED',
                category: 'UTILITY',
                language: 'en',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/messages')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          to: string;
          type: string;
          template?: {
            name: string;
            components?: Array<{
              type: string;
              sub_type?: string;
              parameters?: Array<{ text?: string }>;
            }>;
          };
        };
        const btnComp = body.template?.components?.find(
          (c) => c.type === 'button' && c.sub_type === 'url',
        );
        sentWaMessages.push({
          to: body.to,
          type: body.type,
          templateName: body.template?.name,
          buttonToken: btnComp?.parameters?.[0]?.text,
        });
        return new Response(
          JSON.stringify({
            messages: [{ id: `wamid.tpl.${sentWaMessages.length}` }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const closedUserRes = await iam.createUser(
      admin,
      {
        name: 'Closed Window Officer',
        email: 'closed-wa-officer@example.com',
        whatsappNumber: '+91 9123456789',
        whatsappOwnershipConfirmed: true,
        role: 'mp',
        permissionDenials: ['grievances.view', 'dashboard.view'],
      },
      approvedFetch,
    );
    expect(closedUserRes.whatsappDelivery?.sent).toBe(true);
    const tplMsg = sentWaMessages[sentWaMessages.length - 1];
    expect(tplMsg.to).toBe(closedPhone);
    expect(tplMsg.type).toBe('template');
    expect(tplMsg.templateName).toBe('jv_iam_account_activation');
    expect(tplMsg.buttonToken).toBeTruthy();

    // Ensure raw token is never exposed in API response, DB user doc, or audit logs
    const secondToken = tplMsg.buttonToken!;
    expect(JSON.stringify(closedUserRes)).not.toContain(secondToken);
    const waAudits = await iam.listAuditLogs(admin, { limit: 50 });
    expect(JSON.stringify(waAudits.items)).not.toContain(secondToken);

    // 7. Verify & complete single-use activation, then confirm replay fails & login works with assigned permissions
    const verified = await iam.verifyActivationToken(secondToken);
    expect(verified.email).toBe('closed-wa-officer@example.com');
    expect(verified.fullName).toBe('Closed Window Officer');

    await expect(
      iam.completeActivation({
        token: secondToken,
        newPassword: 'short',
        confirmPassword: 'short',
      }),
    ).rejects.toThrow(BadRequestException);

    const activated = await iam.completeActivation({
      token: secondToken,
      newPassword: 'WhatsAppActivatedVault!2026',
      confirmPassword: 'WhatsAppActivatedVault!2026',
    });
    expect(activated.activated).toBe(true);
    expect(activated.user.effectivePermissions).toContain('schedule.view');
    expect(activated.user.effectivePermissions).not.toContain(
      'grievances.view',
    );
    expect(activated.user.mustChangePassword).toBe(false);

    // Single-use replay is blocked cleanly
    await expect(iam.verifyActivationToken(secondToken)).rejects.toThrow(
      BadRequestException,
    );

    // First token on pendingUserRes still works once, and cannot resend after completed
    const pendingVerified = await iam.verifyActivationToken(firstToken);
    expect(pendingVerified.email).toBe('pending-wa-pa@example.com');
    await iam.completeActivation({
      token: firstToken,
      newPassword: 'ConstituencyVault#2026!',
      confirmPassword: 'ConstituencyVault#2026!',
    });
    await expect(
      iam.resendCredentials(admin, pendingUserRes.user.id, approvedFetch),
    ).rejects.toThrow(BadRequestException);

    // 8. Existing failed email account recovery: Edit adds WhatsApp number while preserving role/permissions -> Resend via WhatsApp succeeds
    process.env.IAM_CREDENTIAL_DELIVERY_CHANNEL = 'email';
    const failEmailer = createEmailMock({ fail: true });
    const legacyFailed = await iam.createUser(
      admin,
      {
        name: 'Legacy Failed MP User',
        email: 'legacy-failed@example.com',
        role: 'mp',
        permissionDenials: ['events.view'],
      },
      failEmailer.fetchMock,
    );
    expect(legacyFailed.user.credentialDeliveryStatus).toBe('failed');
    process.env.IAM_CREDENTIAL_DELIVERY_CHANNEL = 'whatsapp';

    const edited = await iam.updateUser(admin, legacyFailed.user.id, {
      whatsappNumber: '9988776655',
      whatsappOwnershipConfirmed: true,
    });
    expect(edited.id).toBe(legacyFailed.user.id);
    expect(edited.credentialDeliveryStatus).toBe('failed');
    expect(edited.effectivePermissions).not.toContain('events.view');

    const recovered = await iam.resendCredentials(
      admin,
      legacyFailed.user.id,
      approvedFetch,
    );
    expect(recovered.whatsappDelivery?.sent).toBe(true);
    expect(recovered.user.effectivePermissions).not.toContain('events.view');
  });

  it('supports username or email login, enforces first-login password change, invalidates temp password, and separates MP vs Admin roles', async () => {
    const mockDb = createInMemoryDb();
    const iam = new IamService(mockDb as unknown as DatabaseService);

    const adminTempPw = generateTemporaryPassword(18, ['admin']);
    const mpTempPw = generateTemporaryPassword(18, ['mpnarsaraopet']);

    await mockDb.collection('jv_users').insertOne({
      _id: 'usr-iso-admin',
      username: 'iso_admin',
      email: 'iso_admin',
      name: 'Administrator',
      role: 'superadmin',
      workspaceId: 'default',
      status: 'active',
      mustChangePassword: true,
      onboardingCompleted: false,
      temporaryPasswordExpiresAt: null,
      passwordHash: hashPassword(adminTempPw),
      iamManaged: true,
      locationScope: {
        mode: 'workspace',
        constituencies: [],
        mandals: [],
        villages: [],
        recordIds: [],
      },
      departmentScope: { mode: 'all', departments: [] },
      recordScope: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await mockDb.collection('jv_users').insertOne({
      _id: 'usr-iso-mp',
      username: 'iso_mp',
      email: 'iso_mp@example.com',
      name: 'MP Test',
      role: 'mp',
      workspaceId: 'default',
      status: 'active',
      mustChangePassword: true,
      onboardingCompleted: false,
      temporaryPasswordExpiresAt: null,
      passwordHash: hashPassword(mpTempPw),
      iamManaged: true,
      locationScope: {
        mode: 'workspace',
        constituencies: [],
        mandals: [],
        villages: [],
        recordIds: [],
      },
      departmentScope: { mode: 'all', departments: [] },
      recordScope: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 1. Admin logs in with username -> onboardingRequired=true, blocks API until password changed
    const adminFirst = await iam.login('iso_admin', adminTempPw);
    expect(adminFirst.onboardingRequired).toBe(true);
    expect(adminFirst.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(adminFirst.user.effectivePermissions).toEqual([]);
    await expect(iam.authenticateToken(adminFirst.token)).rejects.toThrow(
      /must change your temporary password/i,
    );

    // Env platform fallback cannot bypass DB-managed admin account
    await expect(iam.loginPlatformAdmin('iso_admin')).rejects.toThrow();

    // 2. MP logs in with email -> onboardingRequired=true, blocks API until password changed
    const mpFirst = await iam.login('iso_mp@example.com', mpTempPw);
    expect(mpFirst.onboardingRequired).toBe(true);
    expect(mpFirst.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await expect(iam.authenticateToken(mpFirst.token)).rejects.toThrow(
      /must change your temporary password/i,
    );

    // 3. Complete password change lifecycle on isolated test accounts
    const adminOnbPrincipal = await iam.authenticateToken(adminFirst.token, {
      allowOnboarding: true,
    });
    const adminNewPw = 'AdminSecureVault#2027!';
    const adminChanged = await iam.changePassword(adminOnbPrincipal, {
      currentPassword: adminTempPw,
      newPassword: adminNewPw,
      confirmPassword: adminNewPw,
    });
    expect(adminChanged.changed).toBe(true);
    expect(adminChanged.user.mustChangePassword).toBe(false);
    expect(adminChanged.user.isSuperAdmin).toBe(true);
    expect(adminChanged.user.effectivePermissions).toContain(
      'iam.overview.view',
    );
    expect(adminChanged.user.effectivePermissions).toContain(
      'admin.fetch.view',
    );

    // Old temp password & previous onboarding token are invalidated
    await expect(iam.login('iso_admin', adminTempPw)).rejects.toThrow();
    await expect(
      iam.authenticateToken(adminFirst.token, { allowOnboarding: true }),
    ).rejects.toThrow();

    const adminRelogin = await iam.login('iso_admin', adminNewPw);
    expect(adminRelogin.onboardingRequired).toBeUndefined();
    expect(adminRelogin.user.role).toBe('superadmin');

    const mpOnbPrincipal = await iam.authenticateToken(mpFirst.token, {
      allowOnboarding: true,
    });
    const mpNewPw = 'MpNarasaraopetVault!2027';
    const mpChanged = await iam.changePassword(mpOnbPrincipal, {
      currentPassword: mpTempPw,
      newPassword: mpNewPw,
      confirmPassword: mpNewPw,
    });
    expect(mpChanged.user.role).toBe('mp');
    expect(mpChanged.user.workspaceId).toBe('default');
    expect(mpChanged.user.effectivePermissions).toContain('dashboard.view');
    expect(mpChanged.user.effectivePermissions).toContain('office_data.view');
    expect(mpChanged.user.effectivePermissions).toContain('birthdays.view');
    expect(mpChanged.user.effectivePermissions).toContain('settings.view');
    expect(mpChanged.user.effectivePermissions).not.toContain(
      'iam.overview.view',
    );
    expect(mpChanged.user.effectivePermissions).not.toContain(
      'admin.fetch.view',
    );
    await expect(iam.login('iso_mp@example.com', mpTempPw)).rejects.toThrow();
  });
});
