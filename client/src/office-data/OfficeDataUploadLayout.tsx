import { useState, type ReactNode } from "react";
import {
  Building2,
  CalendarClock,
  FileText,
  History,
  IndianRupee,
  LogOut,
  MapPin,
  Menu,
  Users,
  X,
} from "lucide-react";
import type { OfficeSectionDefinition, OfficeSectionId } from "./officeDataTypes";

export type PortalNavView = OfficeSectionId | "upload_history";

interface OfficeDataUploadLayoutProps {
  sections: readonly OfficeSectionDefinition[];
  activeView: PortalNavView;
  onSelectView: (view: PortalNavView) => void;
  user: {
    name: string;
    email: string;
    roleName?: string;
    workspaceId?: string;
  };
  onSignOut: () => void;
  children: ReactNode;
}

const SECTION_ICONS: Record<OfficeSectionId, typeof MapPin> = {
  constituency_location: MapPin,
  representatives_officials: Users,
  welfare_financial: IndianRupee,
  development_projects: Building2,
  mp_activities: CalendarClock,
  official_documents: FileText,
};

export function OfficeDataUploadLayout({
  sections,
  activeView,
  onSelectView,
  user,
  onSignOut,
  children,
}: OfficeDataUploadLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const initials = (user.name || user.email || "MP")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="office-data-portal min-h-screen bg-slate-50 text-slate-900">
      {sidebarOpen && (
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close portal menu"
          className="fixed inset-0 z-30 bg-slate-900/30 md:hidden"
        />
      )}

      {/* Independent Upload Portal Sidebar */}
      <aside
        data-portal-sidebar="office-data-upload"
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-200 bg-white transition-transform md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-20 items-center justify-between border-b border-slate-200 px-5">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-[#1e3a5f] font-display text-sm font-bold text-white">
              JV
            </div>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-slate-900">
                JanaVignanam
              </p>
              <p className="truncate text-[11px] font-medium text-[#b45309]">
                Office Data Upload Portal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close portal menu"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 md:hidden"
          >
            <X className="size-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-4">
          <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Data Sections
          </p>
          {sections.map((sec) => {
            const Icon = SECTION_ICONS[sec.id] || FileText;
            const isActive = activeView === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  onSelectView(sec.id);
                  setSidebarOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                  isActive
                    ? "bg-[#1e3a5f]/10 font-medium text-[#1e3a5f]"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}

          <div className="pt-4">
            <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Utilities
            </p>
            <button
              type="button"
              onClick={() => {
                onSelectView("upload_history");
                setSidebarOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                activeView === "upload_history"
                  ? "bg-[#1e3a5f]/10 font-medium text-[#1e3a5f]"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <History className="size-4 shrink-0" />
              <span className="truncate">Upload History</span>
            </button>
          </div>
        </nav>

        <div className="border-t border-slate-200 p-4">
          <div className="mb-3 flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#1e3a5f]/10 text-xs font-semibold text-[#1e3a5f]">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-900">
                {user.name || user.email}
              </p>
              <p className="truncate text-xs text-slate-500">
                {user.roleName || user.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            <LogOut className="size-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Independent Portal Header + Content */}
      <div className="md:pl-72">
        <header className="sticky top-0 z-20 flex min-h-20 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-5 py-3 backdrop-blur md:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open portal menu"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 md:hidden"
            >
              <Menu className="size-5" />
            </button>
            <div>
              <h1 className="font-display text-lg font-semibold text-slate-900 sm:text-xl">
                JanaVignanam — Office Data Upload Portal
              </h1>
              <p className="text-xs text-slate-500">
                Upload and maintain official MP office records.
              </p>
            </div>
          </div>

          <div className="hidden items-center gap-3 text-right sm:flex">
            <div>
              <p className="text-xs font-medium text-slate-800">
                {user.name || user.email}
              </p>
              <p className="text-[11px] text-slate-500">
                Workspace: {user.workspaceId || "default"}
              </p>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-6xl p-5 md:p-8">{children}</main>
      </div>
    </div>
  );
}
