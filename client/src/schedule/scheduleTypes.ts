import { ASSEMBLY_CONSTITUENCIES } from "@/constituency/constituency-data.ts";
import { PLACES, samePlace, withCurrent } from "@/places.ts";

export const SCHEDULE_TIMEZONE = "Asia/Kolkata";

export const SCHEDULE_EVENT_TYPES = [
  "Official Meeting",
  "Constituency Visit",
  "Public Meeting",
  "Review Meeting",
  "Department Meeting",
  "Parliament Session",
  "Government Programme",
  "Personal Appointment",
  "Travel",
  "Other",
] as const;

export const SCHEDULE_STATUSES = [
  "Scheduled",
  "Confirmed",
  "Completed",
  "Postponed",
  "Cancelled",
] as const;

export const SCHEDULE_TEMPLATES = [
  { id: 1, label: "Executive Classic" },
  { id: 2, label: "Vertical Timeline" },
  { id: 3, label: "Premium Schedule Cards" },
  { id: 4, label: "Official Yellow Bulletin" },
  { id: 5, label: "Minimal Agenda" },
] as const;

export type ScheduleViewFilter = "today" | "upcoming" | "past" | "all";

export interface ScheduleItem {
  id: string;
  section: "schedules" | "visits";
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

export interface ListSchedulesResponse {
  items: ScheduleItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  view: ScheduleViewFilter;
  date: string | null;
  today: string;
}

export interface OverlapConflict {
  id: string;
  title: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  status: string;
}

export interface ScheduleSaveResponse {
  saved: boolean;
  requiresOverlapConfirmation?: boolean;
  conflicts?: OverlapConflict[];
  message: string;
  schedule?: ScheduleItem;
}

export interface SchedulePreviewSet {
  templateId: number;
  templateLabel: string;
  date: string;
  displayDate: string;
  heading: "TODAY'S SCHEDULE" | "DAILY SCHEDULE";
  revisionHash: string;
  totalPages: number;
  pages: Array<{
    page: number;
    totalPages: number;
    svg: string;
    filename: string;
  }>;
}

export interface SharePreviewResponse {
  mode: "daily" | "single";
  date: string;
  displayDate: string;
  eventCount: number;
  templates: SchedulePreviewSet[];
}

export interface PublicMpRecipient {
  id: string;
  label: string;
  last4: string;
  freeTextWindowOpen: boolean;
}

export interface ShareMetaDiagnostics {
  configPresent: boolean;
  configuredCount: number;
  validCount: number;
  invalidCount: number;
  authorizedCount: number;
  workspaceMatched: boolean;
  recipientAmbiguity?: boolean;
  configSource: "env" | "directory" | "none";
  sourceVars: string[];
  resolutionStatus:
    | "resolved"
    | "unconfigured"
    | "invalid_format"
    | "workspace_mismatch"
    | "ambiguous_directory";
  resolutionReason: string;
  deployedCommit: string | null;
}

export interface ShareMetaResponse {
  mode: "daily" | "single";
  date: string;
  displayDate: string;
  eventCount: number;
  mpConfigured: boolean;
  recipients: PublicMpRecipient[];
  whatsappReady: boolean;
  freeTextWindowOpen: boolean;
  approvedMediaTemplate: string | null;
  templates: Array<{ id: number; slug: string; label: string }>;
  diagnostics?: ShareMetaDiagnostics;
}

export interface PerRecipientSendResult {
  recipientId: string;
  label: string;
  recipientMasked: string;
  status: "accepted" | "sent" | "delivered" | "read" | "failed" | "configuration_required";
  messageIds: string[];
  usedTemplate: boolean;
  error: string | null;
  userMessage: string;
}

export interface ScheduleSendLog {
  id: string;
  mode: "daily" | "single";
  date: string;
  scheduleId: string | null;
  templateId: number;
  templateLabel: string;
  pages: number;
  revisionHash: string;
  recipientMasked: string;
  status: "accepted" | "sent" | "delivered" | "read" | "failed" | "configuration_required" | "duplicate_skipped";
  messageIds: string[];
  error: string | null;
  userMessage?: string;
  metaTemplateStatus?: string | null;
  results?: PerRecipientSendResult[];
  sentBy: string;
  at: string;
  idempotencyKey: string | null;
  usedTemplate: boolean;
}

export interface ScheduleFormDraft {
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
}

export function todayInIndia(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SCHEDULE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")?.value || "1970";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

export function formatDisplayDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || "");
  if (!match) return isoDate || "—";
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0),
  );
  const weekday = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    timeZone: "UTC",
  }).format(dt);
  const month = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    timeZone: "UTC",
  }).format(dt);
  return `${weekday}, ${Number(match[3])} ${month} ${match[1]}`;
}

export function formatShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || "");
  if (!match) return isoDate || "—";
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0),
  );
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export function formatClock12(value: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((value || "").trim());
  if (!match) return "";
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${minute} ${period}`;
}

export function formatTimeRange(
  startTime: string,
  endTime = "",
  legacyTimeLabel = "",
): string {
  const start = formatClock12(startTime);
  const end = formatClock12(endTime);
  if (start && end) return `${start} – ${end}`;
  if (start) return start;
  if (legacyTimeLabel.trim()) return legacyTimeLabel.trim();
  return "Time not set";
}

/** Reuses the existing constituency-data.ts master list (no duplicate data). */
export function constituencyOptions(current = ""): string[] {
  const base = ASSEMBLY_CONSTITUENCIES.map((c) => c.name);
  return withCurrent(base, current);
}

/** Reuses existing constituency-data.ts + places.ts master lists. */
export function mandalsForConstituency(constituency: string, current = ""): string[] {
  if (!constituency.trim()) {
    const all = PLACES.flatMap((d) => d.mandals.map((m) => m.name));
    return withCurrent([...new Set(all)].sort((a, b) => a.localeCompare(b)), current);
  }
  const match = ASSEMBLY_CONSTITUENCIES.find((c) => samePlace(c.name, constituency));
  const list = match ? match.mandals : [];
  return withCurrent(list, current);
}

/** Reuses existing places.ts master list for villages under a mandal. */
export function villagesForMandal(mandal: string, current = ""): string[] {
  if (!mandal.trim()) return withCurrent([], current);
  for (const division of PLACES) {
    const found = division.mandals.find((m) => samePlace(m.name, mandal));
    if (found) return withCurrent(found.villages, current);
  }
  return withCurrent([], current);
}

export function divisionForConstituencyOrMandal(
  constituency: string,
  mandal: string,
): string {
  if (mandal.trim()) {
    for (const division of PLACES) {
      if (division.mandals.some((m) => samePlace(m.name, mandal))) {
        return division.name;
      }
    }
  }
  if (constituency.trim()) {
    const match = ASSEMBLY_CONSTITUENCIES.find((c) => samePlace(c.name, constituency));
    if (match) return match.division;
  }
  return "";
}

export function statusBadgeClass(status: string): string {
  const normalized = (status || "").trim().toLowerCase();
  if (normalized === "confirmed") {
    return "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30";
  }
  if (normalized === "completed") {
    return "bg-muted text-muted-foreground border border-border";
  }
  if (normalized === "postponed") {
    return "bg-amber-500/15 text-amber-400 border border-amber-500/30";
  }
  if (normalized === "cancelled") {
    return "bg-destructive/15 text-destructive border border-destructive/30";
  }
  return "bg-primary/10 text-primary border border-primary/20";
}

export function locationSummary(item: {
  constituency?: string;
  mandal?: string;
  village?: string;
}): string {
  return [item.village, item.mandal, item.constituency]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(", ");
}

export function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
