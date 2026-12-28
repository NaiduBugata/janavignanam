import { useMemo, useState } from "react";
import { Info, MapPin } from "lucide-react";
import type { IamLocationHierarchy, LocationScope, LocationScopeMode } from "./iamTypes";

const SCOPE_MODES: Array<{
  id: LocationScopeMode;
  label: string;
  description: string;
}> = [
  {
    id: "workspace",
    label: "Entire Workspace",
    description: "Access across all constituencies, mandals, and villages in this MP workspace.",
  },
  {
    id: "constituencies",
    label: "Selected Constituencies",
    description: "Includes all mandals and villages inside the selected assembly constituencies.",
  },
  {
    id: "mandals",
    label: "Selected Mandals",
    description: "Includes villages within the selected mandals only; does not expose the rest of a constituency.",
  },
  {
    id: "villages",
    label: "Selected Villages / Wards",
    description: "Restricted strictly to selected villages or wards only; does not expose parent mandals.",
  },
];

export function LocationScopeSelector({
  hierarchy,
  value,
  onChange,
  disabled = false,
}: {
  hierarchy: IamLocationHierarchy;
  value: LocationScope;
  onChange: (next: LocationScope) => void;
  disabled?: boolean;
}) {
  const [activeConstituency, setActiveConstituency] = useState<string>(
    () => value.constituencies[0] || hierarchy.constituencies[0] || "",
  );
  const [activeMandal, setActiveMandal] = useState<string>(() => {
    const firstAc = value.constituencies[0] || hierarchy.constituencies[0] || "";
    return value.mandals[0] || hierarchy.mandalsByConstituency[firstAc]?.[0] || "";
  });

  const findParentConstituenciesForMandals = (mandals: string[]): string[] => {
    const out = new Set<string>();
    for (const [ac, mList] of Object.entries(hierarchy.mandalsByConstituency)) {
      if (mandals.some((m) => mList.includes(m))) {
        out.add(ac);
      }
    }
    return [...out];
  };

  const findParentMandalsForVillages = (villages: string[]): string[] => {
    const out = new Set<string>();
    if (activeMandal) {
      const activeV = hierarchy.villagesByMandal[activeMandal] || [];
      if (villages.some((v) => activeV.includes(v))) {
        out.add(activeMandal);
      }
    }
    for (const v of villages) {
      const alreadyCovered = [...out].some((m) =>
        (hierarchy.villagesByMandal[m] || []).includes(v),
      );
      if (alreadyCovered) continue;
      for (const [m, vList] of Object.entries(hierarchy.villagesByMandal)) {
        if (vList.includes(v)) {
          out.add(m);
          break;
        }
      }
    }
    return [...out];
  };

  const availableMandals = useMemo(() => {
    return hierarchy.mandalsByConstituency[activeConstituency] || [];
  }, [hierarchy, activeConstituency]);

  const availableVillages = useMemo(() => {
    if (activeMandal) {
      return hierarchy.villagesByMandal[activeMandal] || [];
    }
    return [];
  }, [hierarchy, activeMandal]);

  const setMode = (mode: LocationScopeMode) => {
    if (disabled) return;
    if (mode === "workspace") {
      onChange({
        mode: "workspace",
        constituencies: [],
        mandals: [],
        villages: [],
      });
      return;
    }
    if (mode === "constituencies") {
      onChange({
        mode: "constituencies",
        constituencies: [...new Set(value.constituencies)],
        mandals: [],
        villages: [],
      });
      return;
    }
    if (mode === "mandals") {
      const validMandals = [...new Set(value.mandals)].filter((m) =>
        Object.values(hierarchy.mandalsByConstituency).some((list) =>
          list.includes(m),
        ),
      );
      onChange({
        mode: "mandals",
        constituencies: findParentConstituenciesForMandals(validMandals),
        mandals: validMandals,
        villages: [],
      });
      return;
    }
    const validVillages = [...new Set(value.villages)].filter((v) =>
      Object.values(hierarchy.villagesByMandal).some((list) =>
        list.includes(v),
      ),
    );
    const derivedMandals = findParentMandalsForVillages(validVillages);
    onChange({
      mode: "villages",
      constituencies: findParentConstituenciesForMandals(derivedMandals),
      mandals: derivedMandals,
      villages: validVillages,
    });
  };

  const toggleItem = (
    field: "constituencies" | "mandals" | "villages",
    item: string,
  ) => {
    if (disabled) return;
    const current = value[field] || [];
    const exists = current.includes(item);
    const nextList = exists
      ? current.filter((x) => x !== item)
      : [...new Set([...current, item])];

    if (field === "constituencies") {
      const allowedMandals = new Set(
        nextList.flatMap((c) => hierarchy.mandalsByConstituency[c] || []),
      );
      const nextMandals = (value.mandals || []).filter((m) =>
        allowedMandals.has(m),
      );
      const allowedVillages = new Set(
        nextMandals.flatMap((m) => hierarchy.villagesByMandal[m] || []),
      );
      const nextVillages = (value.villages || []).filter((v) =>
        allowedVillages.has(v),
      );
      onChange({
        ...value,
        constituencies: nextList,
        mandals: value.mode === "constituencies" ? [] : nextMandals,
        villages: value.mode === "villages" ? nextVillages : [],
      });
      return;
    }

    if (field === "mandals") {
      const parentConstituencies = findParentConstituenciesForMandals(nextList);
      const allowedVillages = new Set(
        nextList.flatMap((m) => hierarchy.villagesByMandal[m] || []),
      );
      const nextVillages = (value.villages || []).filter((v) =>
        allowedVillages.has(v),
      );
      onChange({
        ...value,
        constituencies: parentConstituencies,
        mandals: nextList,
        villages: value.mode === "villages" ? nextVillages : [],
      });
      return;
    }

    const parentMandals = findParentMandalsForVillages(nextList);
    const parentConstituencies = findParentConstituenciesForMandals(parentMandals);
    onChange({
      ...value,
      constituencies: parentConstituencies,
      mandals: parentMandals,
      villages: nextList,
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-2.5 sm:grid-cols-2">
        {SCOPE_MODES.map((m) => {
          const selected = value.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={disabled}
              onClick={() => setMode(m.id)}
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                selected
                  ? "border-primary bg-primary/10 text-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted/40"
              } disabled:opacity-50`}
            >
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <MapPin className="size-4 text-primary" />
                {m.label}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{m.description}</p>
            </button>
          );
        })}
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-border/80 bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          Geographical inheritance is strict: selecting one village never grants access
          to its parent mandal, and selecting one mandal never grants access to the entire
          constituency. Records with missing location data remain hidden from scoped staff.
        </span>
      </div>

      {value.mode !== "workspace" ? (
        <div className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-3">
          {/* Column 1: Assembly Constituencies */}
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              1. Assembly Constituencies ({value.constituencies.length} selected)
            </p>
            <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
              {hierarchy.constituencies.map((ac) => {
                const checked = value.constituencies.includes(ac);
                const focused = activeConstituency === ac;
                return (
                  <div
                    key={ac}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                      focused ? "border-primary/60 bg-primary/5" : "border-border/60"
                    }`}
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-2">
                      {value.mode === "constituencies" ? (
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked}
                          onChange={() => toggleItem("constituencies", ac)}
                          className="accent-primary"
                        />
                      ) : null}
                      <span
                        onClick={() => {
                          setActiveConstituency(ac);
                          const firstM = hierarchy.mandalsByConstituency[ac]?.[0] || "";
                          setActiveMandal(firstM);
                        }}
                        className="flex-1 font-medium text-foreground"
                      >
                        {ac}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveConstituency(ac);
                        const firstM = hierarchy.mandalsByConstituency[ac]?.[0] || "";
                        setActiveMandal(firstM);
                      }}
                      className="text-[11px] text-primary hover:underline"
                    >
                      Browse
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Column 2: Mandals */}
          <div className={value.mode === "constituencies" ? "opacity-50" : ""}>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              2. Mandals ({activeConstituency || "Select constituency"})
            </p>
            {value.mode === "constituencies" ? (
              <p className="text-xs text-muted-foreground">
                Constituency scope includes all child mandals automatically.
              </p>
            ) : (
              <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                {availableMandals.length ? (
                  [...new Set(availableMandals)].map((m) => {
                    const checked = value.mandals.includes(m);
                    const focused = activeMandal === m;
                    return (
                      <div
                        key={m}
                        className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                          focused ? "border-primary/60 bg-primary/5" : "border-border/60"
                        }`}
                      >
                        <label className="flex flex-1 cursor-pointer items-center gap-2">
                          {value.mode === "mandals" ? (
                            <input
                              type="checkbox"
                              disabled={disabled}
                              checked={checked}
                              onChange={() => toggleItem("mandals", m)}
                              className="accent-primary"
                            />
                          ) : null}
                          <span
                            onClick={() => setActiveMandal(m)}
                            className="flex-1 text-foreground"
                          >
                            {m}
                          </span>
                        </label>
                        {value.mode === "villages" ? (
                          <button
                            type="button"
                            onClick={() => setActiveMandal(m)}
                            className="text-[11px] text-primary hover:underline"
                          >
                            Villages
                          </button>
                        ) : null}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-muted-foreground">No mandals found.</p>
                )}
              </div>
            )}
          </div>

          {/* Column 3: Villages / Wards */}
          <div className={value.mode !== "villages" ? "opacity-50" : ""}>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              3. Villages / Wards ({activeMandal || "Select mandal"})
            </p>
            {value.mode !== "villages" ? (
              <p className="text-xs text-muted-foreground">
                Switch mode to Selected Villages / Wards to restrict access to individual villages.
              </p>
            ) : (
              <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                {availableVillages.length ? (
                  availableVillages.map((v) => {
                    const checked = value.villages.includes(v);
                    return (
                      <label
                        key={v}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs"
                      >
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked}
                          onChange={() => toggleItem("villages", v)}
                          className="accent-primary"
                        />
                        <span className="text-foreground">{v}</span>
                      </label>
                    );
                  })
                ) : (
                  <p className="text-xs text-muted-foreground">No villages in this mandal.</p>
                )}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
