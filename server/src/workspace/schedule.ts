import { parseVisitDate, parseVisitTime } from '../visits/visits-import';

export const SCHEDULE_TIMEZONE = 'Asia/Kolkata';
export const MP_NAME = 'Sri Lavu Sri Krishna Devarayalu';
export const MP_SUBTITLE = 'Member of Parliament';
export const SCHEDULE_FOOTER = 'JanaVignanam';

export const SCHEDULE_EVENT_TYPES = [
  'Official Meeting',
  'Constituency Visit',
  'Public Meeting',
  'Review Meeting',
  'Department Meeting',
  'Parliament Session',
  'Government Programme',
  'Personal Appointment',
  'Travel',
  'Other',
] as const;
export type ScheduleEventType = (typeof SCHEDULE_EVENT_TYPES)[number];

export const SCHEDULE_STATUSES = [
  'Scheduled',
  'Confirmed',
  'Completed',
  'Postponed',
  'Cancelled',
] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

export const INACTIVE_STATUSES = new Set([
  'cancelled',
  'postponed',
  'completed',
]);

export interface ScheduleTemplateInfo {
  id: number;
  slug: string;
  label: string;
}

export const SCHEDULE_TEMPLATES: readonly ScheduleTemplateInfo[] = [
  { id: 1, slug: 'executive-classic', label: 'Executive Classic' },
  { id: 2, slug: 'vertical-timeline', label: 'Vertical Timeline' },
  { id: 3, slug: 'premium-schedule-cards', label: 'Premium Schedule Cards' },
  {
    id: 4,
    slug: 'official-yellow-bulletin',
    label: 'Official Yellow Bulletin',
  },
  { id: 5, slug: 'minimal-agenda', label: 'Minimal Agenda' },
] as const;

export const DEFAULT_WHATSAPP_TEMPLATE_ID = 1;

export type ScheduleViewFilter = 'today' | 'upcoming' | 'past' | 'all';

export interface ScheduleItem {
  id: string;
  section: 'schedules' | 'visits';
  workspaceId: string;
  title: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  legacyTimeLabel: string;
  eventType: string;
  venue: string;
  constituency: string;
  division: string;
  mandal: string;
  village: string;
  meetingWith: string;
  designation: string;
  contactNumber: string;
  purpose: string;
  remarks: string;
  status: string;
  isLegacyStatus: boolean;
  actionToBeTaken: string;
  source: string;
  hasFile: boolean;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  revision: number;
}

/**
 * Projection strictly safe for share images & WhatsApp captions.
 * Excludes contact numbers, internal remarks, tokens, and internal IDs.
 */
export interface PublicScheduleEvent {
  scheduleDate: string;
  startTime: string;
  endTime: string;
  legacyTimeLabel: string;
  title: string;
  eventType: string;
  venue: string;
  constituency: string;
  mandal: string;
  village: string;
  meetingWith: string;
  purpose: string;
  status: string;
}

export const SCHEDULE_VIEW_ROLES = new Set([
  'superadmin',
  'admin',
  'pa',
  'personal_assistant',
  'assistant',
  'mp',
]);

export const SCHEDULE_EDIT_ROLES = new Set([
  'superadmin',
  'admin',
  'pa',
  'personal_assistant',
  'assistant',
]);

export const SCHEDULE_SEND_ROLES = new Set([
  'superadmin',
  'admin',
  'pa',
  'personal_assistant',
  'assistant',
]);

export interface ScheduleAuthUser {
  id: string;
  email: string;
  name: string;
  role?: string;
  workspaceId?: string;
}

export function normalizeRole(role?: string): string {
  return (role || '').trim().toLowerCase();
}

export interface MpConfigInspection {
  numbers: string[];
  envVarPresent: boolean;
  sourceVars: string[];
  rawCount: number;
  validCount: number;
  invalidCount: number;
  workspaceId: string;
}

