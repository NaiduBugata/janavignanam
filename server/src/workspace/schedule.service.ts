import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ObjectId } from 'mongodb';
import { isDemoDataEnabled, isDemoDoc } from '../admin/demo-data';
import {
  freeTextOpen,
  maskPhone,
  normalizeContactPhone,
  whatsappSenderReady,
} from '../birthdays/birthdays';
import { bestState, deliveryError, type DeliveryState } from '../birthdays/messages';
import { DatabaseService } from '../database/database.service';
import { mpPhones } from '../whatsapp/whatsapp.audience';
import {
  recordOutboundAttempt,
  sendImageMessage,
  sendImageTemplateMessage,
  uploadWhatsAppMedia,
  WhatsAppSendError,
} from '../whatsapp/whatsapp.send';
import {
  canEditSchedule,
  canSendSchedule,
  canViewSchedule,
  dateInIndia,
  DEFAULT_WHATSAPP_TEMPLATE_ID,
  findOverlappingSchedules,
  formatDisplayDate,
  getAuthorizedWorkspaceId,
  isValidIsoDate,
  SCHEDULE_TEMPLATES,
  sortSchedules,
  toPublicScheduleEvent,
  toScheduleItem,
  validateScheduleInput,
  type PublicScheduleEvent,
  type ScheduleAuthUser,
  type ScheduleInput,
  type ScheduleItem,
  type ScheduleViewFilter,
} from './schedule';
import {
  buildScheduleSvgs,
  renderSchedulePngSet,
  type RenderedScheduleImageSet,
} from './schedule-image';

const RECORDS = 'jv_records';
const SEND_LOGS = 'schedule_send_logs';
const BIRTHDAYS = 'birthday_contacts';
const SCHEDULE_SECTIONS = ['schedules', 'visits'] as const;

export type ScheduleUserContext = ScheduleAuthUser;

function deterministicId(prefix: string, rawKey: string): string {
  const hash = createHash('sha256').update(rawKey).digest('hex').slice(0, 24);
  return `${prefix}_${hash}`;
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return code === 11000 || code === '23505' || msg.includes('duplicate');
}

function assertWorkspace(user?: ScheduleUserContext): string {
  const ws = getAuthorizedWorkspaceId(user);
  if (!ws) {
    throw new ForbiddenException(
      'Schedule access requires an explicit workspace assignment on your account.',
    );
  }
  return ws;
}

function assertCanView(user?: ScheduleUserContext): string {
  if (!canViewSchedule(user)) {
    throw new ForbiddenException(
      'You are not authorized to view schedules. Contact an administrator to assign your schedule role.',
    );
  }
  return assertWorkspace(user);
}

function assertCanEdit(user?: ScheduleUserContext): string {
  if (!canEditSchedule(user)) {
    throw new ForbiddenException(
      'You are not authorized to create or edit schedules.',
    );
  }
  return assertWorkspace(user);
}

function assertCanSend(user?: ScheduleUserContext): string {
  if (!canSendSchedule(user)) {
    throw new ForbiddenException(
      'You are not authorized to send schedules via WhatsApp.',
    );
  }
  return assertWorkspace(user);
}

export interface ListSchedulesResult {
  items: ScheduleItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  view: ScheduleViewFilter;
  date: string | null;
  today: string;
}

export interface ScheduleSaveResult {
  saved: boolean;
  requiresOverlapConfirmation?: boolean;
  conflicts?: Array<{
    id: string;
    title: string;
    scheduleDate: string;
    startTime: string;
    endTime: string;
    venue: string;
    status: string;
  }>;
  message: string;
  schedule?: ScheduleItem;
}

export interface SendToMpRequest {
  mode: 'daily' | 'single';
  date?: string;
  scheduleId?: string;
  templateId: number;
  confirmed: boolean;
  idempotencyKey?: string;
}

export interface ScheduleSendLog {
  id: string;
  mode: 'daily' | 'single';
  date: string;
  scheduleId: string | null;
  templateId: number;
  templateLabel: string;
  pages: number;
  revisionHash: string;
  recipientMasked: string;
  status: DeliveryState | 'configuration_required' | 'duplicate_skipped';
  messageIds: string[];
  error: string | null;
  userMessage?: string;
  metaTemplateStatus?: string | null;
  sentBy: string;
  at: string;
  idempotencyKey: string | null;
  usedTemplate: boolean;
}

function formatDateParam(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!match) return formatDisplayDate(isoDate);
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0),
  );
  const month = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  }).format(dt);
  return `${Number(match[3])} ${month} ${match[1]}`;
}

function graphVersion(env: NodeJS.ProcessEnv): string {
  return (
    (
      env.META_API_VERSION ||
      env.WHATSAPP_GRAPH_API_VERSION ||
      'v25.0'
    ).trim() || 'v25.0'
  );
}

const TEMPLATE_STATUS_CACHE_MS = 60_000;
const templateStatusCache = new Map<
  string,
  {
    at: number;
    value: {
      found: boolean;
      status: string | null;
      category: string | null;
      rejectedReason: string | null;
      id: string | null;
    };
  }
>();

