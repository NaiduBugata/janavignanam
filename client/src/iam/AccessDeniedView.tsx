import { ShieldAlert } from "lucide-react";

export function AccessDeniedView({
  sectionLabel,
  onGoHome,
}: {
  sectionLabel?: string;
  onGoHome?: () => void;
}) {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border bg-card p-8 text-center shadow-sm">
      <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
        <ShieldAlert className="size-6" />
      </div>
      <h1 className="font-display text-2xl font-semibold text-foreground">
        Access Denied
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {sectionLabel
          ? `Your account does not have permission to access ${sectionLabel}.`
          : "Your account does not have permission to view this page."}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Contact the MP or your workspace IAM administrator if you need access.
      </p>
      {onGoHome ? (
        <button
          type="button"
          onClick={onGoHome}
          className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Return to Authorized Home
        </button>
      ) : null}
    </div>
  );
}
