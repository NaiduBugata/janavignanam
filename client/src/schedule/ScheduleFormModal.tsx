import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api.ts";
import {
  constituencyOptions,
  divisionForConstituencyOrMandal,
  formatTimeRange,
  makeIdempotencyKey,
  mandalsForConstituency,
  SCHEDULE_EVENT_TYPES,
  SCHEDULE_STATUSES,
  todayInIndia,
  villagesForMandal,
  type OverlapConflict,
  type ScheduleFormDraft,
  type ScheduleItem,
  type ScheduleSaveResponse,
} from "./scheduleTypes.ts";

const inputClass =
  "h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring";
const textareaClass =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring";

function createInitialDraft(existing: ScheduleItem | null, defaultDate?: string): ScheduleFormDraft {
  if (existing) {
    const status = (SCHEDULE_STATUSES as readonly string[]).includes(existing.status)
      ? existing.status
      : "Scheduled";
    const eventType = (SCHEDULE_EVENT_TYPES as readonly string[]).includes(existing.eventType)
      ? existing.eventType
      : existing.section === "visits"
        ? "Constituency Visit"
        : "";
    return {
      title: existing.title || "",
      scheduleDate: existing.scheduleDate || defaultDate || todayInIndia(),
      startTime: existing.startTime || "",
      endTime: existing.endTime || "",
      eventType,
      venue: existing.venue || "",
      constituency: existing.constituency || "",
      division: existing.division || "",
      mandal: existing.mandal || "",
      village: existing.village || "",
      meetingWith: existing.meetingWith || "",
      contactNumber: existing.contactNumber || "",
      purpose: existing.purpose || "",
      remarks: existing.remarks || "",
      status,
    };
  }
  return {
    title: "",
    scheduleDate: defaultDate || todayInIndia(),
    startTime: "",
    endTime: "",
    eventType: "",
    venue: "",
    constituency: "",
    division: "",
    mandal: "",
    village: "",
    meetingWith: "",
    contactNumber: "",
    purpose: "",
    remarks: "",
    status: "Scheduled",
  };
}

function validateDraft(
  draft: ScheduleFormDraft,
  allowEmptyTimeForLegacy: boolean,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.title.trim()) errors.title = "Schedule title is required.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.scheduleDate)) {
    errors.scheduleDate = "Please select a valid schedule date.";
  }
  if (!draft.startTime.trim() && !allowEmptyTimeForLegacy) {
    errors.startTime = "Start time is required.";
  }
  if (draft.endTime.trim() && draft.startTime.trim() && draft.endTime < draft.startTime) {
    errors.endTime = "End time cannot precede the start time.";
  }
  if (!draft.eventType) errors.eventType = "Please select an event type.";
  if (!draft.venue.trim()) errors.venue = "Venue / Place is required.";
  if (!(SCHEDULE_STATUSES as readonly string[]).includes(draft.status)) {
    errors.status = "Please select a valid status.";
  }
  if (draft.contactNumber.trim()) {
    const digits = draft.contactNumber.replace(/[\s()+-]/g, "");
    const valid = /^[6-9]\d{9}$/.test(digits) || /^0[6-9]\d{9}$/.test(digits) || /^\d{8,15}$/.test(digits);
    if (!valid) {
      errors.contactNumber = "Enter a valid 10-digit phone number or include country code.";
    }
  }
  return errors;
}