export function clearScheduleTemplateStatusCache(): void {
  templateStatusCache.clear();
}

export async function fetchScheduleTemplateStatus(
  templateName: string,
  language: string,
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  found: boolean;
  status: string | null;
  category: string | null;
  rejectedReason: string | null;
  id: string | null;
}> {
  const wabaId = (
    env.WHATSAPP_WABA_ID ||
    env.WHATSAPP_BUSINESS_ACCOUNT_ID ||
    ''
  ).trim();
  const token = (env.WHATSAPP_ACCESS_TOKEN || '').trim();
  if (!wabaId || !token || !templateName) {
    return { found: false, status: null, category: null, rejectedReason: null, id: null };
  }
  const cacheKey = `${wabaId}:${templateName}:${language}`;
  const cached = templateStatusCache.get(cacheKey);
  if (cached && fetchImpl === fetch && Date.now() - cached.at < TEMPLATE_STATUS_CACHE_MS) {
    return cached.value;
  }
  const url = `https://graph.facebook.com/${graphVersion(env)}/${wabaId}/message_templates?name=${encodeURIComponent(templateName)}&fields=id,name,status,category,language,rejected_reason`;
  const res = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    data?: Array<Record<string, unknown>>;
  };
  if (!res.ok || !Array.isArray(data.data)) {
    return { found: false, status: null, category: null, rejectedReason: null, id: null };
  }
  const match =
    data.data.find(
      (row) => String(row.name || '') === templateName && String(row.language || '') === language,
    ) || data.data.find((row) => String(row.name || '') === templateName);
  const value = !match
    ? { found: false, status: null, category: null, rejectedReason: null, id: null }
    : {
        found: true,
        status: match.status ? String(match.status).toUpperCase() : null,
        category: match.category ? String(match.category).toUpperCase() : null,
        rejectedReason: match.rejected_reason ? String(match.rejected_reason) : null,
        id: match.id ? String(match.id) : null,
      };
  if (fetchImpl === fetch) {
    templateStatusCache.set(cacheKey, { at: Date.now(), value });
  }
  return value;
}

function asId(id: string): ObjectId | string {
  return ObjectId.isValid(id) && String(new ObjectId(id)) === id
    ? new ObjectId(id)
    : id;
}

function extractMessageId(data: Record<string, unknown>): string | null {
  const messages = data.messages;
  if (!Array.isArray(messages) || !messages.length) return null;
  const first = messages[0] as Record<string, unknown>;
  return first?.id ? String(first.id) : null;
}

@Injectable()
export class ScheduleService {
  private readonly logger = new Logger(ScheduleService.name);
  private readonly writeLocks = new Map<string, Promise<unknown>>();

  constructor(private readonly db: DatabaseService) {}

  private async withWriteLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.writeLocks.get(key) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    this.writeLocks.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  private async ensureDb(): Promise<void> {
    const ok = await this.db.ensureConnected();
    if (!ok) {
      throw new ServiceUnavailableException(
        'Database is temporarily unavailable. Please try again shortly.',
      );
    }
  }

  private async loadRawScheduleDocs(
    workspaceId = 'default',
  ): Promise<Array<Record<string, unknown>>> {
    await this.ensureDb();
    const coll = this.db.collection(RECORDS);
    const rows = await coll
      .find({ section: { $in: [...SCHEDULE_SECTIONS] } })
      .toArray();
    const visible = isDemoDataEnabled()
      ? rows
      : rows.filter((row) => !isDemoDoc(row));
    return visible.filter((row) => {
      const rowWs = typeof row.workspaceId === 'string' && row.workspaceId.trim()
        ? row.workspaceId.trim()
        : 'default';
      return rowWs === workspaceId;
    });
  }

