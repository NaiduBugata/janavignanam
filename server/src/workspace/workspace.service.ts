import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { ObjectId } from 'mongodb';
import { DatabaseService } from '../database/database.service';
import {
  demoProjectDocs,
  isDemoDataEnabled,
  isDemoDoc,
} from '../admin/demo-data';
import {
  assignDesk,
  DEPARTMENT_WHATSAPP,
  isMenuFiling,
  DESKS,
  GENERAL_DESK,
  leaderApproval,
  messageLanguage,
  raiserApproval,
} from '../chatbot/grievance-priority';
import { phoneForName } from '../whatsapp/whatsapp.audience';
import {
  recordOutboundAttempt,
  sendReplyList,
  sendTemplateMessage,
  sendTextMessage,
  WhatsAppSendError,
} from '../whatsapp/whatsapp.send';
import {
  CASE_SECTIONS,
  TRACKED_SECTIONS,
  WORKSPACE_SECTIONS,
  type WorkspaceSection,
} from './workspace.dto';
import {
  GrokScannerService,
  type GrievanceExtractedData,
  type GrokScanResult,
} from './grok-scanner.service';
import { AdminAuthService } from '../admin/auth/admin-auth.service';
import { IamService } from '../iam/iam.service';
import {
  authorizeRecordAccess,
  buildAuthenticatedPrincipal,
  hasAnyPermission,
  hasPermission,
  isAccountExpired,
  recordMatchesDepartmentScope,
  type AuthenticatedPrincipal,
} from '../iam/iam.policy';
import {
  getDefaultLocationHierarchy,
  recordMatchesLocationScope,
} from '../iam/iam-locations';
import {
  combinedPdf,
  defaultStages,
  recordsWorkbook,
  reportPdf,
  STAGE_NAMES,
  type ProgressStage,
  type ReportRow,
} from './progress-report';

const USERS = 'jv_users';
const RECORDS = 'jv_records';

export interface WorkspaceUser {
  id: string;
  email: string;
  name: string;
  role?: string;
  roleName?: string;
  workspaceId?: string;
  effectivePermissions?: string[];
  mustChangePassword?: boolean;
  isProtectedOwner?: boolean;
  isSuperAdmin?: boolean;
}

function sectionPerms(section: WorkspaceSection): {
  view: string;
  create: string;
  update: string;
  updateOwn?: string;
  delete: string;
  confidential?: string;
} {
  switch (section) {
    case 'grievances':
      return {
        view: 'grievances.view',
        create: 'grievances.create',
        update: 'grievances.update',
        updateOwn: 'grievances.update_own',
        delete: 'grievances.delete',
        confidential: 'grievances.confidential',
      };
    case 'projects':
      return {
        view: 'projects.view',
        create: 'projects.create',
        update: 'projects.update',
        updateOwn: 'projects.update_own',
        delete: 'projects.delete',
      };
    case 'campaigns':
      return {
        view: 'campaigns.view',
        create: 'campaigns.create',
        update: 'campaigns.update',
        updateOwn: 'campaigns.update_own',
        delete: 'campaigns.delete',
      };
    case 'events':
      return {
        view: 'events.view',
        create: 'events.create',
        update: 'events.update',
        updateOwn: 'events.update_own',
        delete: 'events.delete',
      };
    case 'visits':
    case 'schedules':
      return {
        view: 'schedule.view',
        create: 'schedule.create',
        update: 'schedule.update',
        delete: 'events.delete',
      };
    default:
      return {
        view: 'dashboard.view',
        create: 'grievances.create',
        update: 'grievances.update',
        delete: 'grievances.delete',
      };
  }
}

export interface ProgressHistoryEntry {
  timestamp: string;
  status: string;
  remarks: string;
  department: string;
  stages?: ProgressStage[];
}

export interface SaveProgressInput {
  stages?: ProgressStage[];
  status?: string;
  remarks?: string;
  department?: string;
  deadline?: string;
  /** Status label sent to the person who raised the grievance. */
  notifyStatus?: string;
}

export interface GrievanceDocument {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  status: 'processing' | 'completed' | 'failed';
  extractedText?: string;
  structuredData?: GrievanceExtractedData;
  errorMessage?: string;
  fileData?: string;
}

export interface WorkspaceRecord {
  id: string;
  section: WorkspaceSection;
  title: string;
  detail: string;
  status: string;
  date: string;
  createdBy: string;
  followUpDepartment: string;
  srNumber: string;
  fullName: string;
  contactNumber: string;
  address: string;
  email: string;
  village: string;
  mandal: string;
  division: string;
  assemblyConstituency: string;
  dateOfVisit: string;
  referenceName: string;
  referenceNumber: string;
  categories: string[];
  others: string;
  actionTaken: string;
  actionToBeTaken: string;
  assignedOfficer: string;
  assignedOfficerPhone?: string;
  issueDetail?: string;
  resolutionStatus: string;
  deadline: string;
  place: string;
  visitDate: string;
  visitTime: string;
  leadPhone: string;
  designation?: string;
  followUpKind?: string;
  progressToken: string;
  progressStages: ProgressStage[];
  progressUpdatedAt: string;
  remarks?: string;
  progressRemarks?: string;
  progressHistory?: ProgressHistoryEntry[];
  department: string;
  leader: string;
  workStartedNotifiedAt?: string;
  scannedDocuments?: GrievanceDocument[];
}

