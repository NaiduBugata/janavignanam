import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, MapPin, RotateCcw, Search } from "lucide-react";
import type { GeoFilterValue, OfficeDataCatalog } from "./officeDataTypes";
import { emptyGeoFilter } from "./officeDataTypes";

interface GeoCascadeFilterProps {
  geography: OfficeDataCatalog["geography"];
  value: GeoFilterValue;
  onChange: (next: GeoFilterValue) => void;
  /** "select" = upload/manual entry (AC defaults to Entire Parliamentary Constituency); "filter" = list/search filter (defaults to All Constituencies) */
  mode?: "select" | "filter";
  compact?: boolean;
  hideHeaderLabel?: boolean;
  showVillage?: boolean;
}

const selectCls =
  "h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/25 disabled:cursor-not-allowed disabled:bg-muted/40 disabled:text-muted-foreground disabled:opacity-60";

function SearchableOptionSelect({
  label,
  value,
  options,
  emptyLabel,
  disabled,
  disabledPlaceholder,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  emptyLabel: string;
  disabled?: boolean;
  disabledPlaceholder?: string;
  onChange: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  // For concise lists (<= 12 options), keep a clean native dark select
  if (options.length <= 12) {
    return (
      <div>
        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
          {label}
        </label>
        <select
          aria-label={label}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={selectCls}
        >
          <option value="">{disabled && disabledPlaceholder ? disabledPlaceholder : emptyLabel}</option>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  const filtered = options.filter((o) =>
    !search.trim()
      ? true
      : o.label.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const activeOption = options.find((o) => o.value === value);

  return (
    <div ref={containerRef} className="relative">
      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
        {label}
      </label>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!disabled) {
            setSearch("");
            setOpen((prev) => !prev);
          }
        }}
        className={`${selectCls} flex items-center justify-between gap-2 text-left`}
      >
        <span className="truncate">
          {disabled && disabledPlaceholder
            ? disabledPlaceholder
            : activeOption
              ? activeOption.label
              : emptyLabel}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-2.5 py-1.5">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${label.toLowerCase()}…`}
              className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-56 overflow-y-auto py-1">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className={`flex w-full items-center px-3 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground ${
                !value ? "bg-primary/15 font-medium text-primary" : ""
              }`}
            >
              {emptyLabel}
            </button>
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-muted-foreground">
                No matching locations
              </p>
            ) : (
              filtered.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center px-3 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground ${
                    opt.value === value
                      ? "bg-primary/15 font-medium text-primary"
                      : ""
                  }`}
                >
                  {opt.label}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function GeoCascadeFilter({
  geography,
  value,
  onChange,
  mode = "select",
  compact = false,
  hideHeaderLabel = false,
  showVillage: propsShowVillage = true,
}: GeoCascadeFilterProps) {
  const fixedLabel =
    geography.fixedScope?.label ||
    "Narasaraopet Parliamentary Constituency, Andhra Pradesh";
  const entireLabel =
    geography.fixedScope?.entireConstituencyLabel ||
    "Entire Parliamentary Constituency";

  const constituencies = useMemo(
    () => geography.constituencies || [],
    [geography.constituencies],
  );

  const normalizeKey = (v: string) =>
    v.trim().toLowerCase().replace(/sattenapalli/g, "sattenapalle");

  const selectedAc = constituencies.find(
    (c) => normalizeKey(c.name) === normalizeKey(value.assemblyConstituency),
  );

  const mandals = useMemo(() => {
    if (selectedAc) return selectedAc.mandals;
    if (mode === "filter") return constituencies.flatMap((c) => c.mandals);
    return [];
  }, [selectedAc, mode, constituencies]);

  const selectedMandal = mandals.find(
    (m) => normalizeKey(m.name) === normalizeKey(value.mandalOrMunicipality),
  );

  const lowerLevelOptions = useMemo(() => {
    if (!selectedMandal) return [];
    const items = selectedMandal.wards?.length
      ? selectedMandal.wards
      : selectedMandal.villages || [];
    return items.map((v) => ({ value: v, label: v }));
  }, [selectedMandal]);

  const isUrban = Boolean(
    selectedMandal &&
      (selectedMandal.kind === "municipality" ||
        selectedMandal.kind === "nagar_panchayat" ||
        selectedMandal.wards?.length),
  );

  const mandalOptions = useMemo(
    () =>
      mandals.map((m) => ({
        value: m.name,
        label:
          m.kind === "municipality" || m.kind === "nagar_panchayat"
            ? `${m.name}`
            : `${m.name} Mandal`,
      })),
    [mandals],
  );

  const hasSelection = Boolean(
    value.assemblyConstituency ||
      value.mandalOrMunicipality ||
      value.villageOrGp,
  );

  const resetCascade = () =>
    onChange({
      ...emptyGeoFilter,
      assemblyConstituency: "",
      mandalOrMunicipality: "",
      villageOrGp: "",
      wardOrSecretariat: "",
    });

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
      {!hideHeaderLabel && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPin className="size-3.5 text-primary" />
            <span className="font-medium text-foreground/90">{fixedLabel}</span>
          </div>
          {hasSelection && (
            <button
              type="button"
              onClick={resetCascade}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <RotateCcw className="size-3" />
              Reset Location
            </button>
          )}
        </div>
      )}

      <div
        className={`grid gap-2.5 ${
          compact
            ? propsShowVillage
              ? "sm:grid-cols-3"
              : "sm:grid-cols-2"
            : propsShowVillage
              ? "md:grid-cols-3"
              : "md:grid-cols-2"
        }`}
      >
        {/* 1. Assembly Constituency */}
        <div>
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            Assembly Constituency
          </label>
          <select
            aria-label="Assembly Constituency"
            value={value.assemblyConstituency}
            onChange={(e) => {
              const nextAc = e.target.value;
              onChange({
                ...emptyGeoFilter,
                assemblyConstituency: nextAc,
                mandalOrMunicipality: "",
                villageOrGp: "",
                wardOrSecretariat: "",
              });
            }}
            className={selectCls}
          >
            {mode === "filter" ? (
              <>
                <option value="">All Constituencies</option>
                <option value={entireLabel}>{entireLabel}</option>
              </>
            ) : (
              <option value="">{entireLabel}</option>
            )}
            {constituencies.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {/* 2. Mandal / Municipality */}
        <SearchableOptionSelect
          label="Mandal / Municipality"
          value={value.mandalOrMunicipality}
          options={mandalOptions}
          emptyLabel="All Mandals"
          disabled={mode === "select" && !selectedAc}
          disabledPlaceholder={
            !value.assemblyConstituency || value.assemblyConstituency === entireLabel
              ? "Select Assembly first"
              : "All Mandals"
          }
          onChange={(nextMandal) => {
            const match = mandals.find((m) => m.name === nextMandal);
            onChange({
              ...emptyGeoFilter,
              assemblyConstituency:
                value.assemblyConstituency || match?.constituency || "",
              mandalOrMunicipality: nextMandal,
              villageOrGp: "",
              wardOrSecretariat: "",
            });
          }}
        />

        {/* 3. Village / Gram Panchayat / Ward */}
        {propsShowVillage && (
          <SearchableOptionSelect
            label={isUrban ? "Ward" : "Village / Gram Panchayat"}
            value={value.villageOrGp}
            options={lowerLevelOptions}
            emptyLabel={isUrban ? "All Wards" : "All Villages"}
            disabled={!selectedMandal || lowerLevelOptions.length === 0}
            disabledPlaceholder={
              !selectedMandal
                ? "Select Mandal / Municipality first"
                : isUrban
                  ? "All Wards"
                  : "All Villages"
            }
            onChange={(nextVillage) => {
              onChange({
                ...value,
                villageOrGp: nextVillage,
                wardOrSecretariat: isUrban ? nextVillage : "",
              });
            }}
          />
        )}
      </div>
    </div>
  );
}