  async listSchedules(params: {
    view?: string;
    date?: string;
    page?: number;
    limit?: number;
    user?: ScheduleUserContext;
    workspaceId?: string;
    now?: Date;
  }): Promise<ListSchedulesResult> {
    const workspaceId = params.user
      ? assertCanView(params.user)
      : (params.workspaceId || '').trim();
    if (!workspaceId) {
      throw new ForbiddenException('Workspace assignment is required.');
    }
    const today = dateInIndia(params.now || new Date());
    const explicitDate =
      params.date && isValidIsoDate(params.date.trim())
        ? params.date.trim()
        : null;
    const rawView = (params.view || 'today').trim().toLowerCase();
    const view: ScheduleViewFilter =
      rawView === 'upcoming' || rawView === 'past' || rawView === 'all'
        ? rawView
        : 'today';

    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(params.limit) || 50)));

    const docs = await this.loadRawScheduleDocs(workspaceId);
    const all = docs.map(toScheduleItem);

    let filtered: ScheduleItem[];
    if (explicitDate) {
      filtered = all.filter((item) => item.scheduleDate === explicitDate);
    } else if (view === 'today') {
      filtered = all.filter((item) => item.scheduleDate === today);
    } else if (view === 'upcoming') {
      filtered = all.filter((item) => item.scheduleDate && item.scheduleDate > today);
    } else if (view === 'past') {
      filtered = all.filter((item) => item.scheduleDate && item.scheduleDate < today);
    } else {
      filtered = all;
    }

    const sorted = sortSchedules(filtered);
    // For Past view, show most recent past dates first while keeping chronological order within a day
    if (view === 'past' && !explicitDate) {
      sorted.sort((a, b) => {
        if (a.scheduleDate !== b.scheduleDate) {
          return (b.scheduleDate || '').localeCompare(a.scheduleDate || '');
        }
        return 0;
      });
    }

    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const start = (page - 1) * limit;
    const items = sorted.slice(start, start + limit);

    return {
      items,
      total,
      page,
      limit,
      totalPages,
      view,
      date: explicitDate,
      today,
    };
  }

  /**
   * Always fetches fresh schedule records from Neon PostgreSQL for a specific date.
   * Used by Share previews, PNG download, Send to MP, and WhatsApp chatbot requests.
   */
  async getSchedulesForDate(
    date: string,
    workspaceId: string,
  ): Promise<ScheduleItem[]> {
    if (!workspaceId.trim()) {
      throw new ForbiddenException('Workspace assignment is required.');
    }
    if (!isValidIsoDate(date)) {
      throw new BadRequestException('Date must be in YYYY-MM-DD format.');
    }
    const docs = await this.loadRawScheduleDocs(workspaceId.trim());
    const items = docs
      .map(toScheduleItem)
      .filter((item) => item.scheduleDate === date);
    return sortSchedules(items);
  }

  async getSchedulesForDateAuthorized(
    date: string,
    user: ScheduleUserContext,
  ): Promise<ScheduleItem[]> {
    const workspaceId = assertCanView(user);
    return this.getSchedulesForDate(date, workspaceId);
  }

  async getScheduleById(
    id: string,
    workspaceId: string,
  ): Promise<ScheduleItem> {
    if (!workspaceId.trim()) {
      throw new ForbiddenException('Workspace assignment is required.');
    }
    await this.ensureDb();
    const doc = await this.db.collection(RECORDS).findOne({ _id: asId(id) });
    if (!doc) throw new NotFoundException('Schedule record not found.');
    if (doc.section !== 'schedules' && doc.section !== 'visits') {
      throw new NotFoundException('Schedule record not found.');
    }
    const item = toScheduleItem(doc);
    if (item.workspaceId !== workspaceId.trim()) {
      throw new ForbiddenException('You do not have access to this schedule.');
    }
    return item;
  }

  async getScheduleByIdAuthorized(
    id: string,
    user: ScheduleUserContext,
  ): Promise<ScheduleItem> {
    const workspaceId = assertCanView(user);
    return this.getScheduleById(id, workspaceId);
  }

  async createSchedule(
    input: ScheduleInput,
    user: ScheduleUserContext,
  ): Promise<ScheduleSaveResult> {
    const workspaceId = assertCanEdit(user);
    const { errors, normalized } = validateScheduleInput(input);
    if (Object.keys(errors).length) {
      throw new BadRequestException({
        message: Object.values(errors)[0],
        fieldErrors: errors,
      });
    }

    await this.ensureDb();
    const idempotencyKey = (input.idempotencyKey || '').trim().slice(0, 120);

    return this.withWriteLock(`create:${workspaceId}`, async () => {
      const coll = this.db.collection(RECORDS);

      // Prevent duplicate submission via idempotencyKey (also enforced via deterministic _id below)
      if (idempotencyKey) {
        const existingByKey = await coll.findOne({
          section: 'schedules',
          workspaceId,
          idempotencyKey,
        });
        if (existingByKey) {
          return {
            saved: true,
            message: 'Schedule saved successfully.',
            schedule: toScheduleItem(existingByKey),
          };
        }
      }

      const sameDayItems = await this.getSchedulesForDate(
        normalized.scheduleDate,
        workspaceId,
      );

      // Prevent accidental rapid double-click duplicate (same title, date, startTime, venue in last 60s)
      const recentThreshold = Date.now() - 60_000;
      const rapidDuplicate = sameDayItems.find((item) => {
        if (
          item.title.toLowerCase() !== normalized.title.toLowerCase() ||
          item.startTime !== normalized.startTime ||
          item.venue.toLowerCase() !== normalized.venue.toLowerCase()
        ) {
          return false;
        }
        const createdMs = Date.parse(item.createdAt);
        return Number.isFinite(createdMs) && createdMs >= recentThreshold;
      });
      if (rapidDuplicate && !idempotencyKey) {
        throw new ConflictException(
          'An identical schedule was just saved. Refresh to see it.',
        );
      }

      // Check overlapping active schedules
      const conflicts = findOverlappingSchedules(
        {
          scheduleDate: normalized.scheduleDate,
          startTime: normalized.startTime,
          endTime: normalized.endTime,
          status: normalized.status,
        },
        sameDayItems,
      );
      if (conflicts.length && !input.confirmOverlap) {
        return {
          saved: false,
          requiresOverlapConfirmation: true,
          conflicts: conflicts.map((c) => ({
            id: c.id,
            title: c.title,
            scheduleDate: c.scheduleDate,
            startTime: c.startTime,
            endTime: c.endTime,
            venue: c.venue,
            status: c.status,
          })),
          message: `This schedule overlaps with ${conflicts.length} active schedule${conflicts.length > 1 ? 's' : ''}. Please confirm to proceed.`,
        };
      }

      const nowIso = new Date().toISOString();
      const visitTime = normalized.endTime
        ? `${normalized.startTime}-${normalized.endTime}`
        : normalized.startTime;

      const doc: Record<string, unknown> = {
        ...(idempotencyKey
          ? { _id: deterministicId('sched', `${workspaceId}:${idempotencyKey}`) }
          : {}),
        section: 'schedules',
        workspaceId,
        title: normalized.title,
        scheduleDate: normalized.scheduleDate,
        visitDate: normalized.scheduleDate,
        dateOfVisit: normalized.scheduleDate,
        startTime: normalized.startTime,
        endTime: normalized.endTime,
        visitTime,
        eventType: normalized.eventType,
        venue: normalized.venue,
        place: normalized.venue,
        assemblyConstituency: normalized.constituency,
        constituency: normalized.constituency,
        division: normalized.division,
        mandal: normalized.mandal,
        village: normalized.village,
        meetingWith: normalized.meetingWith,
        assignedOfficer: normalized.meetingWith,
        fullName: normalized.meetingWith || normalized.title,
        contactNumber: normalized.contactNumber,
        leadPhone: normalized.contactNumber,
        purpose: normalized.purpose,
        detail: normalized.purpose,
        remarks: normalized.remarks,
        status: normalized.status,
        source: 'schedule',
        createdAt: nowIso,
        createdBy: user.email,
        updatedAt: nowIso,
        updatedBy: user.email,
        revision: 1,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      };

      try {
        const inserted = await coll.insertOne(doc);
        return {
          saved: true,
          message: 'Schedule saved successfully.',
          schedule: toScheduleItem({ ...doc, _id: inserted.insertedId }),
        };
      } catch (err) {
        if (idempotencyKey && isDuplicateKeyError(err)) {
          const existing = await coll.findOne({
            _id: deterministicId('sched', `${workspaceId}:${idempotencyKey}`),
          });
          if (existing) {
            return {
              saved: true,
              message: 'Schedule saved successfully.',
              schedule: toScheduleItem(existing),
            };
          }
        }
        throw err;
      }
    });
  }

  async updateSchedule(
    id: string,
    input: ScheduleInput,
    user: ScheduleUserContext,
  ): Promise<ScheduleSaveResult> {
    const workspaceId = assertCanEdit(user);
    await this.ensureDb();
    return this.withWriteLock(`update:${workspaceId}:${id}`, async () => {
    const coll = this.db.collection(RECORDS);
    const existingDoc = await coll.findOne({ _id: asId(id) });
    if (!existingDoc) throw new NotFoundException('Schedule record not found.');
    if (existingDoc.section !== 'schedules' && existingDoc.section !== 'visits') {
      throw new NotFoundException('Schedule record not found.');
    }
    if (id.startsWith('demo-') || isDemoDoc(existingDoc)) {
      throw new BadRequestException('Sample records cannot be modified.');
    }
    const existingItem = toScheduleItem(existingDoc);
    if (existingItem.workspaceId !== workspaceId) {
      throw new ForbiddenException('You do not have access to this schedule.');
    }

    // Legacy records may not have a start time initially; allow empty only if preserving untimed legacy record
    const allowEmptyTime = !existingItem.startTime && !input.startTime;
    const { errors, normalized } = validateScheduleInput(input, {
      allowEmptyTimeForLegacyEdit: allowEmptyTime,
    });
    if (Object.keys(errors).length) {
      throw new BadRequestException({
        message: Object.values(errors)[0],
        fieldErrors: errors,
      });
    }

    const sameDayItems = await this.getSchedulesForDate(
      normalized.scheduleDate,
      workspaceId,
    );
    const conflicts = findOverlappingSchedules(
      {
        id: existingItem.id,
        scheduleDate: normalized.scheduleDate,
        startTime: normalized.startTime,
        endTime: normalized.endTime,
        status: normalized.status,
      },
      sameDayItems,
    );
    if (conflicts.length && !input.confirmOverlap) {
      return {
        saved: false,
        requiresOverlapConfirmation: true,
        conflicts: conflicts.map((c) => ({
          id: c.id,
          title: c.title,
          scheduleDate: c.scheduleDate,
          startTime: c.startTime,
          endTime: c.endTime,
          venue: c.venue,
          status: c.status,
        })),
        message: `This schedule overlaps with ${conflicts.length} active schedule${conflicts.length > 1 ? 's' : ''}. Please confirm to proceed.`,
      };
    }

    const nowIso = new Date().toISOString();
    const visitTime = normalized.startTime
      ? normalized.endTime
        ? `${normalized.startTime}-${normalized.endTime}`
        : normalized.startTime
      : String(existingDoc.visitTime || '');

    // Preserve _id, section, createdAt, createdBy, file, source, importFile, designation, actionToBeTaken
    const patch: Record<string, unknown> = {
      title: normalized.title,
      scheduleDate: normalized.scheduleDate,
      visitDate: normalized.scheduleDate,
      dateOfVisit: normalized.scheduleDate,
      startTime: normalized.startTime,
      endTime: normalized.endTime,
      visitTime,
      eventType: normalized.eventType,
      venue: normalized.venue,
      place: normalized.venue,
      assemblyConstituency: normalized.constituency,
      constituency: normalized.constituency,
      division: normalized.division,
      mandal: normalized.mandal,
      village: normalized.village,
      meetingWith: normalized.meetingWith,
      assignedOfficer: normalized.meetingWith,
      fullName: normalized.meetingWith || normalized.title,
      contactNumber: normalized.contactNumber,
      leadPhone: normalized.contactNumber,
      purpose: normalized.purpose,
      detail: normalized.purpose,
      remarks: normalized.remarks,
      status: normalized.status,
      updatedAt: nowIso,
      updatedBy: user.email,
      revision: existingItem.revision + 1,
    };

    const updatedDoc = await coll.findOneAndUpdate(
      { _id: asId(id) },
      { $set: patch },
    );
    if (!updatedDoc) throw new NotFoundException('Schedule record not found.');

    return {
      saved: true,
      message: 'Schedule saved successfully.',
      schedule: toScheduleItem({ ...existingDoc, ...updatedDoc, ...patch }),
    };
    });
  }

  private async resolveEventsForShare(params: {
    mode: 'daily' | 'single';
    date?: string;
    scheduleId?: string;
    workspaceId: string;
  }): Promise<{
    date: string;
    events: PublicScheduleEvent[];
    revisions: Array<{ id: string; revision: number; updatedAt: string }>;
  }> {
    const workspaceId = params.workspaceId.trim();
    if (!workspaceId) {
      throw new ForbiddenException('Workspace assignment is required.');
    }
    if (params.mode === 'single') {
      if (!params.scheduleId) {
        throw new BadRequestException('scheduleId is required when sharing an individual schedule.');
      }
      const item = await this.getScheduleById(params.scheduleId, workspaceId);
      const date = item.scheduleDate || dateInIndia();
      return {
        date,
        events: [toPublicScheduleEvent(item)],
        revisions: [
          { id: item.id, revision: item.revision, updatedAt: item.updatedAt },
        ],
      };
    }

    const date = params.date && isValidIsoDate(params.date) ? params.date : dateInIndia();
    const items = await this.getSchedulesForDate(date, workspaceId);
    return {
      date,
      events: items.map(toPublicScheduleEvent),
      revisions: items.map((item) => ({
        id: item.id,
        revision: item.revision,
        updatedAt: item.updatedAt,
      })),
    };
  }

  async getSharePreviews(params: {
    mode: 'daily' | 'single';
    date?: string;
    scheduleId?: string;
    templateId?: number;
    user?: ScheduleUserContext;
    workspaceId?: string;
  }): Promise<{
    mode: 'daily' | 'single';
    date: string;
    displayDate: string;
    eventCount: number;
    templates: RenderedScheduleImageSet[];
  }> {
    const workspaceId = params.user
      ? assertCanView(params.user)
      : (params.workspaceId || '').trim();
    if (!workspaceId) throw new ForbiddenException('Workspace assignment is required.');
    const resolved = await this.resolveEventsForShare({
      ...params,
      workspaceId,
    });
    const ids = params.templateId
      ? [params.templateId]
      : SCHEDULE_TEMPLATES.map((t) => t.id);
    const templates = ids.map((id) =>
      buildScheduleSvgs({
        templateId: id,
        date: resolved.date,
        events: resolved.events,
        revisions: resolved.revisions,
      }),
    );
    return {
      mode: params.mode,
      date: resolved.date,
      displayDate: formatDisplayDate(resolved.date),
      eventCount: resolved.events.length,
      templates,
    };
  }

  async renderScheduleImages(params: {
    mode: 'daily' | 'single';
    date?: string;
    scheduleId?: string;
    templateId?: number;
    page?: number;
    user?: ScheduleUserContext;
    workspaceId?: string;
  }): Promise<RenderedScheduleImageSet> {
    const workspaceId = params.user
      ? assertCanView(params.user)
      : (params.workspaceId || '').trim();
    if (!workspaceId) throw new ForbiddenException('Workspace assignment is required.');
    const resolved = await this.resolveEventsForShare({
      ...params,
      workspaceId,
    });
    return renderSchedulePngSet({
      templateId: params.templateId || DEFAULT_WHATSAPP_TEMPLATE_ID,
      date: resolved.date,
      events: resolved.events,
      revisions: resolved.revisions,
      page: params.page,
    });
  }

  /**
   * Resolves the authorized MP WhatsApp number strictly for the given workspace
   * from secure server configuration or birthday_contacts (role: 'mp').
   * Never hardcoded in frontend or source code.
   */
  async resolveAuthorizedMpPhone(
    workspaceId: string,
  ): Promise<{
    phone: string;
    lastInboundAt: string | null;
    source: 'env' | 'directory';
  } | null> {
    const envWorkspace = (process.env.MP_WHATSAPP_WORKSPACE_ID || 'default').trim() || 'default';
    const envPhone = (process.env.MP_WHATSAPP_NUMBER || '').trim();
    if (envPhone && workspaceId === envWorkspace) {
      try {
        const normalized = normalizeContactPhone(envPhone);
        const contact = await this.db
          .collection(BIRTHDAYS)
          .findOne({ phone: normalized })
          .catch(() => null);
        return {
          phone: normalized,
          lastInboundAt:
            contact && typeof contact.lastInboundAt === 'string'
              ? contact.lastInboundAt
              : null,
          source: 'env',
        };
      } catch {
        this.logger.warn('MP_WHATSAPP_NUMBER is configured but invalid.');
      }
    }

    try {
      await this.ensureDb();
      const rows = await this.db.collection(BIRTHDAYS).find({ role: 'mp' }).toArray();
      const matchedRows = rows.filter((row) => {
        const rowWs =
          typeof row.workspaceId === 'string' && row.workspaceId.trim()
            ? row.workspaceId.trim()
            : 'default';
        return rowWs === workspaceId && typeof row.phone === 'string' && row.phone.trim();
      });
      // Fail safely when MP recipient is ambiguous (>1 contacts with role 'mp' in the same workspace)
      if (matchedRows.length > 1) {
        this.logger.warn(
          `Ambiguous MP recipient configuration for workspace "${workspaceId}": ${matchedRows.length} contacts have role "mp". Set MP_WHATSAPP_NUMBER or assign workspaceId to only the intended MP contact.`,
        );
        return null;
      }
      if (matchedRows.length === 1) {
        const matched = matchedRows[0];
        return {
          phone: normalizeContactPhone(String(matched.phone)),
          lastInboundAt:
            typeof matched.lastInboundAt === 'string' ? matched.lastInboundAt : null,
          source: 'directory',
        };
      }
    } catch {
      // ignore fallback lookup errors
    }

    if (workspaceId === 'default') {
      const fromDirectory = mpPhones();
      if (fromDirectory.length === 1) {
        const normalized = fromDirectory[0];
        const contact = await this.db
          .collection(BIRTHDAYS)
          .findOne({ phone: normalized })
          .catch(() => null);
        return {
          phone: normalized,
          lastInboundAt:
            contact && typeof contact.lastInboundAt === 'string'
              ? contact.lastInboundAt
              : null,
          source: 'directory',
        };
      }
      if (fromDirectory.length > 1) {
        this.logger.warn(
          `Ambiguous MP recipient configuration in staff directory: ${fromDirectory.length} contacts have role "mp".`,
        );
      }
    }

    return null;
  }

  async getShareMeta(params: {
    mode: 'daily' | 'single';
    date?: string;
    scheduleId?: string;
    templateId?: number;
    user?: ScheduleUserContext;
    workspaceId?: string;
  }): Promise<{
    mode: 'daily' | 'single';
    date: string;
    displayDate: string;
    eventCount: number;
    mpConfigured: boolean;
    whatsappReady: boolean;
    freeTextWindowOpen: boolean;
    approvedMediaTemplate: string | null;
    templates: readonly typeof SCHEDULE_TEMPLATES[number][];
  }> {
    const workspaceId = params.user
      ? assertCanView(params.user)
      : (params.workspaceId || '').trim();
    if (!workspaceId) throw new ForbiddenException('Workspace assignment is required.');
    const resolved = await this.resolveEventsForShare({
      ...params,
      workspaceId,
    });
    const mp = await this.resolveAuthorizedMpPhone(workspaceId);
    const mediaTemplate = (process.env.WHATSAPP_SCHEDULE_TEMPLATE_NAME || '').trim() || null;
    return {
      mode: params.mode,
      date: resolved.date,
      displayDate: formatDisplayDate(resolved.date),
      eventCount: resolved.events.length,
      mpConfigured: Boolean(mp),
      whatsappReady: whatsappSenderReady(),
      freeTextWindowOpen: Boolean(mp && freeTextOpen(mp.lastInboundAt)),
      approvedMediaTemplate: mediaTemplate,
      templates: SCHEDULE_TEMPLATES,
    };
  }

  async sendScheduleToMp(
    req: SendToMpRequest,
    user: ScheduleUserContext,
    fetchImpl: typeof fetch = fetch,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<ScheduleSendLog> {
    const workspaceId = assertCanSend(user);
    if (!req.confirmed) {
      throw new BadRequestException('Explicit confirmation is required before sending to the MP.');
    }
    if (!whatsappSenderReady(env)) {
      throw new ServiceUnavailableException(
        'WhatsApp Cloud API is not configured (WHATSAPP_ENABLED, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID).',
      );
    }

    await this.ensureDb();
    const idempotencyKey = (req.idempotencyKey || '').trim().slice(0, 120) || null;
    return this.withWriteLock(`send:${workspaceId}`, async () => {
    if (idempotencyKey) {
      const prior = await this.db
        .collection(SEND_LOGS)
        .findOne({ workspaceId, idempotencyKey });
      if (prior) {
        return this.toSendLog(prior);
      }
    }

    const mp = await this.resolveAuthorizedMpPhone(workspaceId);
    if (!mp) {
      throw new ServiceUnavailableException(
        'No authorized MP WhatsApp number is configured. Set MP_WHATSAPP_NUMBER or assign role "mp" to the MP contact.',
      );
    }

    const rendered = await this.renderScheduleImages({
      mode: req.mode,
      date: req.date,
      scheduleId: req.scheduleId,
      templateId: req.templateId,
      workspaceId,
    });

    const windowOpen = freeTextOpen(mp.lastInboundAt);
    const mediaTemplate = (env.WHATSAPP_SCHEDULE_TEMPLATE_NAME || '').trim();
    const mediaTemplateLang = (env.WHATSAPP_SCHEDULE_TEMPLATE_LANGUAGE || 'en').trim() || 'en';
    const displayDate = formatDisplayDate(rendered.date);
    const templateDateParam = formatDateParam(rendered.date);

    // Respect Meta's 24-hour customer-care window and template approval status strictly
    let metaTemplateStatus: string | null = null;
    if (!windowOpen) {
      let configError: string | null = null;
      if (!mediaTemplate) {
        configError =
          'WhatsApp schedule template configuration is missing. Please contact the administrator.';
      } else {
        const tplInfo = await fetchScheduleTemplateStatus(
          mediaTemplate,
          mediaTemplateLang,
          fetchImpl,
          env,
        ).catch(() => ({
          found: false,
          status: null,
          category: null,
          rejectedReason: null,
          id: null,
        }));
        metaTemplateStatus = tplInfo.status;
        if (tplInfo.status === 'PENDING') {
          configError =
            'Schedule sharing is temporarily unavailable because the WhatsApp message template is awaiting Meta approval.';
        } else if (
          tplInfo.status === 'REJECTED' ||
          tplInfo.status === 'PAUSED' ||
          tplInfo.status === 'DISABLED'
        ) {
          configError =
            'Schedule sharing is unavailable because the WhatsApp message template requires correction and approval.';
        } else if (!tplInfo.found || tplInfo.status !== 'APPROVED') {
          configError =
            'WhatsApp schedule template configuration is missing. Please contact the administrator.';
        }
      }

      if (configError) {
        const entry = {
          ...(idempotencyKey
            ? { _id: deterministicId('ssend', `${workspaceId}:${idempotencyKey}`) }
            : {}),
          workspaceId,
          mode: req.mode,
          date: rendered.date,
          scheduleId: req.mode === 'single' ? req.scheduleId || null : null,
          templateId: rendered.templateId,
          templateLabel: rendered.templateLabel,
          pages: rendered.totalPages,
          revisionHash: rendered.revisionHash,
          recipientMasked: maskPhone(mp.phone),
          status: 'configuration_required',
          messageIds: [],
          error: configError,
          userMessage: configError,
          metaTemplateStatus,
          sentBy: user.email,
          at: new Date().toISOString(),
          idempotencyKey,
          usedTemplate: false,
        };
        const inserted = await this.db.collection(SEND_LOGS).insertOne(entry);
        return this.toSendLog({ ...entry, _id: inserted.insertedId });
      }
    }

    const messageIds: string[] = [];
    let sendError: string | null = null;
    let usedTemplate = false;

    for (const page of rendered.pages) {
      if (!page.png) continue;
      const caption =
        rendered.totalPages > 1
          ? `Please find your schedule for ${displayDate}. (Page ${page.page} of ${rendered.totalPages})`
          : `Please find your schedule for ${displayDate}.`;
      try {
        let mediaId: string;
        try {
          mediaId = await uploadWhatsAppMedia(
            page.png,
            'image/png',
            page.filename,
            fetchImpl,
            env,
          );
        } catch (uploadErr) {
          this.logger.warn(
            `Schedule media upload failed: ${uploadErr instanceof Error ? uploadErr.message : 'upload error'}`,
          );
          throw new Error('Unable to upload the schedule image. Please try again.');
        }

        let data: Record<string, unknown>;
        if (windowOpen) {
          try {
            data = await sendImageMessage(
              mp.phone,
              mediaId,
              caption,
              fetchImpl,
              env,
            );
          } catch (err) {
            // Handle Meta 131047 if window closed since last check (only when template is approved)
            if (
              err instanceof WhatsAppSendError &&
              err.metaErrorCode === 131047 &&
              mediaTemplate
            ) {
              const tplInfo = await fetchScheduleTemplateStatus(
                mediaTemplate,
                mediaTemplateLang,
                fetchImpl,
                env,
              ).catch(() => ({
                found: false,
                status: null,
                category: null,
                rejectedReason: null,
                id: null,
              }));
              metaTemplateStatus = tplInfo.status;
              if (tplInfo.status === 'PENDING') {
                throw new Error(
                  'Schedule sharing is temporarily unavailable because the WhatsApp message template is awaiting Meta approval.',
                );
              }
              if (tplInfo.status !== 'APPROVED') {
                throw new Error(
                  'Schedule sharing is unavailable because the WhatsApp message template requires correction and approval.',
                );
              }
              usedTemplate = true;
              data = await sendImageTemplateMessage(
                mp.phone,
                mediaTemplate,
                mediaId,
                {
                  language: mediaTemplateLang,
                  bodyParameters: [templateDateParam],
                  fetchImpl,
                  env,
                },
              );
            } else {
              throw err;
            }
          }
        } else {
          usedTemplate = true;
          data = await sendImageTemplateMessage(
            mp.phone,
            mediaTemplate,
            mediaId,
            {
              language: mediaTemplateLang,
              bodyParameters: [templateDateParam],
              fetchImpl,
              env,
            },
          );
        }
        const msgId = extractMessageId(data);
        if (msgId) messageIds.push(msgId);
        await recordOutboundAttempt({
          accepted: true,
          messageId: msgId,
          httpCode: 200,
          notificationType: 'mp_schedule_image',
        });
      } catch (err) {
        sendError = (err instanceof Error ? err.message : String(err)).slice(0, 400);
        await recordOutboundAttempt({
          accepted: false,
          error: sendError,
          notificationType: 'mp_schedule_image',
        });
        break;
      }
    }

    const status = sendError ? 'failed' : 'accepted';
    const userMessage = sendError
      ? sendError
      : 'Schedule submitted to WhatsApp successfully.';
    const entry = {
      ...(idempotencyKey
        ? { _id: deterministicId('ssend', `${workspaceId}:${idempotencyKey}`) }
        : {}),
      workspaceId,
      mode: req.mode,
      date: rendered.date,
      scheduleId: req.mode === 'single' ? req.scheduleId || null : null,
      templateId: rendered.templateId,
      templateLabel: rendered.templateLabel,
      pages: rendered.totalPages,
      revisionHash: rendered.revisionHash,
      recipientMasked: maskPhone(mp.phone),
      status,
      messageIds,
      error: sendError,
      userMessage,
      metaTemplateStatus,
      sentBy: user.email,
      at: new Date().toISOString(),
      idempotencyKey,
      usedTemplate,
    };
    const inserted = await this.db.collection(SEND_LOGS).insertOne(entry);
    return this.toSendLog({ ...entry, _id: inserted.insertedId });
    });
  }

  /** Lists recent send attempts for the authorized workspace with live Meta delivery receipt states. */
  async listSendLogs(user?: ScheduleUserContext): Promise<ScheduleSendLog[]> {
    const workspaceId = user ? assertCanSend(user) : 'default';
    await this.ensureDb();
    const rows = (await this.db.collection(SEND_LOGS).find({}).toArray())
      .filter((row) => {
        const rowWs =
          typeof row.workspaceId === 'string' && row.workspaceId.trim()
            ? row.workspaceId.trim()
            : 'default';
        return rowWs === workspaceId;
      })
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
      .slice(0, 30);

    const allMsgIds = rows.flatMap((r) =>
      Array.isArray(r.messageIds) ? r.messageIds.map(String) : [],
    );
    const receipts = allMsgIds.length
      ? await this.db
          .query<{ id: string; status: string; errors: unknown }>(
            `SELECT doc->>'message_id' AS id, doc->>'status' AS status, doc->'error_codes' AS errors
               FROM mediasphere.documents
              WHERE collection = 'whatsapp_webhook_events'
                AND doc->>'event_category' = 'status'
                AND doc->>'message_id' = ANY($1::text[])`,
            [allMsgIds],
          )
          .catch(() => [])
      : [];

    return rows.map((row) => {
      const log = this.toSendLog(row);
      if (log.status === 'failed' || log.status === 'configuration_required') {
        return log;
      }
      const mine = receipts.filter((rc) => log.messageIds.includes(rc.id));
      if (!mine.length) return log;
      const failedReceipt = mine.find((rc) => rc.status === 'failed');
      const state = bestState(mine.map((rc) => rc.status));
      return {
        ...log,
        status: state,
        error: failedReceipt ? deliveryError(failedReceipt.errors) : log.error,
      };
    });
  }

  private toSendLog(row: Record<string, unknown>): ScheduleSendLog {
    return {
      id: String(row._id ?? ''),
      mode: row.mode === 'single' ? 'single' : 'daily',
      date: String(row.date || ''),
      scheduleId: row.scheduleId ? String(row.scheduleId) : null,
      templateId: Number(row.templateId) || 1,
      templateLabel: String(row.templateLabel || 'Executive Classic'),
      pages: Number(row.pages) || 1,
      revisionHash: String(row.revisionHash || ''),
      recipientMasked: String(row.recipientMasked || ''),
      status: String(row.status || 'accepted') as ScheduleSendLog['status'],
      messageIds: Array.isArray(row.messageIds)
        ? row.messageIds.map(String)
        : [],
      error: row.error ? String(row.error) : null,
      userMessage: row.userMessage ? String(row.userMessage) : undefined,
      metaTemplateStatus: row.metaTemplateStatus ? String(row.metaTemplateStatus) : null,
      sentBy: String(row.sentBy || ''),
      at: String(row.at || ''),
      idempotencyKey: row.idempotencyKey ? String(row.idempotencyKey) : null,
      usedTemplate: Boolean(row.usedTemplate),
    };
  }
}
