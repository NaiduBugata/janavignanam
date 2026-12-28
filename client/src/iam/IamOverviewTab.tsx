import { useEffect, useState } from "react";
import {
  Activity,
  Clock,
  KeyRound,
  ShieldCheck,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import { iamApi } from "./iamApi";
import type { IamOverviewData } from "./iamTypes";

export function IamOverviewTab({ token }: { token: string }) {
  const [data, setData] = useState<IamOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    iamApi
      .getOverview(token)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load overview");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Loading workspace IAM metrics…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">
        {error || "Overview unavailable."}
      </div>
    );
  }

  const statCards = [
    { label: "Total Workspace Users", value: data.users.total, icon: Users },
    { label: "Active Users", value: data.users.active, icon: UserCheck },
    { label: "Inactive Users", value: data.users.inactive, icon: Clock },
    { label: "Suspended Users", value: data.users.suspended, icon: UserMinus },
    {
      label: "Pending Invitations",
      value: data.users.pendingInvitations,
      icon: KeyRound,
    },
    { label: "Total Roles", value: data.roles.total, icon: ShieldCheck },
    { label: "Custom Roles", value: data.roles.custom, icon: ShieldCheck },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((card) => (
          <div key={card.label} className="rounded-xl border bg-card p-5">
            <card.icon className="mb-4 size-5 text-primary" />
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {card.label}
            </p>
            <p className="mt-1 font-display text-3xl font-semibold text-foreground">
              {card.value}
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <Activity className="size-4 text-primary" />
            <h2 className="font-display text-lg font-semibold">
              Recent Administrative Activity
            </h2>
          </div>
          {data.recentActivity.length ? (
            <div className="space-y-2.5">
              {data.recentActivity.map((ev) => (
                <div
                  key={ev.eventId}
                  className="flex items-start justify-between gap-3 rounded-lg border bg-background/60 p-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{ev.action}</p>
                    <p className="mt-0.5 truncate text-muted-foreground">
                      Actor: {ev.actorEmail} · Target: {ev.targetType} ({ev.targetId})
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        ev.outcome === "success"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-destructive/15 text-destructive"
                      }`}
                    >
                      {ev.outcome}
                    </span>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {ev.timestampIst || ev.timestamp}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No administrative audit events recorded yet.
            </p>
          )}
        </section>

        <section className="rounded-xl border bg-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" />
            <h2 className="font-display text-lg font-semibold">
              Recent Permission & Scope Changes
            </h2>
          </div>
          {data.recentPermissionChanges.length ? (
            <div className="space-y-2.5">
              {data.recentPermissionChanges.map((ev) => (
                <div
                  key={ev.eventId}
                  className="flex items-start justify-between gap-3 rounded-lg border bg-background/60 p-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{ev.action}</p>
                    <p className="mt-0.5 truncate text-muted-foreground">
                      By {ev.actorEmail} · Target ID: {ev.targetId}
                    </p>
                  </div>
                  <p className="shrink-0 text-[11px] text-muted-foreground">
                    {ev.timestampIst || ev.timestamp}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No recent permission changes recorded.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
