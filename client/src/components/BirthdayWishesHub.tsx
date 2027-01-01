import { useState } from "react";
import { Cake, MessageSquareText } from "lucide-react";
import { usePermissions } from "@/iam/PermissionsContext";
import AdminBirthdays from "@/mediasphere/components/birthdays/AdminBirthdays";
import AdminMessages from "@/mediasphere/components/birthdays/AdminMessages";
import "@/mediasphere/mediasphere.css";

export function BirthdayWishesHub({
  onUnauthorized,
}: {
  onUnauthorized?: () => void;
}) {
  const { hasPermission } = usePermissions();
  const canMessages = hasPermission("whatsapp_messages.view");
  const [tab, setTab] = useState<"birthdays" | "messages">("birthdays");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-primary">
            <Cake className="size-4" />
            Constituency Outreach
          </div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">
            Birthday Wishes
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage birthday contacts, Excel/CSV imports, automated 7:00 AM IST wish templates, and WhatsApp delivery history.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("birthdays")}
            className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3.5 text-xs font-medium ${
              tab === "birthdays"
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Cake className="size-3.5" />
            Birthday Contacts & Wishes
          </button>
          {canMessages && (
            <button
              type="button"
              onClick={() => setTab("messages")}
              className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3.5 text-xs font-medium ${
                tab === "messages"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              <MessageSquareText className="size-3.5" />
              WhatsApp Messages & Templates
            </button>
          )}
        </div>
      </div>

      <div className="mediasphere !bg-transparent">
        {tab === "birthdays" ? (
          <AdminBirthdays onUnauthorized={onUnauthorized} />
        ) : (
          <AdminMessages onUnauthorized={onUnauthorized} />
        )}
      </div>
    </div>
  );
}
