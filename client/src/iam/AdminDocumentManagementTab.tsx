import { useCallback, useEffect, useState } from "react";
import {
  ClipboardCheck,
  FolderOpen,
  History,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { usePermissions } from "@/iam/PermissionsContext";
import { AwaitingReviewPanel } from "@/office-data/AwaitingReviewPanel";
import { DocumentDetailModal } from "@/office-data/DocumentDetailModal";
import { UniversalBulkUploadPanel } from "@/office-data/UniversalBulkUploadPanel";
import { UploadHistoryPanel } from "@/office-data/UploadHistoryPanel";
import { UploadedDocumentsPanel } from "@/office-data/UploadedDocumentsPanel";
import { officeDataApi } from "@/office-data/officeDataApi";
import type {
  OfficeDataCatalog,
  UploadsOverviewStats,
} from "@/office-data/officeDataTypes";

type AdminDocPane = "review" | "bulk" | "documents" | "history";

export function AdminDocumentManagementTab({ token }: { token: string }) {
  const { hasPermission, hasAnyPermission, user } = usePermissions();
  const [pane, setPane] = useState<AdminDocPane>("review");
  const [catalog, setCatalog] = useState<OfficeDataCatalog | null>(null);
  const [overview, setOverview] = useState<UploadsOverviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [inspectDocId, setInspectDocId] = useState<string | null>(null);

  const canUpload = hasPermission("office_data.upload");
  const canUpdate = hasPermission("office_data.update");
  const canDelete = hasAnyPermission([
    "office_data.documents.delete",
    "office_data.archive",
  ]);
  const canRestore =
    Boolean(user?.isSuperAdmin) ||
    hasAnyPermission(["office_data.documents.restore", "office_data.archive"]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [cat, ov] = await Promise.all([
        officeDataApi.getCatalog(token),
        officeDataApi.getOverview(token),
      ]);
      setCatalog(cat);
      setOverview(ov);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load admin document management data.",
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleMutated = useCallback(() => {
    setRefreshKey((k) => k + 1);
    void officeDataApi.getOverview(token).then(setOverview).catch(() => {});
  }, [token]);

  if (loading && !catalog) {
    return (
      <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground">
        Loading document processing overview…
      </div>
    );
  }

  return (
    <div className="jv-unified-office space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">
            Document Management &amp; Classification Oversight
          </h2>
          <p className="text-xs text-muted-foreground">
            Manage bulk intake, review suggested classifications, resolve duplicates &amp; conflicts, and monitor document processing across the workspace.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs hover:bg-muted"
        >
          <RefreshCw className="size-3.5" />
          Refresh Counts
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {error}
        </div>
      )}

      {overview && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <div className="rounded-xl border bg-card p-3.5">
            <p className="text-muted-foreground">Awaiting Review</p>
            <p className="mt-1 font-display text-2xl font-semibold text-amber-400">
              {overview.awaitingReviewCount}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {overview.categorySuggestedCount} suggested ·{" "}
              {overview.reviewRequiredCount} mixed ·{" "}
              {overview.uncategorizedCount} uncategorized
            </p>
          </div>
          <div className="rounded-xl border bg-card p-3.5">
            <p className="text-muted-foreground">Organized Documents</p>
            <p className="mt-1 font-display text-2xl font-semibold text-emerald-400">
              {overview.organizedDocumentsCount}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Total active files: {overview.totalDocumentsCount}
            </p>
          </div>
          <div className="rounded-xl border bg-card p-3.5">
            <p className="text-muted-foreground">Saved Structured Records</p>
            <p className="mt-1 font-display text-2xl font-semibold text-foreground">
              {overview.savedRecordsCount}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Across canonical &amp; custom tables
            </p>
          </div>
          <div className="rounded-xl border bg-card p-3.5">
            <p className="text-muted-foreground">Extraction Failures</p>
            <p className="mt-1 font-display text-2xl font-semibold text-rose-400">
              {overview.extractionFailedCount}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Originals preserved for review
            </p>
          </div>
          <div className="rounded-xl border bg-card p-3.5">
            <p className="text-muted-foreground">Open Data Conflicts</p>
            <p className="mt-1 font-display text-2xl font-semibold text-foreground">
              {overview.openConflicts}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Upload batches logged: {overview.uploadBatches}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b pb-3">
        {(
          [
            ["review", "Documents Awaiting Review", ClipboardCheck],
            ["bulk", "Bulk Document Intake", Sparkles],
            ["documents", "All Uploaded Documents", FolderOpen],
            ["history", "Processing History", History],
          ] as Array<[AdminDocPane, string, typeof ClipboardCheck]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setPane(id)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
              pane === id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        ))}
      </div>

      {catalog && pane === "review" && (
        <AwaitingReviewPanel
          token={token}
          catalog={catalog}
          refreshSignal={refreshKey}
          onReviewed={handleMutated}
          onOpenDocumentDetail={(docId) => setInspectDocId(docId)}
        />
      )}

      {catalog && pane === "bulk" && (
        <UniversalBulkUploadPanel
          token={token}
          catalog={catalog}
          onUploaded={handleMutated}
          onOpenReviewQueue={() => setPane("review")}
          onInspectDocument={(docId) => setInspectDocId(docId)}
        />
      )}

      {pane === "documents" && (
        <UploadedDocumentsPanel
          token={token}
          catalog={catalog}
          adminMode={true}
          refreshSignal={refreshKey}
          onMutated={handleMutated}
        />
      )}

      {pane === "history" && (
        <UploadHistoryPanel
          token={token}
          refreshSignal={refreshKey}
          onRetried={handleMutated}
        />
      )}

      {inspectDocId && catalog && (
        <DocumentDetailModal
          token={token}
          documentId={inspectDocId}
          initialMode="view"
          catalog={catalog}
          canUpdate={canUpdate}
          canUpload={canUpload}
          canDelete={canDelete}
          canRestore={canRestore}
          onClose={() => setInspectDocId(null)}
          onMutated={handleMutated}
        />
      )}
    </div>
  );
}