function stripOuterQuotes(value: string): string {
  let out = value.trim();
  while (
    out.length >= 2 &&
    ((out.startsWith('"') && out.endsWith('"')) ||
      (out.startsWith("'") && out.endsWith("'")))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

function splitMpEnvTokens(raw: string): string[] {
  let unwrapped = stripOuterQuotes(raw);
  if (!unwrapped) return [];
  if (unwrapped.includes('\\"')) {
    unwrapped = unwrapped.replace(/\\"/g, '"');
  }
  // Handle JSON array strings such as ["919000001111","919000002222"]
  if (unwrapped.startsWith('[') && unwrapped.endsWith(']')) {
    try {
      const parsed = JSON.parse(unwrapped) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .map((entry) => stripOuterQuotes(String(entry ?? '')))
          .filter(Boolean);
      }
    } catch {
      // Fall through to delimiter splitting below
    }
    const inner = unwrapped.slice(1, -1);
    return inner
      .split(/[,;|\r\n]+/)
      .map((part) => stripOuterQuotes(part))
      .filter(Boolean);
  }
  return unwrapped
    .split(/[,;|\r\n]+/)
    .flatMap((chunk) => {
      const trimmed = stripOuterQuotes(chunk);
      if (!trimmed) return [];
      // Support whitespace-separated complete phone numbers (without breaking "91 90000 01111")
      const spaceTokens = trimmed.split(/\s+/).filter(Boolean);
      if (
        spaceTokens.length > 1 &&
        spaceTokens.every((t) => /^\+?\d[\d()-]{9,15}$/.test(t))
      ) {
        return spaceTokens;
      }
      return [trimmed];
    })
    .filter(Boolean);
}

/**
 * Inspects MP_WHATSAPP_NUMBERS (plural) and backward-compatible MP_WHATSAPP_NUMBER
 * (singular) without exposing raw phone numbers. Supports commas, semicolons, newlines,
 * pipes, quotes, JSON arrays, +91, 0-prefixed, and spaced Indian mobile numbers.
 */
export function inspectConfiguredMpNumbers(
  env: NodeJS.ProcessEnv = process.env,
): MpConfigInspection {
  const pluralRaw =
    typeof env.MP_WHATSAPP_NUMBERS === 'string' ? env.MP_WHATSAPP_NUMBERS : '';
  const singularRaw =
    typeof env.MP_WHATSAPP_NUMBER === 'string' ? env.MP_WHATSAPP_NUMBER : '';
  const sourceVars: string[] = [];
  if (pluralRaw.trim()) sourceVars.push('MP_WHATSAPP_NUMBERS');
  if (singularRaw.trim()) sourceVars.push('MP_WHATSAPP_NUMBER');

  const rawParts = [
    ...splitMpEnvTokens(pluralRaw),
    ...splitMpEnvTokens(singularRaw),
  ];
  const seen = new Set<string>();
  const normalized: string[] = [];
  let invalidCount = 0;
  for (const part of rawParts) {
    const cleaned = stripOuterQuotes(part).replace(/[\s()+-]/g, '');
    if (!cleaned) continue;
    let digits = '';
    if (/^[6-9]\d{9}$/.test(cleaned)) digits = `91${cleaned}`;
    else if (/^0[6-9]\d{9}$/.test(cleaned)) digits = `91${cleaned.slice(1)}`;
    else if (/^00(\d{8,15})$/.test(cleaned)) digits = cleaned.slice(2);
    else if (/^\d{8,15}$/.test(cleaned) && !/^0+$/.test(cleaned))
      digits = cleaned;
    else {
      invalidCount += 1;
      continue;
    }
    if (!seen.has(digits)) {
      seen.add(digits);
      normalized.push(digits);
    }
  }
  const rawWs =
    typeof env.MP_WHATSAPP_WORKSPACE_ID === 'string'
      ? env.MP_WHATSAPP_WORKSPACE_ID
      : '';
  const workspaceId = stripOuterQuotes(rawWs) || 'default';
  return {
    numbers: normalized,
    envVarPresent: sourceVars.length > 0,
    sourceVars,
    rawCount: rawParts.length,
    validCount: normalized.length,
    invalidCount,
    workspaceId,
  };
}

/**
 * Parses authorized MP WhatsApp numbers from MP_WHATSAPP_NUMBERS (plural)
 * and backward-compatible singular MP_WHATSAPP_NUMBER. Normalizes Indian 10-digit
 * numbers to 91XXXXXXXXXX, deduplicates, and ignores invalid entries safely.
 */
export function parseConfiguredMpNumbers(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return inspectConfiguredMpNumbers(env).numbers;
}

/** Fail-closed: missing or unknown role never grants access. */
export function canViewSchedule(user?: ScheduleAuthUser | null): boolean {
  if (!user) return false;
  return SCHEDULE_VIEW_ROLES.has(normalizeRole(user.role));
}

/** Fail-closed: missing or unknown role never grants edit/create access. */
export function canEditSchedule(user?: ScheduleAuthUser | null): boolean {
  if (!user) return false;
  return SCHEDULE_EDIT_ROLES.has(normalizeRole(user.role));
}

/** Fail-closed: missing or unknown role never grants WhatsApp send access. */
export function canSendSchedule(user?: ScheduleAuthUser | null): boolean {
  if (!user) return false;
  return SCHEDULE_SEND_ROLES.has(normalizeRole(user.role));
}

/** Fail-closed: missing workspaceId is never defaulted implicitly. */
export function getAuthorizedWorkspaceId(
  user?: ScheduleAuthUser | null,
): string | null {
  const ws = (user?.workspaceId || '').trim();
  return ws || null;
}

export interface ScheduleInput {
  title?: string;
  scheduleDate?: string;
  startTime?: string;
  endTime?: string;
  eventType?: string;
  venue?: string;
  constituency?: string;
  division?: string;
  mandal?: string;
  village?: string;
  meetingWith?: string;
  contactNumber?: string;
  purpose?: string;
  remarks?: string;
  status?: string;
  confirmOverlap?: boolean;
  idempotencyKey?: string;
}

export interface ScheduleValidationErrors {
  [field: string]: string;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function dateInIndia(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: SCHEDULE_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days),
  );
  return dt.toISOString().slice(0, 10);
}

export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    year < 1990 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Formats YYYY-MM-DD as "Wednesday, 23 December 2026".
 */
export function formatDisplayDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate || 'Date not set';
  const dt = new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      12,
      0,
      0,
    ),
  );
  const weekday = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(dt);
  const day = Number(match[3]);
  const month = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  }).format(dt);
  return `${weekday}, ${day} ${month} ${match[1]}`;
}

