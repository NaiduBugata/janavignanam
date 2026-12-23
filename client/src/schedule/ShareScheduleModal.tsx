import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Send,
  Share2,
  X,
} from "lucide-react";
import { api } from "@/lib/api.ts";
import { apiUrl } from "@/lib/apiBase.ts";
import {
  formatDisplayDate,
  makeIdempotencyKey,
  SCHEDULE_TEMPLATES,
  type SchedulePreviewSet,
  type ScheduleSendLog,
  type ShareMetaResponse,
  type SharePreviewResponse,
} from "./scheduleTypes.ts";

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Fallback client-side SVG -> 1080x1350 PNG rasterization ONLY if server PNG endpoint fails. */
async function rasterizeSvgInBrowser(svg: string): Promise<Blob> {
  const url = svgToDataUrl(svg);
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Could not render preview image."));
    img.src = url;
  });
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas rendering unavailable.");
  ctx.drawImage(img, 0, 0, 1080, 1350);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed."))),
      "image/png",
    );
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ShareScheduleModal({
  isOpen,
  token,
  mode,
  date,
  scheduleId,
  onClose,
}: {
  isOpen: boolean;
  token: string;
  mode: "daily" | "single";
  date: string;
  scheduleId?: string;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [previews, setPreviews] = useState<SchedulePreviewSet[]>([]);
  const [meta, setMeta] = useState<ShareMetaResponse | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<number>(1);
  const [selectedPage, setSelectedPage] = useState<number>(1);
  const [busyAction, setBusyAction] = useState<"" | "download" | "share" | "send">("");
  const [notice, setNotice] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [recipientChoice, setRecipientChoice] = useState<string>("");
  const sendKeyRef = useRef<string>(makeIdempotencyKey("wa-send"));

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setNotice(null);
    setMeta(null);
    setPreviews([]);
    setConfirmSendOpen(false);
    setRecipientChoice("");
    setSelectedPage(1);
    sendKeyRef.current = makeIdempotencyKey("wa-send");

    const params = new URLSearchParams({ mode, date });
    if (mode === "single" && scheduleId) params.set("scheduleId", scheduleId);

    Promise.all([
      api<SharePreviewResponse>(`/api/workspace/schedules/share/preview?${params.toString()}`, {
        token,
      }),
      api<ShareMetaResponse>(`/api/workspace/schedules/share/meta?${params.toString()}`, {
        token,
      }),
    ])
      .then(([previewRes, metaRes]) => {
        if (cancelled) return;
        const safeRecipients = Array.isArray(metaRes?.recipients)
          ? metaRes.recipients
          : [];
        setPreviews(previewRes.templates || []);
        setMeta(metaRes);
        if (safeRecipients.length === 1) {
          setRecipientChoice(safeRecipients[0].id);
        } else {
          setRecipientChoice("");
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load schedule previews.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, token, mode, date, scheduleId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyAction) {
        if (confirmSendOpen) setConfirmSendOpen(false);
        else onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [isOpen, busyAction, confirmSendOpen, onClose]);

  if (!isOpen) return null;

  const activeSet =
    previews.find((p) => p.templateId === selectedTemplate) || previews[0] || null;
  const activePage =
    activeSet?.pages.find((p) => p.page === selectedPage) || activeSet?.pages[0] || null;

  const fetchLatestPng = async (pageNum: number): Promise<{ blob: Blob; filename: string }> => {
    const params = new URLSearchParams({
      mode,
      date,
      template: String(selectedTemplate),
      page: String(pageNum),
      download: "1",
    });
    if (mode === "single" && scheduleId) params.set("scheduleId", scheduleId);
    const filename =
      activeSet?.pages.find((p) => p.page === pageNum)?.filename ||
      `MP_Schedule_${date}_Template_${String(selectedTemplate).padStart(2, "0")}.png`;

    try {
      const response = await fetch(
        apiUrl(`/api/workspace/schedules/share/image?${params.toString()}`),
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (response.ok) {
        const blob = await response.blob();
        if (blob.size > 0 && blob.type.includes("png")) {
          return { blob, filename };
        }
      }
    } catch {
      // Fallback below if backend rasterizer unavailable locally
    }

    const svg = activeSet?.pages.find((p) => p.page === pageNum)?.svg;
    if (!svg) throw new Error("Schedule preview is not ready yet.");
    const blob = await rasterizeSvgInBrowser(svg);
    return { blob, filename };
  };

  const handleDownload = async () => {
    if (!activeSet || busyAction) return;
    setBusyAction("download");
    setNotice(null);
    try {
      const { blob, filename } = await fetchLatestPng(selectedPage);
      triggerDownload(blob, filename);
      setNotice({
        kind: "success",
        text: `Downloaded ${filename}.`,
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not download the image.",
      });
    } finally {
      setBusyAction("");
    }
  };

  const handleWhatsAppShare = async () => {
    if (!activeSet || busyAction) return;
    setBusyAction("share");
    setNotice(null);
    try {
      const { blob, filename } = await fetchLatestPng(selectedPage);
      const file = new File([blob], filename, { type: "image/png" });
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof nav.share === "function" && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          files: [file],
          title: `MP Schedule - ${formatDisplayDate(date)}`,
          text: `Please find the schedule for ${formatDisplayDate(date)}.`,
        });
        setNotice({
          kind: "success",
          text: "Opened device share sheet with the schedule image.",
        });
      } else {
        triggerDownload(blob, filename);
        const message = encodeURIComponent(
          `Please find the MP schedule for ${formatDisplayDate(date)}.`,
        );
        window.open(`https://wa.me/?text=${message}`, "_blank", "noopener,noreferrer");
        setNotice({
          kind: "info",
          text: `Direct image attachment via WhatsApp link is not supported in this browser. "${filename}" has been downloaded—please attach it inside WhatsApp.`,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setNotice({ kind: "info", text: "Share cancelled." });
      } else {
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : "Could not share the image.",
        });
      }
    } finally {
      setBusyAction("");
    }
  };

  const safeRecipients = Array.isArray(meta?.recipients) ? meta.recipients : [];
  const hasRecipientSchema = Array.isArray(meta?.recipients);

  const selectedRecipientIds = (): string[] => {
    if (recipientChoice === "both") return safeRecipients.map((r) => r.id);
    if (recipientChoice && safeRecipients.some((r) => r.id === recipientChoice)) {
      return [recipientChoice];
    }
    return [];
  };

  const handleConfirmSendToMp = async () => {
    const recipientIds = selectedRecipientIds();
    if (busyAction || !recipientIds.length) return;
    setBusyAction("send");
    setNotice(null);
    try {
      const log = await api<ScheduleSendLog>("/api/workspace/schedules/share/send-to-mp", {
        method: "POST",
        token,
        body: {
          mode,
          date,
          scheduleId: mode === "single" ? scheduleId : undefined,
          templateId: selectedTemplate,
          recipientIds,
          confirmed: true,
          idempotencyKey: sendKeyRef.current,
        },
      });
      setConfirmSendOpen(false);
      // Fresh key for any subsequent intentional send
      sendKeyRef.current = makeIdempotencyKey("wa-send");
      if (log.status === "configuration_required") {
        setNotice({
          kind: "error",
          text: log.userMessage || log.error || "WhatsApp schedule template configuration is missing. Please contact the administrator.",
        });
      } else if (log.status === "failed") {
        setNotice({
          kind: "error",
          text: log.userMessage || log.error || "WhatsApp could not send the schedule image.",
        });
      } else {
        setNotice({
          kind: "success",
          text: `${log.userMessage || "Schedule submitted to WhatsApp successfully."} Status: ${log.status} (${log.pages} page${log.pages > 1 ? "s" : ""} to ${log.recipientMasked}). Provider ID: ${log.messageIds.join(", ") || "pending"}.`,
        });
      }
    } catch (err) {
      setConfirmSendOpen(false);
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not send schedule to MP.",
      });
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div
        className="absolute inset-0 bg-black/75 backdrop-blur-sm"
        onClick={() => {
          if (!busyAction) onClose();
        }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-schedule-title"
        className="relative z-10 flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl border bg-card text-foreground shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b px-6 py-4">
          <div>
            <h2 id="share-schedule-title" className="font-display text-xl font-semibold">
              Share MP Schedule
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {formatDisplayDate(date)} ·{" "}
              {mode === "single" ? "Individual schedule" : "Complete daily schedule"}
              {meta ? ` · ${meta.eventCount} event${meta.eventCount === 1 ? "" : "s"}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!busyAction) onClose();
            }}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
              <Loader2 className="size-6 animate-spin text-primary" />
              <span>Rendering previews from saved schedules…</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              {error}
            </div>
          ) : (
            <div className="space-y-6">
              {notice && (
                <div
                  className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
                    notice.kind === "success"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : notice.kind === "error"
                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                        : "border-border bg-muted/40 text-foreground"
                  }`}
                >
                  {notice.kind === "success" ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  ) : null}
                  <span>{notice.text}</span>
                </div>
              )}

              <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                {/* Five selectable previews grid */}
                <div>
                  <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    Select a template (1080 × 1350 PNG)
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {SCHEDULE_TEMPLATES.map((tpl) => {
                      const preview = previews.find((p) => p.templateId === tpl.id);
                      const firstSvg = preview?.pages[0]?.svg;
                      const isSelected = selectedTemplate === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setSelectedTemplate(tpl.id);
                            setSelectedPage(1);
                          }}
                          className={`group flex flex-col overflow-hidden rounded-xl border text-left transition-colors ${
                            isSelected
                              ? "border-primary ring-2 ring-primary/40"
                              : "border-border hover:border-primary/50"
                          }`}
                        >
                          <div className="aspect-[4/5] w-full overflow-hidden bg-[#0B0B0B]">
                            {firstSvg ? (
                              <img
                                src={svgToDataUrl(firstSvg)}
                                alt={`${tpl.label} preview`}
                                className="h-full w-full object-contain"
                              />
                            ) : null}
                          </div>
                          <div className="flex items-center justify-between gap-2 border-t bg-background px-2.5 py-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {tpl.label}
                            </span>
                            {preview && preview.totalPages > 1 ? (
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                {preview.totalPages}p
                              </span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Large selected preview */}
                <div className="flex flex-col items-center">
                  <div className="mb-3 flex w-full items-center justify-between">
                    <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Preview · {activeSet?.templateLabel || "Executive Classic"}
                    </p>
                    {activeSet && activeSet.totalPages > 1 ? (
                      <div className="flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          disabled={selectedPage <= 1}
                          onClick={() => setSelectedPage((p) => Math.max(1, p - 1))}
                          className="rounded border p-1 hover:bg-muted disabled:opacity-40"
                          aria-label="Previous page"
                        >
                          <ChevronLeft className="size-3.5" />
                        </button>
                        <span className="tabular-nums text-muted-foreground">
                          Page {selectedPage} of {activeSet.totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={selectedPage >= activeSet.totalPages}
                          onClick={() =>
                            setSelectedPage((p) => Math.min(activeSet.totalPages, p + 1))
                          }
                          className="rounded border p-1 hover:bg-muted disabled:opacity-40"
                          aria-label="Next page"
                        >
                          <ChevronRight className="size-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="aspect-[4/5] w-full max-w-[380px] overflow-hidden rounded-xl border bg-[#0B0B0B] shadow-md">
                    {activePage ? (
                      <img
                        src={svgToDataUrl(activePage.svg)}
                        alt={`${activeSet?.templateLabel || "Schedule"} full preview`}
                        className="h-full w-full object-contain"
                      />
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer action bar */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-card px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyAction)}
            className="h-10 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={loading || !activeSet || Boolean(busyAction)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted disabled:opacity-60"
          >
            {busyAction === "download" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            Download Image
          </button>
          <button
            type="button"
            onClick={() => void handleWhatsAppShare()}
            disabled={loading || !activeSet || Boolean(busyAction)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted disabled:opacity-60"
          >
            {busyAction === "share" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Share2 className="size-4" />
            )}
            Share via WhatsApp
          </button>
          <button
            type="button"
            onClick={() => setConfirmSendOpen(true)}
            disabled={loading || !activeSet || Boolean(busyAction)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            <Send className="size-4" />
            Send to MP
          </button>
        </div>

        {/* Confirmation Dialog for Send to MP */}
        {confirmSendOpen && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-black/70"
              onClick={() => {
                if (!busyAction) setConfirmSendOpen(false);
              }}
              aria-hidden="true"
            />
            <div
              role="alertdialog"
              aria-modal="true"
              className="relative z-10 w-full max-w-md rounded-xl border bg-card p-6 shadow-xl"
            >
              <h3 className="font-display text-lg font-semibold text-foreground">
                Confirm Send
              </h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Send this schedule image to the MP via WhatsApp?
              </p>
              {meta && meta.mpConfigured && safeRecipients.length > 0 ? (
                <div className="mt-4 space-y-2">
                  <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    Select authorized recipient
                  </p>
                  {safeRecipients.map((recipient) => (
                    <label
                      key={recipient.id}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                        recipientChoice === recipient.id
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-background text-foreground hover:bg-muted/50"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="mpRecipient"
                          value={recipient.id}
                          checked={recipientChoice === recipient.id}
                          onChange={() => setRecipientChoice(recipient.id)}
                          className="size-4"
                        />
                        <span>
                          {recipient.label} — ending {recipient.last4}
                        </span>
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {recipient.freeTextWindowOpen ? "Window open" : "Template"}
                      </span>
                    </label>
                  ))}
                  {safeRecipients.length > 1 ? (
                    <label
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                        recipientChoice === "both"
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-background text-foreground hover:bg-muted/50"
                      }`}
                    >
                      <input
                        type="radio"
                        name="mpRecipient"
                        value="both"
                        checked={recipientChoice === "both"}
                        onChange={() => setRecipientChoice("both")}
                        className="size-4"
                      />
                      <span>Both authorized numbers</span>
                    </label>
                  ) : null}
                </div>
              ) : !meta ? (
                <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  Unable to verify MP WhatsApp recipient configuration. Please close and try again.
                </p>
              ) : !hasRecipientSchema ? (
                <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  The backend API response is outdated and missing authorized recipient details. Please ensure the latest backend service is deployed.
                </p>
              ) : (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  <p>MP WhatsApp number is not configured on the server yet.</p>
                  {meta.diagnostics?.resolutionReason ? (
                    <p className="mt-1 opacity-90">{meta.diagnostics.resolutionReason}</p>
                  ) : null}
                </div>
              )}
              {meta &&
              meta.mpConfigured &&
              activeSet &&
              activeSet.totalPages > 1 &&
              selectedRecipientIds().some(
                (id) => !safeRecipients.find((r) => r.id === id)?.freeTextWindowOpen,
              ) ? (
                <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  The 24-hour WhatsApp window is closed for at least one selected recipient. Sending all {activeSet.totalPages} pages will use {activeSet.totalPages} template messages per closed-window recipient and may incur messaging charges.
                </p>
              ) : null}
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmSendOpen(false)}
                  disabled={busyAction === "send"}
                  className="h-9 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmSendToMp()}
                  disabled={
                    busyAction === "send" ||
                    !meta?.mpConfigured ||
                    selectedRecipientIds().length === 0
                  }
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {busyAction === "send" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : null}
                  Confirm and Send
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
