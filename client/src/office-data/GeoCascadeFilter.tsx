import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, MapPin, RotateCcw, Search } from "lucide-react";
import { officeDataApi } from "./officeDataApi";
import {
  getOrFetchMandals,
  getOrFetchVillages,
  peekCachedMandals,
  peekCachedVillages,
} from "./officeDataCache";
import type {
  GeoFilterValue,
  GeoHierarchyMandal,
  OfficeDataCatalog,
} from "./officeDataTypes";
import { emptyGeoFilter } from "./officeDataTypes";

export const ENTIRE_PC_VALUE = "Entire Parliamentary Constituency";
export const ENTIRE_AC_VALUE = "Entire Assembly Constituency";
export const ALL_VILLAGES_VALUE = "All Villages";

export function validateMandatoryGeoSelection(
  geo: GeoFilterValue,
): string | null {
  const ac = (geo.assemblyConstituency || "").trim();
  if (!ac) {
    return "Please select an assembly constituency.";
  }
  if (ac === ENTIRE_PC_VALUE) {
    return null;
  }
  const mandal = (geo.mandalOrMunicipality || "").trim();
  if (!mandal) {
    return "Please select a mandal or municipality.";
  }
  if (mandal === ENTIRE_AC_VALUE) {
    return null;
  }
  const village = (geo.villageOrGp || geo.wardOrSecretariat || "").trim();
  if (!village) {
    return "Please select a village or applicable geographical scope.";
  }
  return null;
}