type CaseInput = {
  srNumber?: string;
  fullName?: string;
  contactNumber?: string;
  address?: string;
  email?: string;
  village?: string;
  mandal?: string;
  division?: string;
  assemblyConstituency?: string;
  dateOfVisit?: string;
  referenceName?: string;
  referenceNumber?: string;
  categories?: string[];
  others?: string;
  actionTaken?: string;
  actionToBeTaken?: string;
  assignedOfficer?: string;
  assignedOfficerPhone?: string;
  issueDetail?: string;
  resolutionStatus?: string;
  deadline?: string;
  place?: string;
  visitDate?: string;
  visitTime?: string;
  leadPhone?: string;
  designation?: string;
  followUpKind?: string;
};

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    private readonly grokScanner: GrokScannerService = new GrokScannerService(
      config,
    ),
    @Optional() private readonly iam?: IamService,
    @Optional() private readonly adminAuth?: AdminAuthService,
  ) {}

  async register(
    email: string,
    password: string,
    name?: string,
  ): Promise<{ token: string; user: WorkspaceUser }> {
    await this.ready();
    const normalized = email.trim().toLowerCase();
    const existing = await this.db
      .collection(USERS)
      .findOne({ email: normalized });
    if (existing)
      throw new ConflictException('An account with this email already exists');
    const display = (name || normalized.split('@')[0]).trim();
    const inserted = await this.db.collection(USERS).insertOne({
      email: normalized,
      name: display,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    });
    const user = {
      id: String(inserted.insertedId),
      email: normalized,
      name: display,
    };
    return { token: this.sign(user.id), user };
  }

  async login(
    email: string,
    password: string,
    userAgent = '',
  ): Promise<{ token: string; user: WorkspaceUser }> {
    if (this.iam) {
      try {
        return await this.iam.login(email, password, userAgent);
      } catch (err) {
        if (
          err instanceof UnauthorizedException &&
          this.adminAuth?.verifyCredentials(email, password)
        ) {
          return this.iam.loginPlatformAdmin(email, userAgent);
        }
        throw err;
      }
    }
    await this.ready();
    const normalized = email.trim().toLowerCase();
    let doc = await this.db.collection(USERS).findOne({ email: normalized });
    if (!doc) {
      doc = await this.db.collection(USERS).findOne({ username: normalized });
    }
    if (!doc || !verifyPassword(password, String(doc.passwordHash || ''))) {
      throw new UnauthorizedException(
        'Username, email, or password is incorrect',
      );
    }
    const principal = buildAuthenticatedPrincipal(doc, null);
    if (principal.status !== 'active') {
      throw new UnauthorizedException('Account is not active');
    }
    if (isAccountExpired(principal.accessExpiresAt)) {
      throw new UnauthorizedException('Account access has expired');
    }
    const user: WorkspaceUser = {
      id: principal.id,
      email: principal.email,
      name: principal.name,
      role: principal.role,
      roleName: principal.roleName,
      workspaceId: principal.workspaceId,
      effectivePermissions: principal.effectivePermissions,
      mustChangePassword: principal.mustChangePassword,
      isProtectedOwner: principal.isProtectedOwner,
      isSuperAdmin: principal.isSuperAdmin,
    };
    return { token: this.sign(user.id), user };
  }

  async authenticate(
    token: string,
    options: { allowOnboarding?: boolean } = {},
  ): Promise<AuthenticatedPrincipal> {
    if (this.iam) {
      return this.iam.authenticateToken(token, options);
    }
    const id = this.verify(token);
    await this.ready();
    const doc = await this.db.collection(USERS).findOne({ _id: asId(id) });
    if (!doc) throw new UnauthorizedException('Session expired');
    const principal = buildAuthenticatedPrincipal(doc, null);
    if (
      principal.status !== 'active' ||
      isAccountExpired(principal.accessExpiresAt)
    ) {
      throw new UnauthorizedException('Session expired');
    }
    if (principal.mustChangePassword && !options.allowOnboarding) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message:
          'For your security, you must change your temporary password before accessing JanaVignanam.',
      });
    }
    return principal;
  }

  async logout(token: string): Promise<{ loggedOut: true }> {
    if (this.iam) {
      return this.iam.logout(token);
    }
    return { loggedOut: true };
  }

  async me(
    token: string,
    options: { allowOnboarding?: boolean } = {},
  ): Promise<WorkspaceUser> {
    const principal = await this.authenticate(token, options);
    return {
      id: principal.id,
      email: principal.email,
      name: principal.name,
      role: principal.role,
      roleName: principal.roleName,
      workspaceId: principal.workspaceId,
      effectivePermissions: principal.mustChangePassword
        ? []
        : principal.effectivePermissions,
      mustChangePassword: principal.mustChangePassword,
      isProtectedOwner: principal.isProtectedOwner,
      isSuperAdmin: principal.isSuperAdmin,
      locationScope: principal.locationScope,
      departmentScope: principal.departmentScope,
      recordScope: principal.recordScope,
      status: principal.status,
      accessExpiresAt: principal.accessExpiresAt,
      designation: principal.designation,
      department: principal.department,
    } as WorkspaceUser;
  }

  async list(
    section: WorkspaceSection,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord[]> {
    const perms = sectionPerms(section);
    if (principal && !hasPermission(principal, perms.view)) {
      throw new ForbiddenException(
        `You do not have permission (${perms.view}) to view ${section}.`,
      );
    }
    await this.ready();
    const rows = await this.db
      .collection(RECORDS)
      .find({ section })
      .sort({ createdAt: -1 })
      .limit(principal ? 2000 : 200)
      .toArray();
    const visible = isDemoDataEnabled()
      ? rows
      : rows.filter((row) => !isDemoDoc(row));
    const shown =
      section === 'projects' && isDemoDataEnabled() && visible.length === 0
        ? demoProjectDocs()
        : visible;
    const cases =
      section === 'grievances'
        ? shown.filter(
            (row) =>
              !isMenuFiling({
                title: String(row.title || ''),
                fullName: String(row.fullName || ''),
                srNumber: String(row.srNumber || ''),
              }),
          )
        : shown;
    if (!principal) {
      return cases.map(toRecord);
    }
    const hierarchy = getDefaultLocationHierarchy();
    return cases
      .filter(
        (row) =>
          authorizeRecordAccess(principal, row, {
            permission: perms.view,
            confidentialPermission: perms.confidential,
            hierarchy,
          }).allowed,
      )
      .slice(0, 200)
      .map(toRecord);
  }

  async savedRecords(
    section: WorkspaceSection,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord[]> {
    const perms = sectionPerms(section);
    if (principal && !hasPermission(principal, perms.view)) {
      throw new ForbiddenException(
        `You do not have permission (${perms.view}) to view ${section}.`,
      );
    }
    await this.ready();
    const rows = await this.db
      .collection(RECORDS)
      .find({ section })
      .sort({ createdAt: -1 })
      .limit(2000)
      .toArray();
    const visible = rows.filter((row) => !isDemoDoc(row));
    const shown =
      section === 'grievances'
        ? visible.filter(
            (row) =>
              !isMenuFiling({
                title: String(row.title || ''),
                fullName: String(row.fullName || ''),
                srNumber: String(row.srNumber || ''),
              }),
          )
        : visible;
    if (!principal) {
      return shown.map(toRecord);
    }
    const hierarchy = getDefaultLocationHierarchy();
    return shown
      .filter(
        (row) =>
          authorizeRecordAccess(principal, row, {
            permission: perms.view,
            confidentialPermission: perms.confidential,
            hierarchy,
          }).allowed,
      )
      .map(toRecord);
  }

  async create(
    input: {
      section: WorkspaceSection;
      title?: string;
      detail?: string;
      status?: string;
      createdBy: string;
    } & CaseInput,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord> {
    if (principal) {
      const perms = sectionPerms(input.section);
      if (!hasPermission(principal, perms.create)) {
        throw new ForbiddenException(
          `You do not have permission (${perms.create}) to create ${input.section}.`,
        );
      }
      if (principal.locationScope.mode !== 'workspace') {
        const hierarchy = getDefaultLocationHierarchy();
        if (
          !recordMatchesLocationScope(principal.locationScope, input, hierarchy)
        ) {
          throw new ForbiddenException(
            'You cannot create a record outside your assigned geographical scope.',
          );
        }
      }
      if (principal.departmentScope.mode === 'selected') {
        const deptCheck = recordMatchesDepartmentScope(
          principal.departmentScope,
          {
            department: (input as Record<string, unknown>).followUpDepartment,
          },
        );
        if (
          !deptCheck &&
          (input as Record<string, unknown>).followUpDepartment
        ) {
          throw new ForbiddenException(
            'You cannot create a record for an unassigned department.',
          );
        }
      }
    }
    await this.ready();
    const createdAt = new Date().toISOString();
    const visitor = (CASE_SECTIONS as readonly string[]).includes(
      input.section,
    );
    const doc = {
      section: input.section,
      workspaceId: principal?.workspaceId || 'default',
      title: (visitor ? input.fullName || '' : input.title || '').trim(),
      detail: (input.detail || (visitor ? caseDetail(input) : '')).trim(),
      status:
        (visitor ? input.resolutionStatus : input.status || 'Open') || 'Open',
      createdAt,
      createdBy: principal?.email || input.createdBy,
      ...(principal ? { createdByUserId: principal.id } : {}),
      ...(visitor ? storedCase(input) : simpleStored(input)),
      ...((TRACKED_SECTIONS as readonly string[]).includes(input.section)
        ? {
            progressToken: randomBytes(9).toString('hex'),
            progressStages: defaultStages(),
            progressUpdatedAt: createdAt,
          }
        : {}),
    };
    const inserted = await this.db.collection(RECORDS).insertOne(doc);
    return toRecord({ ...doc, _id: inserted.insertedId });
  }

  async update(
    id: string,
    input: CaseInput,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord> {
    await this.ready();
    const existing = await this.storedRecord(id);
    const section = String(existing.section || '') as WorkspaceSection;
    if (principal) {
      const perms = sectionPerms(section);
      const decision = authorizeRecordAccess(principal, existing, {
        permission: perms.update,
        ownPermission: perms.updateOwn,
        confidentialPermission: perms.confidential,
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to update this record.',
        );
      }
      if (principal.locationScope.mode !== 'workspace') {
        const nextLoc = {
          assemblyConstituency:
            input.assemblyConstituency ?? existing.assemblyConstituency,
          mandal: input.mandal ?? existing.mandal,
          village: input.village ?? existing.village,
        };
        if (
          !recordMatchesLocationScope(
            principal.locationScope,
            nextLoc,
            getDefaultLocationHierarchy(),
          )
        ) {
          throw new ForbiddenException(
            'You cannot move a record outside your assigned geographical scope.',
          );
        }
      }
    }
    const visitor = (CASE_SECTIONS as readonly string[]).includes(
      String(existing.section || ''),
    );
    const patch = {
      ...(visitor ? storedCase(input) : simpleStored(input)),
      ...(principal
        ? { updatedBy: principal.email, updatedAt: new Date().toISOString() }
        : {}),
    };
    const saved = await this.db
      .collection(RECORDS)
      .findOneAndUpdate({ _id: asId(id) }, { $set: patch });
    if (!saved) throw new NotFoundException('Record not found');
    return toRecord({ ...existing, ...saved });
  }

  async remove(
    id: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<{ deleted: true }> {
    await this.ready();
    const existing = await this.storedRecord(id);
    if (principal) {
      const section = String(existing.section || '') as WorkspaceSection;
      const perms = sectionPerms(section);
      const decision = authorizeRecordAccess(principal, existing, {
        permission: perms.delete,
        confidentialPermission: perms.confidential,
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to delete this record.',
        );
      }
    }
    const result = await this.db
      .collection(RECORDS)
      .deleteOne({ _id: asId(id) });
    if (!result.deletedCount) throw new NotFoundException('Record not found');
    return { deleted: true };
  }

  private async readRecord(id: string): Promise<Record<string, unknown>> {
    if (id.startsWith('demo-')) {
      const sample = demoProjectDocs().find((doc) => String(doc._id) === id);
      if (!sample) throw new NotFoundException('Record not found');
      return sample;
    }
    const existing = await this.db
      .collection(RECORDS)
      .findOne({ _id: asId(id) });
    if (!existing) throw new NotFoundException('Record not found');
    return existing;
  }

  private async storedRecord(id: string): Promise<Record<string, unknown>> {
    const existing = await this.readRecord(id);
    if (id.startsWith('demo-') || isDemoDoc(existing))
      throw new BadRequestException('Sample records cannot be changed');
    return existing;
  }

  async get(
    id: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord> {
    await this.ready();
    let doc = await this.readRecord(id);
    if (principal) {
      const section = String(doc.section || '') as WorkspaceSection;
      const perms = sectionPerms(section);
      const decision = authorizeRecordAccess(principal, doc, {
        permission: perms.view,
        confidentialPermission: perms.confidential,
      });
      if (!decision.allowed) {
        throw new ForbiddenException('You do not have access to this record.');
      }
    }
    if (id.startsWith('demo-') || isDemoDoc(doc)) {
      const record = toRecord(doc);
      if (
        (TRACKED_SECTIONS as readonly string[]).includes(record.section) &&
        record.progressStages.length === 0
      ) {
        return { ...record, progressStages: defaultStages() };
      }
      return record;
    }
    const section = String(doc.section || '');
    if (
      (TRACKED_SECTIONS as readonly string[]).includes(section) &&
      !text(doc.progressToken)
    ) {
      const progressToken = randomBytes(9).toString('hex');
      const stages = stagesOf(doc.progressStages);
      const saved = await this.db.collection(RECORDS).findOneAndUpdate(
        { _id: asId(id) },
        {
          $set: {
            progressToken,
            ...(stages.length
              ? {}
              : {
                  progressStages: defaultStages(),
                  progressUpdatedAt: new Date().toISOString(),
                }),
          },
        },
      );
      if (saved) doc = saved;
    }
    return toRecord(doc);
  }

  async approve(
    id: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<{ record: WorkspaceRecord; notice: string }> {
    await this.ready();
    const existing = await this.readRecord(id);
    if (principal) {
      const decision = authorizeRecordAccess(principal, existing, {
        permission: 'grievances.approve',
        confidentialPermission: 'grievances.confidential',
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to approve this grievance.',
        );
      }
    }
    if (String(existing.section || '') !== 'grievances')
      throw new BadRequestException('Only a grievance can be approved');
    if (id.startsWith('demo-') || isDemoDoc(existing))
      throw new BadRequestException(
        'Sample grievances are not sent on WhatsApp',
      );
    if (String(existing.status || '') === 'Approved') {
      return {
        record: toRecord(existing),
        notice: 'This grievance is already approved.',
      };
    }
    const record = toRecord(existing);
    const issue = [record.detail, record.title, record.village, record.place]
      .filter(Boolean)
      .join(' ');
    const desk = assignDesk(issue);
    const language = messageLanguage(issue);
    const fresh = !text(existing.progressToken);
    const token =
      text(existing.progressToken) || randomBytes(9).toString('hex');
    const raiser = whatsappNumber(
      record.contactNumber || text(existing.reporterPhone),
    );
    const leaderPhone = phoneForName(desk.leader);

    let departmentNotice: { template: boolean; interactive: boolean } = {
      template: false,
      interactive: false,
    };
    const prompts: WorkPrompt[] = [];
    try {
      departmentNotice = await sendDepartmentActionNotice(
        desk,
        issue,
        String(id),
        token,
        record,
        process.env,
        (prompt) => {
          prompts.push(prompt);
        },
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'send failed';
      throw new BadRequestException(
        `The department message was not sent. The grievance was not approved. ${reason}`.slice(
          0,
          300,
        ),
      );
    }
    // Leader messaging disabled per user instruction: "do not send any msgs to leaders as of now, disable them i will tell you when it's needed"
    const LEADER_NOTIFICATIONS_ENABLED = false;
    const leaderSent =
      LEADER_NOTIFICATIONS_ENABLED && leaderPhone
        ? await sendQuiet(leaderPhone, leaderApproval(issue, desk))
        : false;
    const raiserSent = raiser
      ? await sendQuiet(raiser, raiserApproval(language))
      : false;

    const patch = {
      status: 'Approved',
      followUpDepartment: desk.department,
      followUpAt: new Date().toISOString(),
      progressToken: token,
      ...(fresh
        ? {
            progressStages: defaultStages(),
            progressUpdatedAt: new Date().toISOString(),
          }
        : {}),
    };
    const saved = await this.db
      .collection(RECORDS)
      .findOneAndUpdate({ _id: asId(id) }, { $set: patch });
    await this.rememberWorkPrompts(prompts);
    const notice = [
      'Approved.',
      raiserSent
        ? 'The person who raised it was messaged.'
        : 'The person who raised it has no WhatsApp number on this grievance.',
      LEADER_NOTIFICATIONS_ENABLED
        ? leaderSent
          ? `${desk.leader} was messaged.`
          : `${desk.leader} is not in the contact list.`
        : 'Leader notifications are paused.',
      departmentNotice.interactive
        ? 'The department was sent the WhatsApp operations menu.'
        : '',
      departmentNotice.template
        ? `The ${desk.department} department was sent a work-update template. It can arrive at any time.`
        : departmentNotice.interactive
          ? ''
          : 'Meta accepted the department template notification.',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      record: toRecord({ ...existing, ...(saved || {}), ...patch }),
      notice,
    };
  }

  /** The template reply can arrive days later. Remember which grievance it belongs to. */
  private async rememberWorkPrompts(prompts: WorkPrompt[]): Promise<void> {
    const at = new Date().toISOString();
    for (const prompt of prompts) {
      if (!prompt.messageId || !prompt.recordId || !prompt.phone) continue;
      try {
        const collection = this.db.collection('dept_work_prompts');
        if (typeof collection.updateOne !== 'function') continue;
        await collection.updateOne(
          { _id: prompt.messageId },
          {
            $set: {
              phone: prompt.phone,
              recordId: prompt.recordId,
              messageId: prompt.messageId,
              department: prompt.department,
              at,
            },
          },
          { upsert: true },
        );
      } catch {
        // A missing prompt store must not undo an accepted department message.
      }
    }
  }

  async addDocumentToGrievance(
    id: string,
    file: {
      buffer: Buffer;
      originalname: string;
      mimetype: string;
      size: number;
    },
    preScanned?: {
      extractedText?: string;
      structuredData?: GrievanceExtractedData;
    },
    principal?: AuthenticatedPrincipal,
  ): Promise<{ document: GrievanceDocument; record: WorkspaceRecord }> {
    await this.ready();
    const raw = await this.storedRecord(id);
    if (principal) {
      const decision = authorizeRecordAccess(principal, raw, {
        permission: 'grievances.upload',
        alternativePermissions: ['records.upload'],
        confidentialPermission: 'grievances.confidential',
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to upload documents to this grievance.',
        );
      }
    }
    if (String(raw.section || '') !== 'grievances') {
      throw new BadRequestException(
        'Document scanning is only supported for grievances.',
      );
    }

    const docId = `gdoc_${Date.now()}_${randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const base64File = file.buffer.toString('base64');

    const existingDocs = Array.isArray(raw.scannedDocuments)
      ? (raw.scannedDocuments as Array<Record<string, unknown>>)
      : Array.isArray(raw.documents)
        ? (raw.documents as Array<Record<string, unknown>>)
        : [];

    const initialDoc: Record<string, unknown> = {
      id: docId,
      filename: file.originalname || 'document',
      mimeType: file.mimetype || 'application/octet-stream',
      sizeBytes: file.size || file.buffer.length,
      uploadedAt: now,
      status: 'processing',
      fileData: base64File,
    };

    await this.db
      .collection(RECORDS)
      .findOneAndUpdate(
        { _id: asId(id) },
        { $set: { scannedDocuments: [...existingDocs, initialDoc] } },
      );

    let scanResult: GrokScanResult | null = null;
    let scanError: string | null = null;

    if (preScanned?.extractedText) {
      scanResult = {
        extractedText: preScanned.extractedText,
        structuredData: preScanned.structuredData || {},
        modelUsed: 'pre-scanned',
        scannedAt: now,
      };
    } else {
      try {
        scanResult = await this.grokScanner.scanDocument({
          buffer: file.buffer,
          mimeType: file.mimetype,
          filename: file.originalname,
        });
      } catch (err) {
        scanError = err instanceof Error ? err.message : String(err);
      }
    }

    const finalDoc: Record<string, unknown> = {
      ...initialDoc,
      status: scanResult ? 'completed' : 'failed',
      extractedText: scanResult?.extractedText || '',
      structuredData: scanResult?.structuredData || undefined,
      errorMessage: scanError || undefined,
    };

    const updatedDocs = [
      ...existingDocs.filter((d) => String(d.id) !== docId),
      finalDoc,
    ];

    const updatedRaw = await this.db
      .collection(RECORDS)
      .findOneAndUpdate(
        { _id: asId(id) },
        { $set: { scannedDocuments: updatedDocs } },
      );

    const updatedRecord = toRecord({
      ...(raw || {}),
      ...(updatedRaw || {}),
      scannedDocuments: updatedDocs,
    });
    const returnedDoc = documentsOf([finalDoc])[0];

    return {
      document: returnedDoc,
      record: updatedRecord,
    };
  }

  async getDocumentFile(
    recordId: string,
    docId: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<{ filename: string; mimeType: string; buffer: Buffer }> {
    await this.ready();
    const raw = await this.readRecord(recordId);
    if (principal) {
      const decision = authorizeRecordAccess(principal, raw, {
        permission: 'grievances.download',
        alternativePermissions: ['records.download', 'projects.download'],
        confidentialPermission: 'grievances.confidential',
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to download this document.',
        );
      }
    }
    const docs = (raw.scannedDocuments || raw.documents) as
      Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(docs)) {
      throw new NotFoundException('No documents found for this grievance');
    }
    const match = docs.find((d) => String(d.id) === docId);
    if (!match) {
      throw new NotFoundException('Document not found');
    }
    const fileData = text(match.fileData);
    if (!fileData) {
      throw new NotFoundException('Document file content is not available');
    }
    return {
      filename: text(match.filename) || `grievance-${docId}`,
      mimeType: text(match.mimeType) || 'application/octet-stream',
      buffer: Buffer.from(fileData, 'base64'),
    };
  }

  async removeDocumentFromGrievance(
    recordId: string,
    docId: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord> {
    await this.ready();
    const raw = await this.storedRecord(recordId);
    if (principal) {
      const decision = authorizeRecordAccess(principal, raw, {
        permission: 'grievances.update',
        ownPermission: 'grievances.update_own',
        alternativePermissions: ['grievances.delete'],
        confidentialPermission: 'grievances.confidential',
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to remove documents from this grievance.',
        );
      }
    }
    const existingDocs = Array.isArray(raw.scannedDocuments)
      ? (raw.scannedDocuments as Array<Record<string, unknown>>)
      : Array.isArray(raw.documents)
        ? (raw.documents as Array<Record<string, unknown>>)
        : [];

    const updatedDocs = existingDocs.filter((d) => String(d.id) !== docId);
    const updatedRaw = await this.db
      .collection(RECORDS)
      .findOneAndUpdate(
        { _id: asId(recordId) },
        { $set: { scannedDocuments: updatedDocs } },
      );

    return toRecord({
      ...(raw || {}),
      ...(updatedRaw || {}),
      scannedDocuments: updatedDocs,
    });
  }

  async applyExtractedDataToGrievance(
    recordId: string,
    docId: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<WorkspaceRecord> {
    await this.ready();
    const raw = await this.storedRecord(recordId);
    if (principal) {
      const decision = authorizeRecordAccess(principal, raw, {
        permission: 'grievances.update',
        ownPermission: 'grievances.update_own',
        confidentialPermission: 'grievances.confidential',
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to modify this grievance.',
        );
      }
    }
    const existingDocs = (raw.scannedDocuments || raw.documents) as
      Array<Record<string, unknown>> | undefined;
    const match = Array.isArray(existingDocs)
      ? existingDocs.find((d) => String(d.id) === docId)
      : null;
    if (!match || !match.structuredData) {
      throw new BadRequestException(
        'No structured extraction data found for this document.',
      );
    }

    const data = match.structuredData as GrievanceExtractedData;
    const updateFields: Record<string, unknown> = {};

    if (data.applicantName && !text(raw.fullName)) {
      updateFields.fullName = data.applicantName;
    }
    if (data.applicantName && (!text(raw.title) || raw.title === 'Grievance')) {
      updateFields.title = data.applicantName;
    }
    if (data.contactNumber && !text(raw.contactNumber)) {
      updateFields.contactNumber = data.contactNumber;
    }
    if (data.referenceNumber && !text(raw.referenceNumber)) {
      updateFields.referenceNumber = data.referenceNumber;
    }
    if (data.date && !text(raw.dateOfVisit)) {
      updateFields.dateOfVisit = data.date;
    }
    if (data.assignedOfficer && !text(raw.assignedOfficer)) {
      updateFields.assignedOfficer = data.assignedOfficer;
    }
    if (data.village && !text(raw.village)) {
      updateFields.village = data.village;
    }
    if (data.mandal && !text(raw.mandal)) {
      updateFields.mandal = data.mandal;
    }
    if (data.division && !text(raw.division)) {
      updateFields.division = data.division;
    }
    if (data.assemblyConstituency && !text(raw.assemblyConstituency)) {
      updateFields.assemblyConstituency = data.assemblyConstituency;
    }
    if (data.actionRequested && !text(raw.actionToBeTaken)) {
      updateFields.actionToBeTaken = data.actionRequested;
    }
    if (data.srNumber && !text(raw.srNumber)) {
      updateFields.srNumber = data.srNumber;
    }
    if (data.address && !text(raw.address)) {
      updateFields.address = data.address;
    }
    if (data.email && !text(raw.email)) {
      updateFields.email = data.email;
    }
    if (data.referenceName && !text(raw.referenceName)) {
      updateFields.referenceName = data.referenceName;
    }
    if (data.actionTaken && !text(raw.actionTaken)) {
      updateFields.actionTaken = data.actionTaken;
    }
    if (data.assignedOfficerPhone && !text(raw.assignedOfficerPhone)) {
      updateFields.assignedOfficerPhone = data.assignedOfficerPhone;
    }
    if (data.resolutionStatus && !text(raw.resolutionStatus)) {
      updateFields.resolutionStatus = data.resolutionStatus;
      updateFields.status = data.resolutionStatus;
    }
    if (data.deadline && !text(raw.deadline)) {
      updateFields.deadline = data.deadline;
    }
    if (data.others && !text(raw.others)) {
      updateFields.others = data.others;
    }
    if (data.issueSummary) {
      updateFields.issueDetail = data.issueSummary;
      updateFields.detail = text(raw.detail)
        ? `${text(raw.detail)}\n\n[Grok AI Extracted]: ${data.issueSummary}`
        : data.issueSummary;
    }

    if (Object.keys(updateFields).length > 0) {
      const updatedRaw = await this.db
        .collection(RECORDS)
        .findOneAndUpdate({ _id: asId(recordId) }, { $set: updateFields });
      return toRecord({
        ...(raw || {}),
        ...(updatedRaw || {}),
        ...updateFields,
      });
    }

    return toRecord(raw);
  }

  async progressByToken(token: string): Promise<{
    title: string;
    detail: string;
    department: string;
    place: string;
    leader: string;
    status: string;
    stages: ProgressStage[];
    remarks: string;
    updatedAt: string;
    history: ProgressHistoryEntry[];
  }> {
    const record = await this.byToken(token);
    const row = reportOf(record);
    return {
      title: row.title,
      detail: row.detail,
      department: row.department,
      place: row.place,
      leader: row.leader,
      status: shownWorkStatus(record),
      stages: row.stages,
      remarks: record.progressRemarks || record.remarks || '',
      updatedAt: record.progressUpdatedAt || row.updatedAt,
      history: record.progressHistory || [],
    };
  }

  async saveProgress(
    tokenOrId: string,
    input: ProgressStage[] | SaveProgressInput,
  ): Promise<WorkspaceRecord> {
    await this.ready();
    let existing: WorkspaceRecord | null = null;
    let isToken = false;
    if (/^[a-f0-9]{18}$/i.test(tokenOrId)) {
      try {
        existing = await this.byToken(tokenOrId);
        isToken = true;
      } catch {
        existing = null;
      }
    }
    if (!existing) {
      try {
        existing = await this.get(tokenOrId);
      } catch {
        existing = null;
      }
    }
    if (!existing) {
      throw new NotFoundException(
        'This progress link or grievance is no longer available',
      );
    }

    const options: SaveProgressInput = Array.isArray(input)
      ? { stages: input }
      : input || {};

    // Department authorization check
    if (options.department && options.department.trim()) {
      const authorizedDept = (
        existing.followUpDepartment ||
        existing.department ||
        ''
      )
        .trim()
        .toLowerCase();
      const claimedDept = options.department.trim().toLowerCase();
      if (authorizedDept && claimedDept !== authorizedDept) {
        throw new UnauthorizedException(
          `Department "${options.department}" is not authorized to update this record assigned to "${existing.followUpDepartment || existing.department}".`,
        );
      }
    }

    const stagesToSave: ProgressStage[] =
      options.stages && options.stages.length
        ? options.stages
        : existing.progressStages && existing.progressStages.length
          ? existing.progressStages
          : defaultStages();

    let newStatus = existing.status || 'Pending';
    if (options.status && options.status.trim()) {
      const validStatuses = [
        'Pending',
        'In progress',
        'Completed',
        'Resolved',
        'Open',
        'Reviewed',
        'Approved',
        'Started',
        'Need time',
      ];
      if (!validStatuses.includes(options.status.trim())) {
        throw new BadRequestException(`Invalid status: ${options.status}`);
      }
      newStatus = options.status.trim();
    } else if (options.stages && options.stages.length) {
      const allCompleted = options.stages.every(
        (s) => s.status === 'Completed',
      );
      const anyActive = options.stages.some(
        (s) => s.status === 'In progress' || s.status === 'Completed',
      );
      if (allCompleted) newStatus = 'Completed';
      else if (anyActive) newStatus = 'In progress';
    }

    const remarks =
      typeof options.remarks === 'string'
        ? options.remarks.trim()
        : existing.progressRemarks || existing.remarks || '';
    const dept = (
      options.department ||
      existing.followUpDepartment ||
      existing.department ||
      'Department'
    ).trim();
    const now = new Date().toISOString();

    const historyEntry: ProgressHistoryEntry = {
      timestamp: now,
      status: newStatus,
      remarks,
      department: dept,
      stages: stagesToSave,
    };

    const prevHistory = existing.progressHistory || [];
    const updatedHistory = [...prevHistory, historyEntry];
    const token = existing.progressToken || randomBytes(9).toString('hex');

    const prevStages = existing.progressStages || [];
    const prevWorkStartedStage = prevStages.find(
      (s) => s.name === 'Work started' || s.name === STAGE_NAMES[0],
    );
    const prevWorkStartedStatus = prevWorkStartedStage?.status || 'Pending';

    const newWorkStartedStage = stagesToSave.find(
      (s) => s.name === 'Work started' || s.name === STAGE_NAMES[0],
    );
    const newWorkStartedStatus = newWorkStartedStage?.status || 'Pending';
    const alreadyNotified = Boolean(
      (existing as unknown as Record<string, unknown>).workStartedNotifiedAt,
    );
    const workJustStarted =
      !alreadyNotified &&
      prevWorkStartedStatus === 'Pending' &&
      newWorkStartedStatus === 'In progress';

    const patch: Record<string, unknown> = {
      status: newStatus,
      resolutionStatus: newStatus,
      progressStages: stagesToSave,
      progressUpdatedAt: now,
      progressRemarks: remarks,
      remarks,
      progressHistory: updatedHistory,
      progressToken: token,
      ...(options.department ? { followUpDepartment: dept } : {}),
      ...(options.deadline ? { deadline: options.deadline } : {}),
    };

    const filter = isToken
      ? { progressToken: tokenOrId }
      : { _id: asId(existing.id) };

    const saved = await this.db
      .collection(RECORDS)
      .findOneAndUpdate(filter, { $set: patch });
    if (!saved)
      throw new NotFoundException('This progress link is no longer available');

    const raiserStatus = workJustStarted
      ? 'Work Started'
      : (options.notifyStatus || '').trim();
    if (raiserStatus) {
      const raiser = whatsappNumber(
        existing.contactNumber ||
          text((existing as unknown as Record<string, unknown>).reporterPhone),
      );
      const notice = await notifyWorkStarted(raiser, {
        reference: existing.srNumber || existing.id,
        title: existing.title || existing.detail,
        location: existing.place || existing.village,
        department: dept,
        token,
        status: raiserStatus,
      });
      await this.db.collection(RECORDS).findOneAndUpdate(filter, {
        $set: {
          ...(workJustStarted && notice.accepted
            ? { workStartedNotifiedAt: now }
            : {}),
          workStartedNotice: notice,
        },
      });
    }

    return await this.get(existing.id);
  }

  async reportFile(
    id: string,
    principal?: AuthenticatedPrincipal,
  ): Promise<{ name: string; bytes: Buffer }> {
    const raw = await this.readRecord(id);
    if (principal) {
      const section = String(raw.section || '') as WorkspaceSection;
      const dlPerm =
        section === 'projects' ? 'projects.download' : 'grievances.download';
      const decision = authorizeRecordAccess(principal, raw, {
        permission: dlPerm,
        alternativePermissions: ['records.download', 'reports.export'],
        confidentialPermission:
          section === 'grievances' ? 'grievances.confidential' : undefined,
      });
      if (!decision.allowed) {
        throw new ForbiddenException(
          'You are not authorized to export this record.',
        );
      }
    }
    const row = reportOf(await this.get(id, principal));
    return { name: fileName(row.title, 'pdf'), bytes: reportPdf(row) };
  }

  async reportBundle(
    section: 'grievances' | 'projects',
    format: 'pdf' | 'xlsx',
    principal?: AuthenticatedPrincipal,
  ): Promise<{ name: string; type: string; bytes: Buffer }> {
    if (principal) {
      const expPerm =
        section === 'projects' ? 'projects.export' : 'grievances.export';
      if (!hasAnyPermission(principal, [expPerm, 'reports.export'])) {
        throw new ForbiddenException(
          `You are not authorized to export ${section}.`,
        );
      }
    }
    await this.ready();
    const rows = (await this.list(section, principal))
      .filter((row) => !row.id.startsWith('demo-'))
      .map((row) => reportOf(row));
    if (principal && this.iam) {
      await this.iam.recordAudit({
        actorUserId: principal.id,
        actorEmail: principal.email,
        targetId: `${section}:${format}`,
        targetType: 'export',
        workspaceId: principal.workspaceId,
        action: 'export.performed',
        outcome: 'success',
        updatedValues: { section, format, count: rows.length },
      });
    }
    if (format === 'xlsx') {
      return {
        name: `${section}-reports.xlsx`,
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes: await recordsWorkbook(rows),
      };
    }
    return {
      name: `${section}-reports.pdf`,
      type: 'application/pdf',
      bytes: combinedPdf(rows),
    };
  }

  private async byToken(token: string): Promise<WorkspaceRecord> {
    await this.ready();
    if (!/^[a-f0-9]{18}$/i.test(token))
      throw new NotFoundException('This progress link is no longer available');
    const doc = await this.db
      .collection(RECORDS)
      .findOne({ progressToken: token });
    if (!doc || isDemoDoc(doc))
      throw new NotFoundException('This progress link is no longer available');
    return toRecord(doc);
  }

  async summary(principal?: AuthenticatedPrincipal): Promise<{
    counts: Record<WorkspaceSection, number>;
    open: number;
    news: number;
    mongo: boolean;
    database_ok: boolean;
    database: string;
    engine: 'postgresql';
    metrics?: {
      totalGrievances: number;
      pendingGrievances: number;
      resolvedGrievances: number;
      activeProjects: number;
      completedProjects: number;
      upcomingProgrammes: number;
      pendingFollowups: number;
      officeDocuments: number;
      birthdayContacts: number;
      birthdaysToday: number;
    };
  }> {
    await this.ready();

    if (principal) {
      const rows = await this.db
        .collection(RECORDS)
        .find({})
        .limit(5000)
        .toArray();
      const visible = isDemoDataEnabled()
        ? rows
        : rows.filter((row) => !isDemoDoc(row));
      const hierarchy = getDefaultLocationHierarchy();
      const counts = {} as Record<WorkspaceSection, number>;
      const scopedBySection = new Map<
        WorkspaceSection,
        Array<Record<string, unknown>>
      >();
      let open = 0;

      for (const s of WORKSPACE_SECTIONS) {
        const perms = sectionPerms(s);
        if (!hasPermission(principal, perms.view)) {
          counts[s] = 0;
          scopedBySection.set(s, []);
          continue;
        }
        const secRows = visible.filter((row) => {
          if (String(row.section || '') !== s) return false;
          if (
            s === 'grievances' &&
            isMenuFiling({
              title: String(row.title || ''),
              fullName: String(row.fullName || ''),
              srNumber: String(row.srNumber || ''),
            })
          ) {
            return false;
          }
          return authorizeRecordAccess(principal, row, {
            permission: perms.view,
            confidentialPermission: perms.confidential,
            hierarchy,
          }).allowed;
        });
        counts[s] = secRows.length;
        scopedBySection.set(s, secRows);
        for (const r of secRows) {
          const st = String(r.status || '');
          if (st === 'Open' || st === 'Pending' || st === 'In progress') {
            open += 1;
          }
        }
      }

      const grievancesList = scopedBySection.get('grievances') || [];
      const totalGrievances = grievancesList.length;
      const resolvedGrievances = grievancesList.filter((r) => {
        const st = String(r.status || '').toLowerCase();
        return st === 'resolved' || st === 'completed' || st === 'closed';
      }).length;
      const pendingGrievances = totalGrievances - resolvedGrievances;

      const projectsList = scopedBySection.get('projects') || [];
      const completedProjects = projectsList.filter((r) => {
        const st = String(r.status || '').toLowerCase();
        return st === 'resolved' || st === 'completed' || st === 'closed';
      }).length;
      const activeProjects = projectsList.length - completedProjects;

      const todayIst = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
      }).format(new Date());
      const scheduleAndVisits = [
        ...(scopedBySection.get('schedules') || []),
        ...(scopedBySection.get('visits') || []),
      ];
      const upcomingProgrammes = scheduleAndVisits.filter((r) => {
        const d = String(r.visitDate || r.date || '').slice(0, 10);
        return Boolean(d) && d >= todayIst;
      }).length;

      const followupsList = scopedBySection.get('followups') || [];
      const pendingFollowups = followupsList.filter((r) => {
        const st = String(r.status || '').toLowerCase();
        return st !== 'resolved' && st !== 'completed' && st !== 'closed';
      }).length;

      const news = hasPermission(principal, 'news.view')
        ? await this.db
            .collection(this.db.articlesCollectionName)
            .countDocuments({})
            .catch(() => 0)
        : 0;

      let officeDocuments = 0;
      if (
        hasPermission(principal, 'office_data.view') &&
        typeof this.db.query === 'function'
      ) {
        const docRes = await this.db
          .query<{ cnt: number | string }>(
            `SELECT count(*)::int AS cnt FROM mediasphere.office_data_source_documents WHERE workspace_id = $1 AND COALESCE(is_deleted, false) = false AND is_archived = false`,
            [principal.workspaceId],
          )
          .catch(() => []);
        officeDocuments = Number(docRes[0]?.cnt || 0);
      }

      let birthdayContacts = 0;
      let birthdaysToday = 0;
      if (hasPermission(principal, 'birthdays.view')) {
        const bdayRows = await this.db
          .collection('birthday_contacts')
          .find({})
          .toArray()
          .catch(() => []);
        birthdayContacts = bdayRows.length;
        const mmdd = todayIst.slice(5);
        birthdaysToday = bdayRows.filter(
          (b) => String(b.birthday || '') === mmdd,
        ).length;
      }

      return {
        counts,
        open,
        news,
        mongo: true,
        database_ok: true,
        database: this.db.dbName,
        engine: 'postgresql',
        metrics: {
          totalGrievances,
          pendingGrievances,
          resolvedGrievances,
          activeProjects,
          completedProjects,
          upcomingProgrammes,
          pendingFollowups,
          officeDocuments,
          birthdayContacts,
          birthdaysToday,
        },
      };
    }

    try {
      const rows = await this.db.query<{
        section_counts: Record<string, number> | null;
        open_count: number | string;
        news_count: number | string;
      }>(
        `
        SELECT
          (SELECT json_object_agg(COALESCE(section, 'unknown'), cnt) FROM (
            SELECT doc->>'section' AS section, count(*)::int AS cnt
            FROM mediasphere.documents
            WHERE collection = $1
            GROUP BY doc->>'section'
          ) s) AS section_counts,
          (SELECT count(*)::int FROM mediasphere.documents 
           WHERE collection = $1 
           AND doc->>'status' IN ('Open', 'Pending', 'In progress')
          ) AS open_count,
          (SELECT count(*)::int FROM mediasphere.documents 
           WHERE collection = $2
          ) AS news_count
        `,
        [RECORDS, this.db.articlesCollectionName],
      );

      const row = rows[0];
      const counts = {} as Record<WorkspaceSection, number>;
      for (const s of WORKSPACE_SECTIONS) {
        counts[s] = Number(row?.section_counts?.[s] || 0);
      }
      return {
        counts,
        open: Number(row?.open_count || 0),
        news: Number(row?.news_count || 0),
        mongo: true,
        database_ok: true,
        database: this.db.dbName,
        engine: 'postgresql',
      };
    } catch {
      const sectionCountPromises = WORKSPACE_SECTIONS.map(async (section) => {
        const count = await this.db
          .collection(RECORDS)
          .countDocuments({ section });
        return [section, count] as const;
      });

      const openCountPromise = this.db.collection(RECORDS).countDocuments({
        status: { $in: ['Open', 'Pending', 'In progress'] },
      });

      const newsCountPromise = this.db
        .collection(this.db.articlesCollectionName)
        .countDocuments({})
        .catch(() => 0);

      const [sectionEntries, open, news] = await Promise.all([
        Promise.all(sectionCountPromises),
        openCountPromise,
        newsCountPromise,
      ]);

      const counts = Object.fromEntries(sectionEntries) as Record<
        WorkspaceSection,
        number
      >;

      return {
        counts,
        open,
        news,
        mongo: true,
        database_ok: true,
        database: this.db.dbName,
        engine: 'postgresql',
      };
    }
  }

  async getOperationalSettings(principal: AuthenticatedPrincipal) {
    await this.ready();
    const doc = await this.db
      .collection('app_settings')
      .findOne({ _id: `workspace_settings:${principal.workspaceId}` })
      .catch(() => null);
    return {
      workspaceId: principal.workspaceId,
      constituencyTitle: String(
        doc?.constituencyTitle || 'Narasaraopet Parliamentary Constituency',
      ),
      officeLabel: String(doc?.officeLabel || 'MP Office Management Desk'),
      defaultLanguage: doc?.defaultLanguage === 'te' ? 'te' : 'en',
      autoSyncVisitsToActivities: doc?.autoSyncVisitsToActivities !== false,
      emailAlertsEnabled: doc?.emailAlertsEnabled !== false,
      birthdayReminderHour: Number(doc?.birthdayReminderHour ?? 7),
      updatedAt: doc?.updatedAt ? String(doc.updatedAt) : null,
      updatedBy: doc?.updatedBy ? String(doc.updatedBy) : null,
    };
  }

  async updateOperationalSettings(
    principal: AuthenticatedPrincipal,
    body: {
      constituencyTitle?: string;
      officeLabel?: string;
      defaultLanguage?: 'en' | 'te';
      autoSyncVisitsToActivities?: boolean;
      emailAlertsEnabled?: boolean;
      birthdayReminderHour?: number;
    },
  ) {
    await this.ready();
    const current = await this.getOperationalSettings(principal);
    const next = {
      _id: `workspace_settings:${principal.workspaceId}`,
      workspaceId: principal.workspaceId,
      constituencyTitle:
        body.constituencyTitle !== undefined
          ? String(body.constituencyTitle).trim().slice(0, 120) ||
            current.constituencyTitle
          : current.constituencyTitle,
      officeLabel:
        body.officeLabel !== undefined
          ? String(body.officeLabel).trim().slice(0, 120) || current.officeLabel
          : current.officeLabel,
      defaultLanguage:
        body.defaultLanguage === 'te'
          ? 'te'
          : body.defaultLanguage === 'en'
            ? 'en'
            : current.defaultLanguage,
      autoSyncVisitsToActivities:
        body.autoSyncVisitsToActivities !== undefined
          ? Boolean(body.autoSyncVisitsToActivities)
          : current.autoSyncVisitsToActivities,
      emailAlertsEnabled:
        body.emailAlertsEnabled !== undefined
          ? Boolean(body.emailAlertsEnabled)
          : current.emailAlertsEnabled,
      birthdayReminderHour:
        body.birthdayReminderHour !== undefined &&
        Number.isInteger(Number(body.birthdayReminderHour)) &&
        Number(body.birthdayReminderHour) >= 0 &&
        Number(body.birthdayReminderHour) <= 20
          ? Number(body.birthdayReminderHour)
          : current.birthdayReminderHour,
      updatedAt: new Date().toISOString(),
      updatedBy: principal.email,
    };
    await this.db
      .collection('app_settings')
      .updateOne({ _id: next._id }, { $set: next }, { upsert: true });
    if (this.iam) {
      await this.iam.recordAudit({
        actorUserId: principal.id,
        actorEmail: principal.email,
        targetId: next._id,
        targetType: 'settings',
        workspaceId: principal.workspaceId,
        action: 'settings.updated',
        outcome: 'success',
        updatedValues: {
          constituencyTitle: next.constituencyTitle,
          defaultLanguage: next.defaultLanguage,
          birthdayReminderHour: next.birthdayReminderHour,
        },
      });
    }
    return next;
  }

  async globalSearch(
    principal: AuthenticatedPrincipal,
    rawQuery: string,
  ): Promise<{
    query: string;
    results: Array<{
      id: string;
      module: string;
      route: string;
      title: string;
      subtitle: string;
      location: string;
      status: string;
    }>;
  }> {
    await this.ready();
    const q = String(rawQuery || '')
      .trim()
      .toLowerCase();
    if (q.length < 2) return { query: q, results: [] };

    const results: Array<{
      id: string;
      module: string;
      route: string;
      title: string;
      subtitle: string;
      location: string;
      status: string;
    }> = [];
    const hierarchy = getDefaultLocationHierarchy();
    const rows = await this.db
      .collection(RECORDS)
      .find({})
      .limit(1500)
      .toArray();
    const visible = isDemoDataEnabled()
      ? rows
      : rows.filter((r) => !isDemoDoc(r));

    const routeMap: Record<string, string> = {
      grievances: '/grievances',
      projects: '/projects',
      people: '/people',
      campaigns: '/campaigns',
      events: '/outreach',
      followups: '/outreach',
      schedules: '/schedule',
      visits: '/schedule',
    };

    for (const row of visible) {
      const sec = String(row.section || '') as WorkspaceSection;
      if (!WORKSPACE_SECTIONS.includes(sec)) continue;
      const perms = sectionPerms(sec);
      if (
        !authorizeRecordAccess(principal, row, {
          permission: perms.view,
          confidentialPermission: perms.confidential,
          hierarchy,
        }).allowed
      ) {
        continue;
      }
      const hay = [
        row.title,
        row.fullName,
        row.srNumber,
        row.detail,
        row.village,
        row.mandal,
        row.assemblyConstituency,
        row.followUpDepartment,
        row.place,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
      results.push({
        id: String(row._id),
        module: sec,
        route: routeMap[sec] || '/',
        title: String(row.fullName || row.title || 'Record'),
        subtitle: String(row.detail || row.followUpDepartment || '').slice(
          0,
          120,
        ),
        location: [row.village, row.mandal, row.assemblyConstituency]
          .filter(Boolean)
          .join(', '),
        status: String(row.status || ''),
      });
      if (results.length >= 25) break;
    }

    if (
      results.length < 35 &&
      hasPermission(principal, 'office_data.view') &&
      typeof this.db.query === 'function'
    ) {
      const allowConf = hasPermission(principal, 'office_data.confidential');
      const docs = await this.db
        .query<Record<string, unknown>>(
          `SELECT id, title, target_section, document_category, original_filename,
                  assembly_constituency, mandal_or_municipality, village_or_gp,
                  processing_status, is_confidential
           FROM mediasphere.office_data_source_documents
           WHERE workspace_id = $1
             AND COALESCE(is_deleted, false) = false
             AND is_archived = false
             ${allowConf ? '' : 'AND COALESCE(is_confidential, false) = false'}
             AND (title ILIKE $2 OR original_filename ILIKE $2 OR COALESCE(document_summary,'') ILIKE $2 OR COALESCE(assembly_constituency,'') ILIKE $2 OR COALESCE(mandal_or_municipality,'') ILIKE $2 OR COALESCE(village_or_gp,'') ILIKE $2)
           ORDER BY uploaded_at DESC
           LIMIT 12`,
          [principal.workspaceId, `%${q.replace(/[%_\\]/g, '')}%`],
        )
        .catch(() => []);
      for (const d of docs) {
        if (
          principal.locationScope.mode !== 'workspace' &&
          !recordMatchesLocationScope(
            principal.locationScope,
            {
              assemblyConstituency: d.assembly_constituency,
              mandal: d.mandal_or_municipality,
              village: d.village_or_gp,
            },
            hierarchy,
          )
        ) {
          continue;
        }
        results.push({
          id: String(d.id),
          module: 'uploads',
          route: '/uploads',
          title: String(d.title || d.original_filename),
          subtitle: `${String(d.target_section || 'official_documents')} • ${String(d.original_filename || '')}`,
          location: [
            d.village_or_gp,
            d.mandal_or_municipality,
            d.assembly_constituency,
          ]
            .filter(Boolean)
            .join(', '),
          status: String(d.processing_status || 'uploaded'),
        });
      }
    }

    if (results.length < 40 && hasPermission(principal, 'birthdays.view')) {
      const bdays = await this.db
        .collection('birthday_contacts')
        .find({})
        .toArray()
        .catch(() => []);
      for (const b of bdays) {
        if (b.isArchived) continue;
        const hay = [b.name, b.place, b.designation]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
        results.push({
          id: String(b._id),
          module: 'birthdays',
          route: '/birthdays',
          title: String(b.name || 'Contact'),
          subtitle: String(b.designation || 'Birthday Contact'),
          location: String(b.place || ''),
          status: b.birthday ? `Birthday ${String(b.birthday)}` : 'Contact',
        });
        if (results.length >= 40) break;
      }
    }

    return { query: rawQuery.trim(), results };
  }

  async analyticsOverview(
    principal: AuthenticatedPrincipal,
    filters: {
      assemblyConstituency?: string;
      mandal?: string;
      dateFrom?: string;
      dateTo?: string;
    } = {},
  ) {
    await this.ready();
    const hierarchy = getDefaultLocationHierarchy();
    const rows = await this.db
      .collection(RECORDS)
      .find({})
      .limit(5000)
      .toArray();
    const visible = isDemoDataEnabled()
      ? rows
      : rows.filter((r) => !isDemoDoc(r));

    const matchFilter = (r: Record<string, unknown>) => {
      if (
        filters.assemblyConstituency &&
        String(r.assemblyConstituency || '').toLowerCase() !==
          filters.assemblyConstituency.toLowerCase()
      ) {
        return false;
      }
      if (
        filters.mandal &&
        String(r.mandal || '').toLowerCase() !== filters.mandal.toLowerCase()
      ) {
        return false;
      }
      const d = String(r.visitDate || r.date || r.createdAt || '').slice(0, 10);
      if (filters.dateFrom && d && d < filters.dateFrom) return false;
      if (filters.dateTo && d && d > filters.dateTo) return false;
      return true;
    };

    const allowedBySection = new Map<string, Array<Record<string, unknown>>>();
    for (const sec of WORKSPACE_SECTIONS) {
      const perms = sectionPerms(sec);
      if (!hasPermission(principal, perms.view)) {
        allowedBySection.set(sec, []);
        continue;
      }
      allowedBySection.set(
        sec,
        visible.filter((r) => {
          if (String(r.section || '') !== sec) return false;
          if (!matchFilter(r)) return false;
          return authorizeRecordAccess(principal, r, {
            permission: perms.view,
            confidentialPermission: perms.confidential,
            hierarchy,
          }).allowed;
        }),
      );
    }

    const grievances = allowedBySection.get('grievances') || [];
    const projects = allowedBySection.get('projects') || [];
    const events = allowedBySection.get('events') || [];
    const followups = allowedBySection.get('followups') || [];
    const schedules = [
      ...(allowedBySection.get('schedules') || []),
      ...(allowedBySection.get('visits') || []),
    ];

    const linkedCanonicalIds = new Set(
      [...grievances, ...projects, ...events, ...schedules]
        .map((r) => String(r._id || ''))
        .filter(Boolean),
    );

    let welfareCount = 0;
    let welfareSanctionedInr = 0;
    let welfareExpenditureInr = 0;
    let officeProjectsCount = 0;
    let officeProjectsSanctionedInr = 0;
    let officeActivitiesCount = 0;
    let locationProfilesCount = 0;

    if (
      hasPermission(principal, 'office_data.view') &&
      typeof this.db.query === 'function'
    ) {
      const confClause = hasPermission(principal, 'office_data.confidential')
        ? ''
        : 'AND COALESCE(is_confidential, false) = false';
      const geoSql: string[] = ['workspace_id = $1', 'is_archived = false'];
      const geoParams: unknown[] = [principal.workspaceId];
      if (filters.assemblyConstituency) {
        geoParams.push(filters.assemblyConstituency);
        geoSql.push(
          `lower(COALESCE(assembly_constituency,'')) = lower($${geoParams.length})`,
        );
      }
      if (filters.mandal) {
        geoParams.push(filters.mandal);
        geoSql.push(
          `lower(COALESCE(mandal_or_municipality,'')) = lower($${geoParams.length})`,
        );
      }
      const whereClause = `${geoSql.join(' AND ')} ${confClause}`;

      const [wRows, pRows, aRows, lRows] = await Promise.all([
        this.db
          .query<{
            sanctioned_amount_inr: string | null;
            expenditure_amount_inr: string | null;
          }>(
            `SELECT sanctioned_amount_inr, expenditure_amount_inr FROM mediasphere.office_data_welfare_financials WHERE ${whereClause}`,
            geoParams,
          )
          .catch(() => []),
        this.db
          .query<{
            existing_project_ref: string | null;
            sanctioned_amount_inr: string | null;
          }>(
            `SELECT existing_project_ref, sanctioned_amount_inr FROM mediasphere.office_data_development_projects WHERE ${whereClause}`,
            geoParams,
          )
          .catch(() => []),
        this.db
          .query<{ existing_record_ref: string | null }>(
            `SELECT existing_record_ref FROM mediasphere.office_data_activities WHERE ${whereClause}`,
            geoParams,
          )
          .catch(() => []),
        this.db
          .query<{ cnt: number }>(
            `SELECT count(*)::int AS cnt FROM mediasphere.office_data_location_profiles WHERE ${whereClause}`,
            geoParams,
          )
          .catch(() => [{ cnt: 0 }]),
      ]);

      welfareCount = wRows.length;
      for (const w of wRows) {
        welfareSanctionedInr += Number(w.sanctioned_amount_inr || 0);
        welfareExpenditureInr += Number(w.expenditure_amount_inr || 0);
      }
      for (const p of pRows) {
        if (
          p.existing_project_ref &&
          linkedCanonicalIds.has(p.existing_project_ref)
        ) {
          continue;
        }
        officeProjectsCount += 1;
        officeProjectsSanctionedInr += Number(p.sanctioned_amount_inr || 0);
      }
      for (const a of aRows) {
        if (
          a.existing_record_ref &&
          linkedCanonicalIds.has(a.existing_record_ref)
        ) {
          continue;
        }
        officeActivitiesCount += 1;
      }
      locationProfilesCount = Number(lRows[0]?.cnt || 0);
    }

    const constituencyMap = new Map<
      string,
      {
        constituency: string;
        grievances: number;
        projects: number;
        events: number;
      }
    >();
    const bump = (
      acRaw: unknown,
      field: 'grievances' | 'projects' | 'events',
    ) => {
      const ac = String(acRaw || 'Unspecified').trim() || 'Unspecified';
      const cur = constituencyMap.get(ac) || {
        constituency: ac,
        grievances: 0,
        projects: 0,
        events: 0,
      };
      cur[field] += 1;
      constituencyMap.set(ac, cur);
    };
    grievances.forEach((g) => bump(g.assemblyConstituency, 'grievances'));
    projects.forEach((p) => bump(p.assemblyConstituency, 'projects'));
    events.forEach((e) => bump(e.assemblyConstituency, 'events'));

    return {
      grievances: {
        total: grievances.length,
        pending: grievances.filter(
          (g) =>
            !['resolved', 'completed', 'closed'].includes(
              String(g.status || '').toLowerCase(),
            ),
        ).length,
        resolved: grievances.filter((g) =>
          ['resolved', 'completed', 'closed'].includes(
            String(g.status || '').toLowerCase(),
          ),
        ).length,
      },
      projects: {
        total: projects.length + officeProjectsCount,
        canonicalCount: projects.length,
        officeDataCount: officeProjectsCount,
        sanctionedInr:
          projects.reduce(
            (sum, p) =>
              sum +
              (Number(
                String(p.sanctionedAmount || '').replace(/[^\d.]/g, ''),
              ) || 0),
            0,
          ) + officeProjectsSanctionedInr,
      },
      welfare: {
        records: welfareCount,
        sanctionedInr: welfareSanctionedInr,
        expenditureInr: welfareExpenditureInr,
      },
      eventsAndFollowups: {
        events: events.length,
        followups: followups.length,
      },
      activities: {
        schedulesAndVisits: schedules.length,
        officeActivities: officeActivitiesCount,
      },
      constituency: {
        locationProfiles: locationProfilesCount,
        breakdown: Array.from(constituencyMap.values()),
      },
    };
  }

  private async ready(): Promise<void> {
    const ok = await this.db.ensureConnected();
    if (!ok) throw new ServiceUnavailableException('Database is not connected');
  }

  private secret(): string {
    return (
      this.config.get<string>('admin.sessionSecret') ||
      'mediasphere-admin-dev-insecure'
    );
  }

  private sign(userId: string): string {
    const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 12;
    const payload = `${userId}.${exp}`;
    const sig = createHmac('sha256', this.secret())
      .update(`jv:${payload}`)
      .digest('hex');
    return `${payload}.${sig}`;
  }

  verify(token: string): string {
    const parts = token.split('.');
    if (parts.length !== 3) throw new UnauthorizedException('Session expired');
    const [userId, exp, sig] = parts;
    const expected = createHmac('sha256', this.secret())
      .update(`jv:${userId}.${exp}`)
      .digest('hex');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new UnauthorizedException('Session expired');
    if (Number(exp) < Math.floor(Date.now() / 1000))
      throw new UnauthorizedException('Session expired');
    return userId;
  }
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, 'hex');
  if (next.length !== prev.length) return false;
  return timingSafeEqual(next, prev);
}

/**
 * Dispatches action request to the department.
 * Prioritizes native WhatsApp interactive buttons so the department user can
 * manage the grievance entirely inside WhatsApp without external links.
 */
function clean(value: string): string {
  return (
    value
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/ {2,}/g, ' ')
      .trim()
      .slice(0, 200) || '—'
  );
}

export interface DepartmentRecipient {
  phone: string;
  source: string;
  required: boolean;
}

function leaderPhoneSet(): Set<string> {
  const names = [GENERAL_DESK.leader, ...DESKS.map((desk) => desk.leader)];
  const phones = new Set<string>();
  for (const name of names) {
    const found = phoneForName(name);
    const phone = found ? whatsappNumber(found) : '';
    if (phone) phones.add(phone);
  }
  return phones;
}

/**
 * Department inbox first. Assigned officer and directory matches are extra.
 * Leader numbers and the grievance lead phone are never included.
 */
export function resolveDepartmentRecipients(
  desk: { department: string; place: string; leader: string },
  record?: WorkspaceRecord,
  env: NodeJS.ProcessEnv = process.env,
): DepartmentRecipient[] {
  const leaders = leaderPhoneSet();
  const chosen = new Map<string, DepartmentRecipient>();
  const add = (raw: string, source: string, required: boolean) => {
    const phone = whatsappNumber(raw);
    if (!phone || leaders.has(phone)) return;
    const current = chosen.get(phone);
    if (!current) {
      chosen.set(phone, { phone, source, required });
      return;
    }
    if (required) current.required = true;
  };

  const configuredInbox = (env.DEPARTMENT_WHATSAPP || '').trim();
  const inbox = whatsappNumber(configuredInbox || DEPARTMENT_WHATSAPP);
  if (inbox) {
    add(
      inbox,
      configuredInbox ? 'DEPARTMENT_WHATSAPP' : 'department_inbox',
      true,
    );
  }

  if (record?.assignedOfficer) {
    const officer = phoneForName(record.assignedOfficer);
    if (officer) add(officer, 'assigned_officer', false);
  }

  const deptName =
    record?.followUpDepartment || record?.department || desk.department;
  if (deptName) {
    const match = phoneForName(deptName);
    if (match) add(match, 'department_directory', false);
  }

  for (const item of (env.DEPARTMENT_PHONES || '').split(',')) {
    add(item, 'DEPARTMENT_PHONES', false);
  }

  return [...chosen.values()];
}

function metaAccepted(result: unknown): {
  ok: boolean;
  messageId: string | null;
} {
  if (!result || typeof result !== 'object')
    return { ok: false, messageId: null };
  const body = result as Record<string, unknown>;
  const messages = body.messages;
  if (Array.isArray(messages) && messages.length) {
    const id = (messages[0] as Record<string, unknown>).id;
    if (id) return { ok: true, messageId: String(id) };
  }
  if (body.success === true) return { ok: true, messageId: null };
  return { ok: false, messageId: null };
}

/** Approved dynamic template already on this WhatsApp account. */
const APPROVED_DYNAMIC_TEMPLATE = 'jv_mp_action_request';
/** Utility template for a department work update. It can be delivered after the 24-hour window. */
const WORK_UPDATE_TEMPLATE = 'jv_dept_work_update';

export interface WorkPrompt {
  phone: string;
  recordId: string;
  messageId: string;
  department: string;
}

async function notifyWorkStarted(
  phone: string,
  detail: {
    reference: string;
    title: string;
    location: string;
    department: string;
    token: string;
    status?: string;
  },
): Promise<Record<string, unknown>> {
  const logger = new Logger('WorkStartedNotice');
  const tail = phone ? phone.slice(-4) : 'none';
  if (!phone) {
    const missing = {
      accepted: false,
      recipientTail: tail,
      channel: 'none',
      error: 'raiser WhatsApp number is missing',
      at: new Date().toISOString(),
    };
    logger.warn('Work-started notice skipped: raiser number is missing');
    await recordOutboundAttempt({
      accepted: false,
      error: String(missing.error),
      notificationType: 'work_started',
    });
    return missing;
  }
  const reference = clean(
    `${detail.reference || 'your request'}${detail.location ? ` - ${detail.location}` : ''}`,
  );
  try {
    const sent = await sendTemplateMessage(phone, APPROVED_DYNAMIC_TEMPLATE, {
      language: 'en',
      bodyParameters: [
        clean(detail.department || 'Department'),
        clean(detail.title || detail.reference || 'your grievance'),
        reference,
        clean(detail.status || 'Work Started'),
      ],
      urlButton: detail.token ? `progress/${detail.token}` : undefined,
    });
    const accepted = metaAccepted(sent);
    if (!accepted.ok)
      throw new Error('Meta did not accept the approved dynamic template');
    await recordOutboundAttempt({
      accepted: true,
      messageId: accepted.messageId,
      notificationType: 'work_started',
      httpCode: 200,
    });
    logger.log(`Work-started template accepted for ${tail}`);
    return {
      accepted: true,
      recipientTail: tail,
      channel: 'template',
      messageId: accepted.messageId,
      error: null,
      at: new Date().toISOString(),
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'send failed';
    logger.warn(`Work-started notice failed for ${tail}: ${reason}`);
    await recordOutboundAttempt({
      accepted: false,
      error: reason,
      notificationType: 'work_started',
    });
    return {
      accepted: false,
      recipientTail: tail,
      channel: 'template',
      error: reason.slice(0, 300),
      at: new Date().toISOString(),
    };
  }
}

function templateNotReady(err: unknown): boolean {
  const code = err instanceof WhatsAppSendError ? err.metaErrorCode : undefined;
  if (
    code === 132000 ||
    code === 132001 ||
    code === 132005 ||
    code === 132007 ||
    code === 132012 ||
    code === 132015 ||
    code === 132016
  )
    return true;
  const text = (err instanceof Error ? err.message : '').toLowerCase();
  return (
    text.includes('template') &&
    (text.includes('not approved') ||
      text.includes('does not exist') ||
      text.includes('pending') ||
      text.includes('in review') ||
      text.includes('unavailable') ||
      text.includes('132001') ||
      text.includes('132015') ||
      text.includes('132016'))
  );
}

async function sendDepartmentActionNotice(
  desk: { department: string; place: string; leader: string },
  issue: string,
  recordId: string,
  token: string,
  record?: WorkspaceRecord,
  env: NodeJS.ProcessEnv = process.env,
  onPrompt?: (prompt: WorkPrompt) => void,
): Promise<{ template: boolean; interactive: boolean }> {
  const logger = new Logger('DepartmentNotice');
  const when = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

  const bodyText =
    `📋 *UPDATE WORK PROGRESS*\n\n` +
    `*Department:* ${clean(desk.department)}\n` +
    `*Work:* ${clean(issue)}\n` +
    `*Location:* ${clean(desk.place)}\n` +
    `*Date:* ${when}\n\n` +
    `Tap Update work and choose the progress.`;

  const rows = [
    {
      id: `dept:work:${recordId}:pending`,
      title: 'Pending',
      description: 'Work has not started',
    },
    {
      id: `dept:work:${recordId}:started`,
      title: 'Started',
      description: 'The department has started the work',
    },
    {
      id: `dept:work:${recordId}:progress`,
      title: 'In progress',
      description: 'Work is currently in progress',
    },
    {
      id: `dept:work:${recordId}:needtime`,
      title: 'Need time',
      description: 'Extend the deadline by 15 days',
    },
  ];

  const recipients = resolveDepartmentRecipients(desk, record, env);
  if (!recipients.some((item) => item.required)) {
    throw new Error('Department WhatsApp number is missing or invalid.');
  }
  let requiredAccepted = false;
  let usedInteractive = false;
  let usedTemplate = false;
  let lastError: unknown = null;
  const status = clean(record?.resolutionStatus || record?.status || 'Pending');

  for (const recipient of recipients) {
    logger.log(
      `Department notice source=${recipient.source} tail=${recipient.phone.slice(-4)} required=${recipient.required}`,
    );
    let templateMessageId: string | null = null;
    try {
      templateMessageId = await sendWorkUpdateTemplate(
        recipient.phone,
        {
          department: clean(desk.department),
          work: clean(issue),
          location: clean(desk.place || record?.village || 'Palnadu'),
          status,
          when,
          token,
        },
        env,
      );
      if (recipient.required) {
        requiredAccepted = true;
        usedTemplate = true;
      }
      if (templateMessageId && onPrompt) {
        onPrompt({
          phone: recipient.phone,
          recordId,
          messageId: templateMessageId,
          department: desk.department,
        });
      }
    } catch (err) {
      lastError = err;
      const reason = err instanceof Error ? err.message : 'send failed';
      logger.warn(
        `Department template failed source=${recipient.source} tail=${recipient.phone.slice(-4)}: ${reason}`,
      );
    }

    try {
      const sent = await sendReplyList(recipient.phone, bodyText, rows, {
        button: 'Update work',
        section: 'Work progress',
        fetchImpl: fetch,
        env,
      });
      const accepted = metaAccepted(sent);
      if (!accepted.ok) {
        throw new Error(
          'Meta did not accept the interactive department message',
        );
      }
      await recordOutboundAttempt({
        accepted: true,
        messageId: accepted.messageId,
        httpCode: 200,
        notificationType: 'department_approval',
      });
      if (recipient.required) {
        requiredAccepted = true;
        usedInteractive = true;
      }
    } catch (err) {
      if (!templateMessageId) lastError = lastError || err;
      const reason = err instanceof Error ? err.message : 'send failed';
      logger.warn(
        `Department menu failed source=${recipient.source} tail=${recipient.phone.slice(-4)}: ${reason}`,
      );
      if (!templateMessageId) {
        await recordOutboundAttempt({
          accepted: false,
          error: reason,
          notificationType: 'department_approval',
        });
      }
    }
  }

  if (!requiredAccepted) {
    const reason =
      lastError instanceof Error
        ? lastError.message
        : 'The department WhatsApp number did not accept the notification.';
    throw new Error(reason);
  }
  return { template: usedTemplate, interactive: usedInteractive };
}

/** The utility template is delivered at any time. The older template covers the review period. */
async function sendWorkUpdateTemplate(
  phone: string,
  detail: {
    department: string;
    work: string;
    location: string;
    status: string;
    when: string;
    token: string;
  },
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const attempt = async (
    name: string,
    bodyParameters: string[],
    urlButton?: string,
  ) => {
    const sent = await sendTemplateMessage(phone, name, {
      language: 'en',
      bodyParameters,
      ...(urlButton ? { urlButton } : {}),
      env,
    });
    const accepted = metaAccepted(sent);
    if (!accepted.ok)
      throw new Error('Meta did not accept the department template');
    await recordOutboundAttempt({
      accepted: true,
      messageId: accepted.messageId,
      httpCode: 200,
      notificationType: 'department_work_update',
    });
    return accepted.messageId;
  };
  try {
    return await attempt(WORK_UPDATE_TEMPLATE, [
      detail.department,
      detail.work,
      detail.location,
      detail.status,
    ]);
  } catch (err) {
    if (!templateNotReady(err)) throw err;
    return attempt(
      APPROVED_DYNAMIC_TEMPLATE,
      [detail.department, detail.work, detail.location, detail.when],
      detail.token ? `progress/${detail.token}` : undefined,
    );
  }
}

/** Backward-compatible alias */
async function sendDepartmentLink(
  desk: { department: string; place: string; leader: string },
  issue: string,
  token: string,
  recordId?: string,
): Promise<void> {
  await sendDepartmentActionNotice(desk, issue, recordId || '', token);
}

function whatsappNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 8 && digits.length <= 15) return digits;
  return '';
}

async function sendQuiet(phone: string, body: string): Promise<boolean> {
  try {
    await sendTextMessage(phone, body);
    return true;
  } catch {
    return false;
  }
}

function asId(id: string): ObjectId | string {
  return ObjectId.isValid(id) && String(new ObjectId(id)) === id
    ? new ObjectId(id)
    : id;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function simpleStored(
  input: { title?: string; detail?: string; status?: string } & CaseInput,
): Record<string, unknown> {
  return {
    title: (input.title || '').trim(),
    detail: (input.detail || '').trim(),
    status: input.status || 'Open',
    place: input.place || '',
    visitDate: input.visitDate || '',
    visitTime: input.visitTime || '',
    leadPhone: input.leadPhone || '',
    fullName: input.fullName || input.title || '',
    contactNumber: input.contactNumber || '',
    designation: input.designation || '',
    village: input.village || '',
    mandal: input.mandal || '',
    division: input.division || '',
    assemblyConstituency: input.assemblyConstituency || '',
    dateOfVisit: input.dateOfVisit || input.visitDate || '',
    categories: input.categories || [],
    actionToBeTaken: input.actionToBeTaken || '',
    assignedOfficer: input.assignedOfficer || '',
    followUpKind: input.followUpKind || '',
  };
}

function storedCase(input: CaseInput): Record<string, unknown> {
  const categories = input.categories || [];
  const place = [
    input.village,
    input.mandal,
    input.division,
    input.assemblyConstituency,
  ]
    .filter(Boolean)
    .join(', ');
  return {
    title: (input.fullName || '').trim(),
    detail: caseDetail(input),
    status: input.resolutionStatus || 'Open',
    srNumber: input.srNumber || '',
    fullName: input.fullName || '',
    contactNumber: input.contactNumber || '',
    address: input.address || '',
    email: input.email || '',
    village: input.village || '',
    mandal: input.mandal || '',
    division: input.division || '',
    assemblyConstituency: input.assemblyConstituency || '',
    dateOfVisit: input.dateOfVisit || '',
    referenceName: input.referenceName || '',
    referenceNumber: input.referenceNumber || '',
    categories,
    others: categories.includes('Others') ? input.others || '' : '',
    actionTaken: input.actionTaken || '',
    actionToBeTaken: input.actionToBeTaken || '',
    assignedOfficer: input.assignedOfficer || '',
    assignedOfficerPhone: input.assignedOfficerPhone || '',
    designation: input.designation || '',
    followUpKind: input.followUpKind || '',
    issueDetail: input.issueDetail || '',
    resolutionStatus: input.resolutionStatus || '',
    deadline: input.deadline || '',
    place,
    visitDate: input.dateOfVisit || '',
  };
}

function caseDetail(input: CaseInput): string {
  const picked = (input.categories || []).filter((item) => item !== 'Others');
  if (input.categories?.includes('Others') && input.others)
    picked.push(input.others);
  return [
    picked.join(', '),
    input.issueDetail ? `Representation: ${input.issueDetail}` : '',
    input.actionToBeTaken ? `Action to be taken: ${input.actionToBeTaken}` : '',
  ]
    .filter(Boolean)
    .join('. ');
}

function toRecord(doc: Record<string, unknown>): WorkspaceRecord {
  const categories = Array.isArray(doc.categories)
    ? doc.categories.map((item) => String(item))
    : [];
  return {
    id: String(doc._id),
    section: doc.section as WorkspaceSection,
    title: String(doc.title || ''),
    detail: String(doc.detail || ''),
    status: String(doc.status || 'Open'),
    date:
      text(doc.dateOfVisit) ||
      text(doc.visitDate) ||
      String(doc.createdAt || ''),
    createdBy: String(doc.createdBy || ''),
    followUpDepartment: text(doc.followUpDepartment) || text(doc.department),
    srNumber: text(doc.srNumber),
    fullName: text(doc.fullName),
    contactNumber: text(doc.contactNumber),
    address: text(doc.address),
    email: text(doc.email),
    village: text(doc.village),
    mandal: text(doc.mandal),
    division: text(doc.division),
    assemblyConstituency: text(doc.assemblyConstituency),
    dateOfVisit: text(doc.dateOfVisit),
    referenceName: text(doc.referenceName),
    referenceNumber: text(doc.referenceNumber),
    categories,
    others: text(doc.others),
    actionTaken: text(doc.actionTaken),
    actionToBeTaken: text(doc.actionToBeTaken),
    assignedOfficer: text(doc.assignedOfficer),
    assignedOfficerPhone: text(doc.assignedOfficerPhone),
    issueDetail: text(doc.issueDetail),
    resolutionStatus: text(doc.resolutionStatus),
    deadline: text(doc.deadline),
    place: text(doc.place),
    visitDate: text(doc.visitDate) || text(doc.dateOfVisit),
    visitTime: text(doc.visitTime),
    leadPhone: text(doc.leadPhone),
    designation: text(doc.designation),
    followUpKind: text(doc.followUpKind),
    progressToken: text(doc.progressToken),
    progressStages: stagesOf(doc.progressStages),
    progressUpdatedAt: text(doc.progressUpdatedAt),
    progressRemarks: text(doc.progressRemarks || doc.remarks),
    remarks: text(doc.remarks || doc.progressRemarks),
    progressHistory: historyOf(doc.progressHistory),
    workStartedNotifiedAt: text(doc.workStartedNotifiedAt),
    scannedDocuments: documentsOf(doc.scannedDocuments || doc.documents),
    ...deskFields(doc),
  };
}

function historyOf(value: unknown): ProgressHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    const timestamp = text(entry.timestamp);
    const status = text(entry.status);
    if (!timestamp && !status) return [];
    return [
      {
        timestamp: timestamp || new Date().toISOString(),
        status: status || 'Pending',
        remarks: text(entry.remarks),
        department: text(entry.department),
        stages: stagesOf(entry.stages),
      },
    ];
  });
}

function deskFields(doc: Record<string, unknown>): {
  department: string;
  leader: string;
} {
  const section = String(doc.section || '');
  if (section !== 'grievances' && section !== 'projects')
    return { department: '', leader: '' };
  const desk = assignDesk(
    `${text(doc.title)} ${text(doc.detail)} ${text(doc.village)} ${text(doc.place)}`,
  );
  return {
    department:
      text(doc.followUpDepartment) || text(doc.department) || desk.department,
    leader: desk.leader,
  };
}

function stagesOf(value: unknown): ProgressStage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const stage = item as Record<string, unknown>;
    const status =
      stage.status === 'Completed' ||
      stage.status === 'In progress' ||
      stage.status === 'Pending'
        ? stage.status
        : 'Pending';
    const name = text(stage.name);
    if (!name) return [];
    return [{ name, status, note: text(stage.note) }];
  });
}

function reportOf(record: WorkspaceRecord): ReportRow {
  const issue = record.detail || record.title;
  const desk = assignDesk(
    `${record.title} ${record.detail} ${record.village} ${record.place}`,
  );
  return {
    title: record.fullName || record.title,
    detail: issue,
    status: shownWorkStatus(record),
    department: record.followUpDepartment || desk.department,
    place:
      [record.village, record.mandal, record.assemblyConstituency]
        .filter(Boolean)
        .join(', ') ||
      record.place ||
      desk.place,
    leader: desk.leader,
    officer: record.assignedOfficer,
    action: record.actionToBeTaken,
    deadline: record.deadline,
    remarks: record.progressRemarks || record.remarks || '',
    stages: record.progressStages.length
      ? record.progressStages
      : defaultStages(),
    updatedAt: record.progressUpdatedAt,
  };
}

function shownWorkStatus(record: WorkspaceRecord): string {
  const status = (record.status || '').trim();
  const note = (record.progressRemarks || '').trim();
  const chosen = [
    'Pending',
    'Started',
    'In progress',
    'Need time',
    'Completed',
    'Resolved',
  ];
  if (chosen.includes(status)) return status;
  if (note === 'Work Started') return 'Started';
  if (chosen.includes(note)) return note;
  const active = (record.progressStages || []).some(
    (stage) => stage.status === 'In progress' || stage.status === 'Completed',
  );
  if (
    active &&
    (status === 'Approved' || status === 'Reviewed' || status === 'Open')
  ) {
    return 'In progress';
  }
  return status || 'Open';
}

function fileName(title: string, extension: string): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'report';
  return `${slug}.${extension}`;
}

function documentsOf(value: unknown): GrievanceDocument[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const doc = item as Record<string, unknown>;
    const id = text(doc.id);
    if (!id) return [];
    const status =
      doc.status === 'completed' ||
      doc.status === 'failed' ||
      doc.status === 'processing'
        ? doc.status
        : 'completed';
    return [
      {
        id,
        filename: text(doc.filename) || 'document',
        mimeType: text(doc.mimeType) || 'application/octet-stream',
        sizeBytes: Number(doc.sizeBytes) || 0,
        uploadedAt: text(doc.uploadedAt) || new Date().toISOString(),
        status,
        extractedText: text(doc.extractedText),
        structuredData: doc.structuredData as
          GrievanceExtractedData | undefined,
        errorMessage: text(doc.errorMessage),
      },
    ];
  });
}
