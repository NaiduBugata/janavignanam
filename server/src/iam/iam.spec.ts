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
  });

  afterAll(() => {
    process.env = prevEnv;
  });

  it('preserves existing legacy MP and PA logins without forcing temporary onboarding', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    expect(mpLogin.onboardingRequired).toBeUndefined();
    expect(mpLogin.user.role).toBe('mp');
    expect(mpLogin.user.workspaceId).toBe('default');
    expect(mpLogin.user.isProtectedOwner).toBe(true);
    expect(mpLogin.user.effectivePermissions).toContain('iam.users.create');
    expect(mpLogin.user.effectivePermissions).toContain(
      'schedule.share_whatsapp',
    );

    const paLogin = await iam.login('pa@example.com', 'Password123!');
    expect(paLogin.onboardingRequired).toBeUndefined();
    expect(paLogin.user.role).toBe('pa');
    expect(paLogin.user.effectivePermissions).toContain('schedule.view');
    expect(paLogin.user.effectivePermissions).not.toContain('iam.users.view');
  });

  it('automatically generates 16+ char temp passwords, hashes them cleanly, and sends the exact welcome email', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const emailer = createEmailMock();

    const pa1Res = await iam.createUser(
      mp,
      {
        name: 'Kiran Kumar',
        email: 'pa1@example.com',
        designation: 'Personal Assistant',
        role: 'pa',
        idempotencyKey: 'create-pa1-key',
      },
      emailer.fetchMock,
    );

    // Multiple PAs supported & duplicate double-click idempotent
    const pa1Retry = await iam.createUser(
      mp,
      {
        name: 'Kiran Kumar',
        email: 'pa1@example.com',
        designation: 'Personal Assistant',
        role: 'pa',
        idempotencyKey: 'create-pa1-key',
      },
      emailer.fetchMock,
    );
    expect(pa1Retry.user.id).toBe(pa1Res.user.id);
    expect(emailer.sent).toHaveLength(1);

    await iam.createUser(
      mp,
      {
        name: 'Second PA',
        email: 'pa2@example.com',
        role: 'pa',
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
    expect(mail.text).toContain('Designation: Personal Assistant');
    expect(mail.text).toContain('Assigned Role: Personal Assistant');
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

    const logs = await iam.listAuditLogs(mp, { limit: 50 });
    expect(JSON.stringify(logs.items)).not.toContain(extractedTemp);

    // Delivery status tracking confirms 'submitted' -> 'delivered' only via Resend tracking check
    const tracked = await iam.checkEmailDeliveryStatus(
      mp,
      pa1Res.user.id,
      emailer.fetchMock,
    );
    expect(tracked.user.credentialDeliveryStatus).toBe('delivered');

    // Duplicate email rejected cleanly
    await expect(
      iam.createUser(
        mp,
        { name: 'Dup PA', email: 'PA1@example.com', role: 'pa' },
        emailer.fetchMock,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('keeps created user intact and marks delivery failed when email provider fails', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const failingEmailer = createEmailMock({ fail: true });

    const res = await iam.createUser(
      mp,
      {
        name: 'Outage Staff',
        email: 'outage@example.com',
        role: 'constituency_officer',
      },
      failingEmailer.fetchMock,
    );
    expect(res.user.credentialDeliveryStatus).toBe('failed');
    expect(res.emailDelivery.emailSent).toBe(false);
    expect(res.emailDelivery.message).toBe(
      'User account created successfully, but credential email delivery failed. Please use Resend Credentials.',
    );
    const fetched = await iam.getUserById(mp, res.user.id);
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
      const mpLogin = await iam.login('mp@example.com', 'Password123!');
      const mp = await iam.authenticateToken(mpLogin.token);
      const emailer = createEmailMock();

      await iam.createUser(
        mp,
        {
          name: 'Schedule PA',
          email: 'sched-onboard@example.com',
          role: 'pa',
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
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const emailer = createEmailMock();

    const created = await iam.createUser(
      mp,
      {
        name: 'Resend Staff',
        email: 'resend-staff@example.com',
        role: 'viewer',
        permissionGrants: ['schedule.view'],
      },
      emailer.fetchMock,
    );
    const firstTemp = extractTempPasswordFromEmail(emailer.sent[0].text);

    // Resend credentials generates a new temp password and invalidates the old one
    const resent = await iam.resendCredentials(
      mp,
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
      iam.resendCredentials(mp, created.user.id, emailer.fetchMock),
    ]);
    expect(changeRes.status).toBe('fulfilled');
    expect(resendRes.status).toBe('rejected');
    // Because changePassword ran first in user lock, resendCredentials saw onboardingCompleted=true and refused!
    const refreshed = await iam.getUserById(mp, created.user.id);
    expect(refreshed.mustChangePassword).toBe(false);
    expect(refreshed.onboardingCompleted).toBe(true);
    const finalLogin = await iam.login('resend-staff@example.com', newPerm);
    expect(finalLogin.user.email).toBe('resend-staff@example.com');

    // Resend credentials after onboarding completed rejects cleanly
    await expect(
      iam.resendCredentials(mp, created.user.id, emailer.fetchMock),
    ).rejects.toThrow(BadRequestException);

    // Expired temporary password rejected on login and audited
    const expUser = await iam.createUser(
      mp,
      {
        name: 'Expired Temp',
        email: 'expired-temp@example.com',
        role: 'viewer',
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
    const logs = await iam.listAuditLogs(mp, { limit: 100 });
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

    // Schedule-only viewer onboarded properly
    const schedUser = await createAndOnboard(
      mp,
      {
        name: 'Schedule Viewer',
        email: 'sched-view@example.com',
        role: 'viewer',
        permissionGrants: ['schedule.view'],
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
      mp,
      {
        name: 'Delegated Admin',
        email: 'delegated@example.com',
        role: 'viewer',
        permissionGrants: [
          'iam.overview.view',
          'iam.users.view',
          'iam.users.create',
          'iam.users.update',
          'iam.permissions.manage',
        ],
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
    await expect(iam.resetUserPassword(mp, mpBIns.insertedId)).rejects.toThrow(
      NotFoundException,
    );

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
      mp,
      {
        name: 'NRT Officer',
        email: 'nrt-officer@example.com',
        role: 'constituency_officer',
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
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const emailer = createEmailMock();

    const created = await iam.createUser(
      mp,
      {
        name: 'Suspend Target',
        email: 'suspend-target@example.com',
        role: 'pa',
      },
      emailer.fetchMock,
    );
    const temp = extractTempPasswordFromEmail(emailer.sent[0].text);

    await iam.suspendUser(mp, created.user.id);
    await expect(iam.login('suspend-target@example.com', temp)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('persists permission deduplication, location hierarchy checks, and role updates across restarts', async () => {
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const emailer = createEmailMock();

    const created = await iam.createUser(
      mp,
      {
        name: 'Persist Officer',
        email: 'persist-officer@example.com',
        role: 'viewer',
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
      iam.updateUserLocations(mp, created.user.id, {
        locationScope: {
          mode: 'mandals',
          constituencies: ['Narasaraopet'],
          mandals: ['Savalyapuram'],
          villages: [],
        },
      }),
    ).rejects.toThrow(BadRequestException);

    // Preserves explicit denials alongside new grants
    const updatedPerms = await iam.updateUserPermissions(mp, created.user.id, {
      role: 'pa',
      permissionGrants: ['news.view', 'news.view'],
      permissionDenials: ['dashboard.view'],
    });
    expect(updatedPerms.permissionGrants).toEqual(['news.view']);
    expect(updatedPerms.permissionDenials).toEqual(['dashboard.view']);
    expect(updatedPerms.effectivePermissions).toContain('news.view');
    expect(updatedPerms.effectivePermissions).not.toContain('dashboard.view');

    // Simulates backend restart with a fresh IamService instance against same DB store
    const restartedIam = new IamService(db, config);
    const persisted = await restartedIam.getUserById(mp, created.user.id);
    expect(persisted.effectivePermissions).toContain('news.view');
    expect(persisted.effectivePermissions).not.toContain('dashboard.view');
    expect(persisted.locationScope.mandals).toEqual(['Savalyapuram']);
  });

  it('isolates IAM recipient from REPORT_RECIPIENTS, classifies failures accurately, and falls back to SMTP on Resend 403', async () => {
    const { deliverCredentialEmail, sanitizeEmailErrorMessage } =
      await import('./iam-email');

    const prevRecipients = process.env.REPORT_RECIPIENTS;
    process.env.REPORT_RECIPIENTS = 'news-only-digest@gmail.com';
    const mpLogin = await iam.login('mp@example.com', 'Password123!');
    const mp = await iam.authenticateToken(mpLogin.token);
    const emailer = createEmailMock();
    await iam.createUser(
      mp,
      {
        name: 'Isolated Recipient',
        email: 'staff-isolated@gmail.com',
        role: 'viewer',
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
    expect(sanitized403).toContain('sender domain onboarding@resend.dev is not verified');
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
        Object.assign(new Error('connect ENETUNREACH'), { code: 'ENETUNREACH' }),
        Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      ],
      '',
    );
    const classifiedAgg = classifyEmailFailure(aggErr);
    expect(classifiedAgg.code).toBe('SMTP_CONNECTION_TIMEOUT');
    expect(classifiedAgg.message).toContain('ENETUNREACH');
    expect(classifiedAgg.message).toContain('ETIMEDOUT');
  });
});