interface GeoCascadeFilterProps {
  token?: string;
  geography: OfficeDataCatalog["geography"];
  value: GeoFilterValue;
  onChange: (next: GeoFilterValue) => void;
  /** "select" = upload/manual entry (mandatory explicit selection); "filter" = list/search filter */
  mode?: "select" | "filter";
  compact?: boolean;
  hideHeaderLabel?: boolean;
  showVillage?: boolean;
  required?: boolean;
  validationError?: string | null;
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
  required,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  emptyLabel: string;
  disabled?: boolean;
  disabledPlaceholder?: string;
  required?: boolean;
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
          {required && <span className="ml-0.5 text-destructive">*</span>}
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
        {required && <span className="ml-0.5 text-destructive">*</span>}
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
  token,
  geography,
  value,
  onChange,
  mode = "select",
  compact = false,
  hideHeaderLabel = false,
  showVillage: propsShowVillage = true,
  required,
  validationError,
}: GeoCascadeFilterProps) {
  const isRequired = required ?? mode === "select";
  const fixedLabel =
    geography.fixedScope?.label ||
    "Narasaraopet Parliamentary Constituency, Andhra Pradesh";
  const entireLabel =
    geography.fixedScope?.entireConstituencyLabel || ENTIRE_PC_VALUE;

  const constituencies = useMemo(
    () => geography.constituencies || [],
    [geography.constituencies],
  );

  const normalizeKey = (v: string) =>
    v.trim().toLowerCase().replace(/sattenapalli/g, "sattenapalle");

  const isEntirePcSelected =
    normalizeKey(value.assemblyConstituency) === normalizeKey(entireLabel) ||
    normalizeKey(value.assemblyConstituency) === normalizeKey(ENTIRE_PC_VALUE);

  const selectedAc = isEntirePcSelected
    ? undefined
    : constituencies.find(
        (c) => normalizeKey(c.name) === normalizeKey(value.assemblyConstituency),
      );

  const [lazyMandals, setLazyMandals] = useState<GeoHierarchyMandal[]>([]);
  const [loadingMandals, setLoadingMandals] = useState(false);

  useEffect(() => {
    if (!selectedAc || (selectedAc.mandals?.length || 0) > 0 || !token) {
      setLazyMandals([]);
      setLoadingMandals(false);
      return;
    }
    const cached = peekCachedMandals(token, selectedAc.name);
    if (cached) {
      setLazyMandals(cached);
      setLoadingMandals(false);
      return;
    }
    const acCtrl = new AbortController();
    let cancelled = false;
    setLoadingMandals(true);
    void getOrFetchMandals(token, selectedAc.name, () =>
      officeDataApi.getGeographyMandals(token, selectedAc.name, acCtrl.signal),
    )
      .then((items) => {
        if (!cancelled) setLazyMandals(items);
      })
      .catch(() => {
        if (!cancelled) setLazyMandals([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMandals(false);
      });
    return () => {
      cancelled = true;
      acCtrl.abort();
    };
  }, [selectedAc, token]);

  const mandals = useMemo(() => {
    if (selectedAc) {
      return selectedAc.mandals?.length ? selectedAc.mandals : lazyMandals;
    }
    if (mode === "filter" && !isEntirePcSelected) {
      return constituencies.flatMap((c) => c.mandals || []);
    }
    return [];
  }, [selectedAc, lazyMandals, mode, isEntirePcSelected, constituencies]);

  const isEntireAcSelected =
    normalizeKey(value.mandalOrMunicipality) === normalizeKey(ENTIRE_AC_VALUE);

  const selectedMandal = isEntireAcSelected
    ? undefined
    : mandals.find(
        (m) => normalizeKey(m.name) === normalizeKey(value.mandalOrMunicipality),
      );

  const [lazyVillages, setLazyVillages] = useState<{
    kind: string;
    items: string[];
  } | null>(null);
  const [loadingVillages, setLoadingVillages] = useState(false);

  useEffect(() => {
    const inlineCount =
      (selectedMandal?.wards?.length || 0) +
      (selectedMandal?.villages?.length || 0);
    if (!selectedAc || !selectedMandal || inlineCount > 0 || !token) {
      setLazyVillages(null);
      setLoadingVillages(false);
      return;
    }
    const cached = peekCachedVillages(token, selectedAc.name, selectedMandal.name);
    if (cached) {
      setLazyVillages(cached);
      setLoadingVillages(false);
      return;
    }
    const vilCtrl = new AbortController();
    let cancelled = false;
    setLoadingVillages(true);
    void getOrFetchVillages(token, selectedAc.name, selectedMandal.name, () =>
      officeDataApi.getGeographyVillages(
        token,
        selectedAc.name,
        selectedMandal.name,
        vilCtrl.signal,
      ),
    )
      .then((res) => {
        if (!cancelled) setLazyVillages(res);
      })
      .catch(() => {
        if (!cancelled) setLazyVillages({ kind: "mandal", items: [] });
      })
      .finally(() => {
        if (!cancelled) setLoadingVillages(false);
      });
    return () => {
      cancelled = true;
      vilCtrl.abort();
    };
  }, [selectedAc, selectedMandal, token]);

  const isUrban = Boolean(
    selectedMandal &&
      (selectedMandal.kind === "municipality" ||
        selectedMandal.kind === "nagar_panchayat" ||
        (selectedMandal.wards?.length || 0) > 0 ||
        lazyVillages?.kind === "municipality" ||
        lazyVillages?.kind === "nagar_panchayat"),
  );

  const lowerLevelOptions = useMemo(() => {
    if (!selectedMandal) return [];
    const inlineItems = selectedMandal.wards?.length
      ? selectedMandal.wards
      : selectedMandal.villages || [];
    const items = inlineItems.length > 0 ? inlineItems : lazyVillages?.items || [];
    const mapped = items.map((v) => ({ value: v, label: v }));
    if (mode === "select") {
      return [
        {
          value: ALL_VILLAGES_VALUE,
          label: isUrban
            ? "All Wards within selected Municipality"
            : "All Villages within selected Mandal",
        },
        ...mapped,
      ];
    }
    return mapped;
  }, [selectedMandal, lazyVillages, mode, isUrban]);

  const mandalOptions = useMemo(() => {
    const mapped = mandals.map((m) => ({
      value: m.name,
      label:
        m.kind === "municipality" || m.kind === "nagar_panchayat"
          ? `${m.name}`
          : `${m.name} Mandal`,
    }));
    if (mode === "select" && selectedAc) {
      return [
        { value: ENTIRE_AC_VALUE, label: "Entire Assembly Constituency" },
        ...mapped,
      ];
    }
    return mapped;
  }, [mandals, mode, selectedAc]);

  const hasSelection = Boolean(
    value.assemblyConstituency ||
      value.mandalOrMunicipality ||
      value.villageOrGp,
  );

  const resetCascade = () =>
    onChange({
      ...emptyGeoFilter,
      state: geography.fixedScope?.state || "Andhra Pradesh",
      parliamentaryConstituency:
        geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
      assemblyConstituency: "",
      mandalOrMunicipality: "",
      villageOrGp: "",
      wardOrSecretariat: "",
    });

  return (
    <div
      className={`space-y-2.5 rounded-lg border p-3 ${
        validationError
          ? "border-destructive/60 bg-destructive/5"
          : "border-border bg-muted/20"
      }`}
    >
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
            {isRequired && <span className="ml-0.5 text-destructive">*</span>}
          </label>
          <select
            aria-label="Assembly Constituency"
            value={value.assemblyConstituency}
            onChange={(e) => {
              const nextAc = e.target.value;
              onChange({
                ...emptyGeoFilter,
                state: geography.fixedScope?.state || "Andhra Pradesh",
                parliamentaryConstituency:
                  geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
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
              <>
                <option value="">Select Assembly Constituency</option>
                <option value={ENTIRE_PC_VALUE}>{entireLabel}</option>
              </>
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
          required={isRequired}
          value={value.mandalOrMunicipality}
          options={mandalOptions}
          emptyLabel={
            mode === "select" ? "Select Mandal / Municipality" : "All Mandals"
          }
          disabled={(mode === "select" && !selectedAc) || loadingMandals}
          disabledPlaceholder={
            loadingMandals
              ? "Loading mandals…"
              : isEntirePcSelected
                ? "Covered under Entire Parliamentary Constituency"
                : !value.assemblyConstituency
                  ? "Select Assembly Constituency first"
                  : "Select Mandal / Municipality"
          }
          onChange={(nextMandal) => {
            const match = mandals.find((m) => m.name === nextMandal);
            onChange({
              ...emptyGeoFilter,
              state: geography.fixedScope?.state || "Andhra Pradesh",
              parliamentaryConstituency:
                geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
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
            label="Village / Gram Panchayat / Ward"
            required={isRequired}
            value={value.villageOrGp}
            options={lowerLevelOptions}
            emptyLabel={
              mode === "select"
                ? isUrban
                  ? "Select Ward"
                  : "Select Village / Gram Panchayat"
                : isUrban
                  ? "All Wards"
                  : "All Villages"
            }
            disabled={!selectedMandal || loadingVillages || lowerLevelOptions.length === 0}
            disabledPlaceholder={
              loadingVillages
                ? "Loading locations…"
                : isEntirePcSelected
                  ? "Covered under Entire Parliamentary Constituency"
                  : isEntireAcSelected
                    ? "Covered under Entire Assembly Constituency"
                    : !selectedMandal
                      ? "Select Mandal / Municipality first"
                      : isUrban
                        ? "Select Ward"
                        : "Select Village / Gram Panchayat"
            }
            onChange={(nextVillage) => {
              onChange({
                ...value,
                state: geography.fixedScope?.state || "Andhra Pradesh",
                parliamentaryConstituency:
                  geography.fixedScope?.parliamentaryConstituency || "Narasaraopet",
                villageOrGp: nextVillage,
                wardOrSecretariat: isUrban && nextVillage !== ALL_VILLAGES_VALUE ? nextVillage : "",
              });
            }}
          />
        )}
      </div>

      {validationError && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {validationError}
        </p>
      )}
    </div>
  );
}
