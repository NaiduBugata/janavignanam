import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ShieldAlert, X } from "lucide-react";
import { iamApi } from "./iamApi";
import type {
  CreateIamUserInput,
  DepartmentScope,
  EmailDeliverySummary,
  IamLocationHierarchy,
  IamModuleDef,
  IamRoleItem,
  IamUserProfile,
  LocationScope,
  RecordOwnershipScope,
  WhatsAppDeliverySummary,
} from "./iamTypes";
import { LocationScopeSelector } from "./LocationScopeSelector";
import { PermissionMatrix } from "./PermissionMatrix";
import {
  formatLocationSummary,
  isSensitivePerm,
  normalizeWhatsAppInput,
} from "./permissions";

const STEPS = [
  "A. Personal Details",
  "B. Role Assignment",
  "C. Module Permissions",
  "D. Location & Dept Scope",
  "E. Account Access",
  "F. Review & Create",
];

export function CreateUserModal({
  token,
  roles,
  modules,
  hierarchy,
  departments,
  onClose,
  onCreated,
}: {
  token: string;
  roles: IamRoleItem[];
  modules: IamModuleDef[];
  hierarchy: IamLocationHierarchy;
  departments: string[];
  onClose: () => void;
  onCreated: (result: {
    user: IamUserProfile;
    whatsappDelivery?: WhatsAppDeliverySummary;
    emailDelivery?: EmailDeliverySummary;
  }) => void;
}) {
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [idempotencyKey] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `req_${Date.now()}_${Math.random().toString(36).slice(2)}`,
  );

  // Section A
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [mobile, setMobile] = useState("");
  const [designation, setDesignation] = useState("");
  const [department, setDepartment] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [status, setStatus] = useState<"active" | "inactive">("active");

  // Section B
  const assignableRoles = useMemo(
    () => roles.filter((r) => r.id !== "superadmin" && r.isActive),
    [roles],
  );
  const [role, setRole] = useState<string>(() => {
    const pa = assignableRoles.find((r) => r.id === "pa");
    return pa ? pa.id : assignableRoles[0]?.id || "viewer";
  });

  // Section C
  const [grants, setGrants] = useState<string[]>([]);
  const [denials, setDenials] = useState<string[]>([]);

  // Section D
  const [locationScope, setLocationScope] = useState<LocationScope>({
    mode: "workspace",
    constituencies: [],
    mandals: [],
    villages: [],
  });
  const [departmentScope, setDepartmentScope] = useState<DepartmentScope>({
    mode: "all",
    departments: [],
  });
  const [recordScope, setRecordScope] = useState<RecordOwnershipScope>("all");

  // Section E
  const [accessExpiresAt, setAccessExpiresAt] = useState("");

  const selectedRole = assignableRoles.find((r) => r.id === role);
  const rolePermissions = useMemo(
    () => selectedRole?.permissions || [],
    [selectedRole],
  );

  // Deduplicate redundant grants that are already inherited when switching base roles
  useEffect(() => {
    const roleSet = new Set(rolePermissions);
    setGrants((curr) => {
      const filtered = curr.filter((p) => !roleSet.has(p));
      return filtered.length === curr.length ? curr : filtered;
    });
  }, [rolePermissions]);

  const effectivePermissions = useMemo(() => {
    const deny = new Set(denials);
    const out = new Set<string>();
    for (const p of rolePermissions) if (!deny.has(p)) out.add(p);
    for (const p of grants) if (!deny.has(p)) out.add(p);
    return [...out];
  }, [rolePermissions, grants, denials]);

  const sensitivePermissions = useMemo(
    () => effectivePermissions.filter(isSensitivePerm),
    [effectivePermissions],
  );

  const validateCurrentStep = (): boolean => {
    setError("");
    if (step === 0) {
      if (name.trim().length < 2) {
        setError("Full name must be at least 2 characters.");
        return false;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError("Please enter a valid email address.");
        return false;
      }
      const waCheck = normalizeWhatsAppInput(whatsappNumber);
      if (!waCheck.valid) {
        setError(waCheck.error || "Please enter a valid WhatsApp Mobile Number.");
        return false;
      }
      if (!whatsappConsent) {
        setError(
          "Please confirm that the staff member owns this WhatsApp number and consents to onboarding messages.",
        );
        return false;
      }
    }
    if (step === 3 && locationScope.mode !== "workspace") {
      if (
        locationScope.mode === "constituencies" &&
        locationScope.constituencies.length === 0
      ) {
        setError("Select at least one constituency or use Entire Workspace.");
        return false;
      }
      if (locationScope.mode === "mandals" && locationScope.mandals.length === 0) {
        setError("Select at least one mandal or switch scope mode.");
        return false;
      }
      if (locationScope.mode === "villages" && locationScope.villages.length === 0) {
        setError("Select at least one village or switch scope mode.");
        return false;
      }
    }
    return true;
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (
      sensitivePermissions.length > 0 &&
      !window.confirm(
        `This new account includes sensitive permission(s): ${sensitivePermissions.join(", ")}. Confirm creation?`,
      )
    ) {
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const waCheck = normalizeWhatsAppInput(whatsappNumber);
      if (!waCheck.valid) {
        setError(waCheck.error || "Valid WhatsApp Mobile Number is required.");
        setSubmitting(false);
        return;
      }
      const payload: CreateIamUserInput = {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        whatsappNumber: waCheck.e164Digits,
        whatsappOwnershipConfirmed: whatsappConsent,
        deliveryChannel: "whatsapp",
        mobile: mobile.trim() || waCheck.e164Digits,
        designation: designation.trim() || undefined,
        department: department.trim() || undefined,
        employeeId: employeeId.trim() || undefined,
        role,
        status,
        idempotencyKey,
        accessExpiresAt: accessExpiresAt
          ? new Date(`${accessExpiresAt}T23:59:59+05:30`).toISOString()
          : null,
        permissionGrants: grants,
        permissionDenials: denials,
        locationScope,
        departmentScope,
        recordScope,
      };
      const result = await iamApi.createUser(token, payload);
      onCreated(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create user.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border bg-card shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b px-6 py-4">
          <div>
            <h2 className="font-display text-xl font-semibold">Create Workspace User</h2>
            <p className="text-xs text-muted-foreground">
              {STEPS[step]} (Step {step + 1} of {STEPS.length})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Stepper pills */}
        <div className="flex gap-1.5 overflow-x-auto border-b bg-muted/20 px-6 py-2.5 text-[11px]">
          {STEPS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                if (idx <= step || validateCurrentStep()) setStep(idx);
              }}
              className={`shrink-0 rounded-full px-3 py-1 font-medium transition-colors ${
                idx === step
                  ? "bg-primary text-primary-foreground"
                  : idx < step
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {error ? (
            <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive">
              {error}
            </div>
          ) : null}

          {step === 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  placeholder="e.g., Srinivasa Rao"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  placeholder="staff@example.com"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  WhatsApp Mobile Number *
                </label>
                <input
                  type="tel"
                  required
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappNumber(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  placeholder="+91 9876543210 (defaults to +91)"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Normalized for Meta Cloud API (+91 default for 10-digit Indian numbers; include +country code for international).
                </p>
              </div>
              <div className="sm:col-span-2">
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={whatsappConsent}
                    onChange={(e) => setWhatsappConsent(e.target.checked)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    I confirm the intended staff member owns this WhatsApp number and has
                    consented to receive single-use account onboarding messages via WhatsApp.
                  </span>
                </label>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Alternate Phone (Optional)
                </label>
                <input
                  type="text"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  placeholder="Optional alternate phone"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Designation
                </label>
                <input
                  type="text"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  placeholder="e.g., Personal Assistant"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Department
                </label>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                >
                  <option value="">Not restricted / Office-wide</option>
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Employee / Staff Reference ID (Optional)
                </label>
                <input
                  type="text"
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  placeholder="e.g., MP-PA-02"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Account Status
                </label>
                <select
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as "active" | "inactive")
                  }
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Select a starting role preset or custom role. Multiple Personal Assistants
                and multiple staff with the same role are supported.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {assignableRoles.map((r) => {
                  const active = role === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setRole(r.id);
                        setGrants([]);
                        setDenials([]);
                      }}
                      className={`rounded-xl border p-4 text-left transition-colors ${
                        active
                          ? "border-primary bg-primary/10"
                          : "bg-background hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <p className="font-medium text-foreground">{r.name}</p>
                        <span className="rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {r.permissions.length} perms
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {r.description || "Custom role"}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Customize permissions individually over the <strong>{selectedRole?.name}</strong>{" "}
                preset. Explicit denials always override role defaults.
              </p>
              <PermissionMatrix
                modules={modules}
                rolePermissions={rolePermissions}
                grants={grants}
                denials={denials}
                onChange={(next) => {
                  setGrants(next.permissionGrants);
                  setDenials(next.permissionDenials);
                }}
              />
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6">
              <div>
                <h3 className="mb-2 font-display text-base font-semibold">
                  Geographical Access Scope
                </h3>
                <LocationScopeSelector
                  hierarchy={hierarchy}
                  value={locationScope}
                  onChange={setLocationScope}
                />
              </div>

              <div className="grid gap-4 rounded-xl border bg-background/50 p-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Department Restriction
                  </p>
                  <div className="mb-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDepartmentScope({ mode: "all", departments: [] })
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs ${
                        departmentScope.mode === "all"
                          ? "border-primary bg-primary/10 text-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      All Departments
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDepartmentScope((d) => ({ ...d, mode: "selected" }))
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs ${
                        departmentScope.mode === "selected"
                          ? "border-primary bg-primary/10 text-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      Selected Only
                    </button>
                  </div>
                  {departmentScope.mode === "selected" ? (
                    <div className="flex flex-wrap gap-1.5">
                      {departments.map((d) => {
                        const checked = departmentScope.departments.includes(d);
                        return (
                          <label
                            key={d}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-1 text-xs ${
                              checked
                                ? "border-primary bg-primary/10 text-foreground"
                                : "text-muted-foreground"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setDepartmentScope((prev) => ({
                                  ...prev,
                                  departments: prev.departments.includes(d)
                                    ? prev.departments.filter((x) => x !== d)
                                    : [...prev.departments, d],
                                }))
                              }
                              className="accent-primary"
                            />
                            {d}
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Record Ownership Scope
                  </p>
                  <select
                    value={recordScope}
                    onChange={(e) =>
                      setRecordScope(e.target.value as RecordOwnershipScope)
                    }
                    className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  >
                    <option value="all">All records in authorized location/department</option>
                    <option value="assigned">Records assigned to or created by this user</option>
                    <option value="own">Records created by this user only</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="rounded-xl border border-primary/30 bg-primary/10 p-4 text-xs text-foreground">
                <p className="font-semibold text-primary">
                  Direct WhatsApp Account Onboarding (Single-Use Activation)
                </p>
                <p className="mt-1 text-muted-foreground">
                  When you click Create User, the server will generate a
                  cryptographically secure, single-use 24-hour activation link (storing
                  only its SHA-256 hash) and automatically send it via Meta WhatsApp
                  Cloud API to{" "}
                  <strong>{whatsappNumber.trim() || "the registered WhatsApp number"}</strong>.
                  The user must activate their account and set a permanent password
                  before accessing any dashboard module.
                </p>
              </div>

              <div className="max-w-xs">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Access Expiry Date (Optional)
                </label>
                <input
                  type="date"
                  value={accessExpiresAt}
                  onChange={(e) => setAccessExpiresAt(e.target.value)}
                  className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Account automatically loses API & dashboard access after this date.
                </p>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div className="grid gap-4 rounded-xl border bg-background/60 p-4 text-xs sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground">Full Name</p>
                  <p className="font-medium text-foreground">{name}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Email Address</p>
                  <p className="font-medium text-foreground">{email.trim().toLowerCase()}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Assigned Role</p>
                  <p className="font-medium text-foreground">
                    {selectedRole?.name || role}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Onboarding & Security</p>
                  <p className="font-medium text-foreground">
                    Single-use 24h activation link sent via WhatsApp ({status}, mandatory
                    password setup before dashboard access)
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Location Scope</p>
                  <p className="font-medium text-foreground">
                    {formatLocationSummary(locationScope)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Access Expiry</p>
                  <p className="font-medium text-foreground">
                    {accessExpiresAt || "No expiry"}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border bg-background/60 p-4 text-xs">
                <p className="font-semibold text-foreground">
                  Effective Permissions ({effectivePermissions.length})
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {effectivePermissions.map((p) => (
                    <span
                      key={p}
                      className={`rounded px-2 py-0.5 text-[11px] ${
                        isSensitivePerm(p)
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-muted text-foreground"
                      }`}
                    >
                      {p}
                    </span>
                  ))}
                </div>
              </div>

              {sensitivePermissions.length > 0 ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-400" />
                  <div>
                    <p className="font-semibold">Sensitive Permissions Included</p>
                    <p className="mt-0.5 text-amber-200/80">
                      Review before confirming: {sensitivePermissions.join(", ")}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border px-4 text-xs font-medium hover:bg-muted"
          >
            Cancel
          </button>
          <div className="flex items-center gap-2">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="inline-flex h-9 items-center gap-1 rounded-lg border px-4 text-xs font-medium hover:bg-muted"
              >
                <ChevronLeft className="size-3.5" />
                Back
              </button>
            ) : null}
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => {
                  if (validateCurrentStep()) setStep((s) => s + 1);
                }}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                Next
                <ChevronRight className="size-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                <Check className="size-3.5" />
                {submitting ? "Creating User…" : "Create User"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