export function ScheduleFormModal({
  isOpen,
  token,
  editing,
  defaultDate,
  onClose,
  onSaved,
  onShareSaved,
}: {
  isOpen: boolean;
  token: string;
  editing: ScheduleItem | null;
  defaultDate?: string;
  onClose: () => void;
  onSaved: (schedule: ScheduleItem, isEdit: boolean) => void;
  onShareSaved: (schedule: ScheduleItem) => void;
}) {
  const [draft, setDraft] = useState<ScheduleFormDraft>(() =>
    createInitialDraft(editing, defaultDate),
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflicts, setConflicts] = useState<OverlapConflict[]>([]);
  const [overlapAcknowledged, setOverlapAcknowledged] = useState(false);
  const [savedSchedule, setSavedSchedule] = useState<ScheduleItem | null>(null);
  const idempotencyRef = useRef<string>(makeIdempotencyKey("sched"));

  useEffect(() => {
    if (!isOpen) return;
    setDraft(createInitialDraft(editing, defaultDate));
    setFieldErrors({});
    setFormError("");
    setConflicts([]);
    setOverlapAcknowledged(false);
    setSavedSchedule(null);
    setSaving(false);
    idempotencyRef.current = makeIdempotencyKey("sched");
  }, [isOpen, editing, defaultDate]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  const isEdit = Boolean(editing);
  const allowEmptyTimeForLegacy = Boolean(editing && !editing.startTime);

  const setField = <K extends keyof ScheduleFormDraft>(
    key: K,
    value: ScheduleFormDraft[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (key === "scheduleDate" || key === "startTime" || key === "endTime" || key === "status") {
      setConflicts([]);
      setOverlapAcknowledged(false);
    }
  };

  const submitForm = async (confirmOverlap: boolean) => {
    if (saving) return;
    setFormError("");
    const clientErrors = validateDraft(draft, allowEmptyTimeForLegacy);
    if (Object.keys(clientErrors).length) {
      setFieldErrors(clientErrors);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...draft,
        division: divisionForConstituencyOrMandal(draft.constituency, draft.mandal) || draft.division,
        confirmOverlap,
        ...(isEdit ? {} : { idempotencyKey: idempotencyRef.current }),
      };

      const res = await api<ScheduleSaveResponse>(
        isEdit
          ? `/api/workspace/schedules/${encodeURIComponent(editing!.id)}`
          : "/api/workspace/schedules",
        {
          method: isEdit ? "PATCH" : "POST",
          token,
          body: payload,
        },
      );

      if (res.requiresOverlapConfirmation && res.conflicts?.length) {
        setConflicts(res.conflicts);
        setOverlapAcknowledged(false);
        return;
      }

      if (!res.saved || !res.schedule) {
        setFormError(res.message || "Could not confirm schedule persistence.");
        return;
      }

      setConflicts([]);
      setOverlapAcknowledged(false);
      onSaved(res.schedule, isEdit);
      setSavedSchedule(res.schedule);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setFormError(err.message);
      } else {
        setFormError(err instanceof Error ? err.message : "Failed to save schedule.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void submitForm(overlapAcknowledged && conflicts.length > 0);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => {
          if (!saving) onClose();
        }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-form-title"
        className="relative z-10 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border bg-card text-foreground shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b px-6 py-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-primary">MP Desk</p>
            <h2 id="schedule-form-title" className="font-display text-xl font-semibold">
              {isEdit ? "Edit Schedule" : "Create Schedule"}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!saving) onClose();
            }}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-5" />
          </button>
        </div>

        {savedSchedule ? (
          <div className="space-y-6 p-6">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-400" />
              <div>
                <p className="font-medium text-foreground">Schedule saved successfully.</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {savedSchedule.title} · {savedSchedule.scheduleDate} ·{" "}
                  {formatTimeRange(
                    savedSchedule.startTime,
                    savedSchedule.endTime,
                    savedSchedule.legacyTimeLabel,
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted"
              >
                Done
              </button>
              <button
                type="button"
                onClick={() => onShareSaved(savedSchedule)}
                className="h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                Share Schedule
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {formError && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
                  {formError}
                </div>
              )}

              {conflicts.length > 0 && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-amber-300">
                        Overlapping active schedule detected
                      </p>
                      <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                        {conflicts.map((conflict) => (
                          <li key={conflict.id}>
                            <span className="font-medium text-foreground">
                              {formatTimeRange(conflict.startTime, conflict.endTime)}
                            </span>{" "}
                            — {conflict.title} ({conflict.venue || "Venue not set"}) [{conflict.status}]
                          </li>
                        ))}
                      </ul>
                      <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-foreground">
                        <input
                          type="checkbox"
                          checked={overlapAcknowledged}
                          onChange={(e) => setOverlapAcknowledged(e.target.checked)}
                          className="size-4 rounded border"
                        />
                        <span>I understand the overlap and want to save this schedule anyway.</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">
                      Schedule title <span className="text-destructive">*</span>
                    </span>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) => setField("title", e.target.value)}
                      className={inputClass}
                      placeholder="e.g. Irrigation Department Review Meeting"
                      autoFocus
                    />
                  </label>
                  {fieldErrors.title && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.title}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">
                      Schedule date <span className="text-destructive">*</span>
                    </span>
                    <input
                      type="date"
                      value={draft.scheduleDate}
                      onChange={(e) => setField("scheduleDate", e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  {fieldErrors.scheduleDate && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.scheduleDate}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">
                      Status <span className="text-destructive">*</span>
                    </span>
                    <select
                      value={draft.status}
                      onChange={(e) => setField("status", e.target.value)}
                      className={inputClass}
                    >
                      {SCHEDULE_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </label>
                  {fieldErrors.status && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.status}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">
                      Start time {!allowEmptyTimeForLegacy && <span className="text-destructive">*</span>}
                    </span>
                    <input
                      type="time"
                      value={draft.startTime}
                      onChange={(e) => setField("startTime", e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  {fieldErrors.startTime && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.startTime}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">End time</span>
                    <input
                      type="time"
                      value={draft.endTime}
                      onChange={(e) => setField("endTime", e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  {fieldErrors.endTime && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.endTime}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">
                      Event type <span className="text-destructive">*</span>
                    </span>
                    <select
                      value={draft.eventType}
                      onChange={(e) => setField("eventType", e.target.value)}
                      className={inputClass}
                    >
                      <option value="">Select event type</option>
                      {SCHEDULE_EVENT_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  </label>
                  {fieldErrors.eventType && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.eventType}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">
                      Venue / Place <span className="text-destructive">*</span>
                    </span>
                    <input
                      type="text"
                      value={draft.venue}
                      onChange={(e) => setField("venue", e.target.value)}
                      className={inputClass}
                      placeholder="e.g. MP Camp Office, Narasaraopet"
                    />
                  </label>
                  {fieldErrors.venue && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.venue}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Constituency</span>
                    <select
                      value={draft.constituency}
                      onChange={(e) => {
                        const next = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          constituency: next,
                          mandal: "",
                          village: "",
                          division: divisionForConstituencyOrMandal(next, ""),
                        }));
                      }}
                      className={inputClass}
                    >
                      <option value="">Select constituency</option>
                      {constituencyOptions(draft.constituency).map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Mandal</span>
                    <select
                      value={draft.mandal}
                      disabled={!draft.constituency}
                      onChange={(e) => {
                        const next = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          mandal: next,
                          village: "",
                          division: divisionForConstituencyOrMandal(prev.constituency, next),
                        }));
                      }}
                      className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <option value="">
                        {draft.constituency ? "Select mandal" : "Select constituency first"}
                      </option>
                      {(draft.constituency
                        ? mandalsForConstituency(draft.constituency, draft.mandal)
                        : draft.mandal
                          ? [draft.mandal]
                          : []
                      ).map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Village / Ward</span>
                    <select
                      value={draft.village}
                      disabled={!draft.mandal}
                      onChange={(e) => setField("village", e.target.value)}
                      className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <option value="">
                        {draft.mandal ? "Select village / ward" : "Select mandal first"}
                      </option>
                      {(draft.mandal
                        ? villagesForMandal(draft.mandal, draft.village)
                        : draft.village
                          ? [draft.village]
                          : []
                      ).map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div>
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Meeting with / Person</span>
                    <input
                      type="text"
                      value={draft.meetingWith}
                      onChange={(e) => setField("meetingWith", e.target.value)}
                      className={inputClass}
                      placeholder="e.g. District Collector / Officials"
                    />
                  </label>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Contact number</span>
                    <input
                      type="tel"
                      value={draft.contactNumber}
                      onChange={(e) => setField("contactNumber", e.target.value)}
                      className={inputClass}
                      placeholder="10-digit mobile number (private — not shown on share images)"
                    />
                  </label>
                  {fieldErrors.contactNumber && (
                    <p className="mt-1 text-xs text-destructive">{fieldErrors.contactNumber}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Purpose / Agenda</span>
                    <textarea
                      rows={3}
                      value={draft.purpose}
                      onChange={(e) => setField("purpose", e.target.value)}
                      className={textareaClass}
                      placeholder="Brief agenda or purpose of the meeting"
                    />
                  </label>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">Additional remarks</span>
                    <textarea
                      rows={2}
                      value={draft.remarks}
                      onChange={(e) => setField("remarks", e.target.value)}
                      className={textareaClass}
                      placeholder="Internal remarks (private — not shown on share images)"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t bg-card px-6 py-4">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="h-10 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || (conflicts.length > 0 && !overlapAcknowledged)}
                className="h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {saving
                  ? "Saving…"
                  : isEdit
                    ? "Save Changes"
                    : "Save Schedule"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