export function isTodayInIndia(
  isoDate: string,
  now: Date = new Date(),
): boolean {
  return Boolean(isoDate) && isoDate === dateInIndia(now);
}

export function scheduleHeadingForDate(
  isoDate: string,
  now: Date = new Date(),
): "TODAY'S SCHEDULE" | 'DAILY SCHEDULE' {
  return isTodayInIndia(isoDate, now) ? "TODAY'S SCHEDULE" : 'DAILY SCHEDULE';
}

export function parseClock24(raw: string): string | null {
  const value = asText(raw);
  if (!value) return '';
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return value;
  const parsed = parseVisitTime(value);
  if (!parsed || parsed.includes('-')) return null;
  return parsed;
}

export function clockToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(asText(value));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatClock12(value: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(asText(value));
  if (!match) return '';
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${minute} ${period}`;
}

export function formatTimeRange(
  startTime: string,
  endTime = '',
  legacyTimeLabel = '',
): string {
  const start = formatClock12(startTime);
  const end = formatClock12(endTime);
  if (start && end) return `${start} – ${end}`;
  if (start) return start;
  if (legacyTimeLabel.trim()) return legacyTimeLabel.trim();
  return 'Time not set';
}

export function extractStartEndFromLegacy(visitTime: string): {
  startTime: string;
  endTime: string;
  legacyTimeLabel: string;
} {
  const raw = asText(visitTime);
  if (!raw) return { startTime: '', endTime: '', legacyTimeLabel: '' };
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
    return { startTime: raw, endTime: '', legacyTimeLabel: '' };
  }
  const range =
    /^([01]\d|2[0-3]):([0-5]\d)\s*[-–—]\s*([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (range) {
    return {
      startTime: `${range[1]}:${range[2]}`,
      endTime: `${range[3]}:${range[4]}`,
      legacyTimeLabel: '',
    };
  }
  const parsed = parseVisitTime(raw);
  if (parsed) {
    const [start, end = ''] = parsed.split('-');
    return { startTime: start || '', endTime: end || '', legacyTimeLabel: '' };
  }
  return { startTime: '', endTime: '', legacyTimeLabel: raw };
}

export function isValidOptionalPhone(value: string): boolean {
  const cleaned = asText(value);
  if (!cleaned) return true;
  const digits = cleaned.replace(/[\s()+-]/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return true;
  if (/^0[6-9]\d{9}$/.test(digits)) return true;
  return /^\d{8,15}$/.test(digits);
}

export function toScheduleItem(doc: Record<string, unknown>): ScheduleItem {
  const section = doc.section === 'visits' ? 'visits' : 'schedules';
  const rawDate =
    asText(doc.scheduleDate) ||
    asText(doc.visitDate) ||
    asText(doc.dateOfVisit);
  const scheduleDate = isValidIsoDate(rawDate)
    ? rawDate
    : parseVisitDate(rawDate) || '';

  const explicitStart = parseClock24(asText(doc.startTime));
  const explicitEnd = parseClock24(asText(doc.endTime));
  let startTime = explicitStart || '';
  let endTime = explicitEnd || '';
  let legacyTimeLabel = '';
  if (!startTime && !endTime) {
    const extracted = extractStartEndFromLegacy(asText(doc.visitTime));
    startTime = extracted.startTime;
    endTime = extracted.endTime;
    legacyTimeLabel = extracted.legacyTimeLabel;
  }

  const rawStatus = asText(doc.status);
  const isOfficialStatus = (SCHEDULE_STATUSES as readonly string[]).includes(
    rawStatus,
  );
  const eventType =
    asText(doc.eventType) ||
    (section === 'visits' || rawStatus === 'Visit'
      ? 'Constituency Visit'
      : rawStatus === 'To do'
        ? ''
        : '');

  const purpose = asText(doc.purpose) || asText(doc.detail);
  const venue = asText(doc.venue) || asText(doc.place);
  const meetingWith =
    asText(doc.meetingWith) ||
    asText(doc.assignedOfficer) ||
    asText(doc.fullName);
  const contactNumber = asText(doc.contactNumber) || asText(doc.leadPhone);
  const createdAt = asText(doc.createdAt);
  const updatedAt = asText(doc.updatedAt) || createdAt;
  const revisionNum = Number(doc.revision);

  return {
    id: String(doc._id ?? doc.id ?? ''),
    section,
    workspaceId: asText(doc.workspaceId) || 'default',
    title: asText(doc.title) || asText(doc.fullName) || '',
    scheduleDate,
    startTime,
    endTime,
    legacyTimeLabel,
    eventType,
    venue,
    constituency: asText(doc.assemblyConstituency) || asText(doc.constituency),
    division: asText(doc.division),
    mandal: asText(doc.mandal),
    village: asText(doc.village),
    meetingWith,
    designation: asText(doc.designation),
    contactNumber,
    purpose,
    remarks: asText(doc.remarks),
    status: rawStatus || (section === 'visits' ? 'Visit' : 'Scheduled'),
    isLegacyStatus: !isOfficialStatus && Boolean(rawStatus),
    actionToBeTaken: asText(doc.actionToBeTaken),
    source: asText(doc.source) || (section === 'visits' ? 'visit' : 'manual'),
    hasFile: Boolean(doc.file && typeof doc.file === 'object'),
    createdBy: asText(doc.createdBy),
    createdAt,
    updatedBy: asText(doc.updatedBy),
    updatedAt,
    revision:
      Number.isFinite(revisionNum) && revisionNum >= 1
        ? Math.floor(revisionNum)
        : 1,
  };
}

export function toPublicScheduleEvent(item: ScheduleItem): PublicScheduleEvent {
  return {
    scheduleDate: item.scheduleDate,
    startTime: item.startTime,
    endTime: item.endTime,
    legacyTimeLabel: item.legacyTimeLabel,
    title: item.title,
    eventType: item.eventType,
    venue: item.venue,
    constituency: item.constituency,
    mandal: item.mandal,
    village: item.village,
    meetingWith: item.meetingWith,
    purpose: item.purpose,
    status: item.status,
  };
}

/**
 * Chronological order: date asc, timed records before untimed records,
 * startTime asc, endTime asc, title asc.
 */
export function sortSchedules(items: ScheduleItem[]): ScheduleItem[] {
  return [...items].sort((a, b) => {
    const dateA = a.scheduleDate || '9999-99-99';
    const dateB = b.scheduleDate || '9999-99-99';
    if (dateA !== dateB) return dateA.localeCompare(dateB);

    const minA = clockToMinutes(a.startTime);
    const minB = clockToMinutes(b.startTime);
    if (minA !== null && minB === null) return -1;
    if (minA === null && minB !== null) return 1;
    if (minA !== null && minB !== null && minA !== minB) return minA - minB;

    const endA = clockToMinutes(a.endTime) ?? Number.MAX_SAFE_INTEGER;
    const endB = clockToMinutes(b.endTime) ?? Number.MAX_SAFE_INTEGER;
    if (endA !== endB) return endA - endB;

    return a.title.localeCompare(b.title);
  });
}

export function isActiveSchedule(item: Pick<ScheduleItem, 'status'>): boolean {
  return !INACTIVE_STATUSES.has(item.status.trim().toLowerCase());
}

/**
 * Detects overlapping active schedules on the same date.
 * Untimed records are ignored. When an event has no endTime, it is treated as a
 * 30-minute slot for overlap checking (while still checking exact start match).
 */
export function findOverlappingSchedules(
  candidate: {
    id?: string;
    scheduleDate: string;
    startTime: string;
    endTime?: string;
    status: string;
  },
  sameDayItems: ScheduleItem[],
): ScheduleItem[] {
  if (!isActiveSchedule(candidate)) return [];
  const startA = clockToMinutes(candidate.startTime);
  if (startA === null || !candidate.scheduleDate) return [];
  const rawEndA = clockToMinutes(candidate.endTime || '');
  const endA = rawEndA !== null && rawEndA > startA ? rawEndA : startA + 30;

  return sameDayItems.filter((item) => {
    if (candidate.id && item.id === candidate.id) return false;
    if (item.scheduleDate !== candidate.scheduleDate) return false;
    if (!isActiveSchedule(item)) return false;
    const startB = clockToMinutes(item.startTime);
    if (startB === null) return false;
    const rawEndB = clockToMinutes(item.endTime);
    const endB = rawEndB !== null && rawEndB > startB ? rawEndB : startB + 30;
    return startA < endB && startB < endA;
  });
}

export function validateScheduleInput(
  input: ScheduleInput,
  options: { allowEmptyTimeForLegacyEdit?: boolean } = {},
): {
  errors: ScheduleValidationErrors;
  normalized: {
    title: string;
    scheduleDate: string;
    startTime: string;
    endTime: string;
    eventType: string;
    venue: string;
    constituency: string;
    division: string;
    mandal: string;
    village: string;
    meetingWith: string;
    contactNumber: string;
    purpose: string;
    remarks: string;
    status: string;
  };
} {
  const errors: ScheduleValidationErrors = {};
  const title = asText(input.title).slice(0, 200);
  const scheduleDate = asText(input.scheduleDate);
  const startTimeRaw = asText(input.startTime);
  const endTimeRaw = asText(input.endTime);
  const eventType = asText(input.eventType);
  const venue = asText(input.venue).slice(0, 200);
  const constituency = asText(input.constituency).slice(0, 80);
  const division = asText(input.division).slice(0, 80);
  const mandal = asText(input.mandal).slice(0, 80);
  const village = asText(input.village).slice(0, 120);
  const meetingWith = asText(input.meetingWith).slice(0, 120);
  const contactNumber = asText(input.contactNumber).slice(0, 30);
  const purpose = asText(input.purpose).slice(0, 1500);
  const remarks = asText(input.remarks).slice(0, 1500);
  const status = asText(input.status);

  if (!title) errors.title = 'Schedule title is required.';
  if (!scheduleDate || !isValidIsoDate(scheduleDate)) {
    errors.scheduleDate = 'Please select a valid schedule date.';
  }

  let startTime = '';
  if (!startTimeRaw) {
    if (!options.allowEmptyTimeForLegacyEdit) {
      errors.startTime = 'Start time is required.';
    }
  } else {
    const parsed = parseClock24(startTimeRaw);
    if (!parsed) {
      errors.startTime =
        'Start time must be a valid time (e.g. 10:30 AM or 14:30).';
    } else {
      startTime = parsed;
    }
  }

  let endTime = '';
  if (endTimeRaw) {
    const parsed = parseClock24(endTimeRaw);
    if (!parsed) {
      errors.endTime =
        'End time must be a valid time (e.g. 11:30 AM or 15:30).';
    } else {
      endTime = parsed;
      const sMin = clockToMinutes(startTime);
      const eMin = clockToMinutes(endTime);
      if (sMin !== null && eMin !== null && eMin < sMin) {
        errors.endTime = 'End time cannot be earlier than start time.';
      }
    }
  }

  if (!venue) errors.venue = 'Venue / Place is required.';

  if (
    !eventType ||
    !(SCHEDULE_EVENT_TYPES as readonly string[]).includes(eventType)
  ) {
    errors.eventType = 'Please select a valid event type.';
  }

  if (!status || !(SCHEDULE_STATUSES as readonly string[]).includes(status)) {
    errors.status = 'Please select a valid status.';
  }

  if (contactNumber && !isValidOptionalPhone(contactNumber)) {
    errors.contactNumber =
      'Enter a valid 10-digit phone number or include country code.';
  }

  return {
    errors,
    normalized: {
      title,
      scheduleDate,
      startTime,
      endTime,
      eventType,
      venue,
      constituency,
      division,
      mandal,
      village,
      meetingWith,
      contactNumber,
      purpose,
      remarks,
      status,
    },
  };
}

export function locationLineOf(item: {
  constituency?: string;
  mandal?: string;
  village?: string;
}): string {
  return [item.village, item.mandal, item.constituency]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(', ');
}

export function revisionHashOf(
  date: string,
  templateId: number,
  events: PublicScheduleEvent[],
  revisions: Array<{ id: string; revision: number; updatedAt: string }>,
): string {
  const payload = JSON.stringify({ date, templateId, events, revisions });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface ParsedScheduleRequest {
  date: string;
  isToday: boolean;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  జనవరి: 1,
  ఫిబ్రవరి: 2,
  మార్చి: 3,
  ఏప్రిల్: 4,
  మే: 5,
  జూన్: 6,
  జులై: 7,
  జూలై: 7,
  ఆగస్టు: 8,
  సెప్టెంబర్: 9,
  అక్టోబర్: 10,
  నవంబర్: 11,
  డిసెంబర్: 12,
};

const EN_SCHEDULE_WORDS =
  /\b(schedule|schedules|meetings?|appointments?|agenda|itinerary|programmes?|programs?)\b/i;
const TE_SCHEDULE_WORDS =
  /(షెడ్యూల్|కార్యక్రమాలు|కార్యక్రమం|సమావేశాలు|సమావేశం|అపాయింట్‌మెంట్లు|అపాయింట్మెంట్లు|పర్యటనలు|పర్యటన)/;

function isoDateFromParts(
  year: number,
  month: number,
  day: number,
): string | null {
  const fullYear = year < 100 ? year + 2000 : year;
  const candidate = `${String(fullYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoDate(candidate) ? candidate : null;
}

function extractRequestedDate(text: string, today: string): string | null {
  const normalized = text.replace(/(\d)(st|nd|rd|th)\b/gi, '$1');

  // YYYY-MM-DD
  let m = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(normalized);
  if (m) return isoDateFromParts(Number(m[1]), Number(m[2]), Number(m[3]));

  // DD-MM-YYYY / DD/MM/YYYY
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(normalized);
  if (m) return isoDateFromParts(Number(m[3]), Number(m[2]), Number(m[1]));

  // 25 December 2026 / 25 Dec / 25 డిసెంబర్ 2026
  const monthNames = Object.keys(MONTH_MAP).join('|');
  const dayFirst = new RegExp(
    `\\b(\\d{1,2})\\s+(${monthNames})(?:\\s+(\\d{2,4}))?`,
    'i',
  ).exec(normalized);
  if (dayFirst) {
    const month = MONTH_MAP[dayFirst[2].toLowerCase()];
    const year = dayFirst[3] ? Number(dayFirst[3]) : Number(today.slice(0, 4));
    if (month) return isoDateFromParts(year, month, Number(dayFirst[1]));
  }

  // December 25, 2026
  const monthFirst = new RegExp(
    `(${monthNames})\\s+(\\d{1,2})(?:,?\\s+(\\d{2,4}))?`,
    'i',
  ).exec(normalized);
  if (monthFirst) {
    const month = MONTH_MAP[monthFirst[1].toLowerCase()];
    const year = monthFirst[3]
      ? Number(monthFirst[3])
      : Number(today.slice(0, 4));
    if (month) return isoDateFromParts(year, month, Number(monthFirst[2]));
  }

  return null;
}

/**
 * Recognizes English and Telugu schedule requests for the WhatsApp chatbot.
 * Returns null if the message is not a schedule query.
 */
export function parseScheduleRequest(
  rawText: string,
  now: Date = new Date(),
): ParsedScheduleRequest | null {
  const text = asText(rawText)
    .replace(/^[\s.,!?;:'"()[\]{}]+|[\s.,!?;:'"()[\]{}]+$/g, '')
    .trim();
  if (!text) return null;

  const hasScheduleIntent =
    EN_SCHEDULE_WORDS.test(text) || TE_SCHEDULE_WORDS.test(text);
  if (!hasScheduleIntent) return null;

  // Exclude unrelated grievance/news queries that merely mention "meeting" casually
  // e.g. "water problem meeting grievance status"
  if (
    /\b(grievance|complaint|problem|cmrf|news|article|sentiment)\b/i.test(text)
  ) {
    return null;
  }

  const today = dateInIndia(now);
  const explicit = extractRequestedDate(text, today);
  if (explicit) {
    return { date: explicit, isToday: explicit === today };
  }

  if (/\b(tomorrow|tmrw|tmr)\b/i.test(text) || /(రేపు|రేపటి)/.test(text)) {
    const tomorrow = addDaysToIsoDate(today, 1);
    return { date: tomorrow, isToday: false };
  }

  if (/\byesterday\b/i.test(text) || /(నిన్న|నిన్నటి)/.test(text)) {
    const yesterday = addDaysToIsoDate(today, -1);
    return { date: yesterday, isToday: false };
  }

  // Default: today's schedule in Asia/Kolkata
  return { date: today, isToday: true };
}
