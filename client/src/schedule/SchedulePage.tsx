import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Pencil, Plus, Share2, Trash2, Upload } from "lucide-react";
import { api } from "@/lib/api.ts";
import { usePermissions } from "@/iam/PermissionsContext";
import { ScheduleFormModal } from "./ScheduleFormModal.tsx";
import { ShareScheduleModal } from "./ShareScheduleModal.tsx";
import {
  formatShortDate,
  formatTimeRange,
  locationSummary,
  statusBadgeClass,
  todayInIndia,
  type ListSchedulesResponse,
  type ScheduleItem,
  type ScheduleViewFilter,
} from "./scheduleTypes.ts";

const VIEW_TABS: Array<{ id: ScheduleViewFilter; label: string }> = [
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "past", label: "Past" },
  { id: "all", label: "All Schedules" },
];

export function SchedulePage({ token }: { token: string }) {
  const navigate = useNavigate();
  const { permissionsLoaded, hasPermission, hasAnyPermission } = usePermissions();
  const canCreate = !permissionsLoaded || hasPermission("schedule.create");
  const canUpdate = !permissionsLoaded || hasPermission("schedule.update");
  const canDelete = !permissionsLoaded || hasPermission("events.delete") || hasPermission("visits.delete");
  const canShare =
    !permissionsLoaded ||
    hasAnyPermission(["schedule.share_whatsapp", "schedule.generate_image"]);
  const [view, setView] = useState<ScheduleViewFilter>("today");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [data, setData] = useState<ListSchedulesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editing, setEditing] = useState<ScheduleItem | null>(null);

  const [shareState, setShareState] = useState<{
    open: boolean;
    mode: "daily" | "single";
    date: string;
    scheduleId?: string;
  }>({
    open: false,
    mode: "daily",
    date: todayInIndia(),
  });

  const loadSchedules = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        view,
        page: String(page),
        limit: "50",
      });
      if (selectedDate) params.set("date", selectedDate);
      const res = await api<ListSchedulesResponse>(
        `/api/workspace/schedules?${params.toString()}`,
        { token },
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load schedules.");
    } finally {
      setLoading(false);
    }
  }, [token, view, selectedDate, page]);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  const items = data?.items || [];
  const activeShareDate = selectedDate || data?.today || todayInIndia();

  return (
    <div>
      {/* Heading */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="mb-2 text-sm font-medium uppercase tracking-wider text-primary">
            MP DESK
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight">
            Schedule
          </h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Create, manage and share the MP&apos;s daily schedule.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreate ? (
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="size-4" />
              Create Schedule
            </button>
          ) : null}
          {canShare ? (
            <button
              type="button"
              onClick={() =>
                setShareState({
                  open: true,
                  mode: "daily",
                  date: activeShareDate,
                })
              }
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted"
            >
              <Share2 className="size-4" />
              Share Schedule
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => navigate("/uploads?section=existing_modules&module=schedules")}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted"
          >
            <Upload className="size-4" />
            Import Visits / Schedule
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {VIEW_TABS.map((tab) => {
            const active = !selectedDate && view === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSelectedDate("");
                  setView(tab.id);
                  setPage(1);
                }}
                className={`h-9 rounded-lg px-3.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "border bg-background text-foreground hover:bg-muted"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            aria-label="Filter by date"
            value={selectedDate}
            onChange={(e) => {
              setSelectedDate(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
          {selectedDate && (
            <button
              type="button"
              onClick={() => {
                setSelectedDate("");
                setPage(1);
              }}
              className="h-9 rounded-lg border bg-background px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Clear date
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {/* List */}
      {loading ? (
        <div className="rounded-xl border bg-card p-10 text-center text-sm text-muted-foreground">
          Loading schedules…
        </div>
      ) : items.length ? (
        <div className="space-y-2.5">
          {items.map((item) => {
            const timeLabel = formatTimeRange(
              item.startTime,
              item.endTime,
              item.legacyTimeLabel,
            );
            const loc = locationSummary(item);
            return (
              <article
                key={`${item.section}-${item.id}`}
                className="rounded-xl border bg-card px-5 py-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="font-semibold tabular-nums text-primary">
                        {timeLabel}
                      </span>
                      <span className="text-muted-foreground">
                        {formatShortDate(item.scheduleDate)}
                      </span>
                      {item.eventType ? (
                        <span className="rounded bg-muted px-2 py-0.5 font-medium text-muted-foreground">
                          {item.eventType}
                        </span>
                      ) : null}
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(item.status)}`}
                      >
                        {item.status || "—"}
                      </span>
                    </div>

                    <h2 className="mt-1.5 font-display text-base font-semibold text-foreground">
                      {item.title || "Untitled Schedule"}
                    </h2>

                    <div className="mt-2 grid gap-x-6 gap-y-1 text-sm text-muted-foreground sm:grid-cols-2 lg:grid-cols-3">
                      <p className="truncate">
                        <span className="text-foreground/75">Venue: </span>
                        {item.venue || "—"}
                      </p>
                      {loc ? (
                        <p className="truncate">
                          <span className="text-foreground/75">Location: </span>
                          {loc}
                        </p>
                      ) : null}
                      {item.meetingWith ? (
                        <p className="truncate">
                          <span className="text-foreground/75">Meeting with: </span>
                          {item.meetingWith}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 sm:self-center">
                    {canUpdate ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(item);
                          setFormOpen(true);
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium hover:bg-muted"
                      >
                        <Pencil className="size-3.5" />
                        Edit
                      </button>
                    ) : null}
                    {canShare ? (
                      <button
                        type="button"
                        onClick={() =>
                          setShareState({
                            open: true,
                            mode: "single",
                            date: item.scheduleDate || activeShareDate,
                            scheduleId: item.id,
                          })
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium hover:bg-muted"
                      >
                        <Share2 className="size-3.5" />
                        Share
                      </button>
                    ) : null}
                    {canDelete && !item.id.startsWith("demo-") ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm(`Delete schedule "${item.title || "Untitled"}"?`)) return;
                          void api(`/api/workspace/records/${encodeURIComponent(item.id)}`, {
                            method: "DELETE",
                            token,
                          }).then(() => void loadSchedules());
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="size-3.5" />
                        Delete
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}

          {data && data.totalPages > 1 ? (
            <div className="flex items-center justify-between pt-3 text-sm text-muted-foreground">
              <span>
                Page {data.page} of {data.totalPages} ({data.total} schedules)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 rounded-lg border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= data.totalPages}
                  onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                  className="h-8 rounded-lg border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed p-12 text-center text-sm text-muted-foreground">
          {selectedDate
            ? `No schedules recorded for ${formatShortDate(selectedDate)}.`
            : view === "today"
              ? "No schedules recorded for today."
              : view === "upcoming"
                ? "No upcoming schedules recorded."
                : view === "past"
                  ? "No past schedules recorded."
                  : "No schedules recorded yet."}
        </div>
      )}

      <ScheduleFormModal
        isOpen={formOpen}
        token={token}
        editing={editing}
        defaultDate={selectedDate || data?.today || todayInIndia()}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={() => {
          void loadSchedules();
        }}
        onShareSaved={(saved) => {
          setFormOpen(false);
          setEditing(null);
          setShareState({
            open: true,
            mode: "single",
            date: saved.scheduleDate || activeShareDate,
            scheduleId: saved.id,
          });
        }}
      />

      <ShareScheduleModal
        isOpen={shareState.open}
        token={token}
        mode={shareState.mode}
        date={shareState.date}
        scheduleId={shareState.scheduleId}
        onClose={() => setShareState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
