import { useMemo, useState } from "react";
import { Info, MapPin, X } from "lucide-react";
import type { IamLocationHierarchy, LocationScope, LocationScopeMode } from "./iamTypes";
import {
  createEmptyLocationHierarchy,
  normalizeLocationHierarchy,
  normalizeSavedLocationScope,
} from "./locationHierarchy";

const SCOPE_MODES: Array<{
  id: LocationScopeMode;
  label: string;
  description: string;
}> = [
  {
    id: "workspace",
    label: "Entire Workspace",
    description:
      "Access across all constituencies, mandals, and villages in this MP workspace.",
  },
  {
    id: "constituencies",
    label: "Selected Constituencies",
    description:
      "Includes all mandals and villages inside the selected assembly constituencies.",
  },
  {
    id: "mandals",
    label: "Selected Mandals",
    description:
      "Includes villages within the selected mandals only; does not expose the rest of a constituency.",
  },
  {
    id: "villages",
    label: "Selected Villages / Wards",
    description:
      "Restricted strictly to selected villages or wards only; does not expose parent mandals.",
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
  // Defensive boundary normalization ensures structured API objects never render directly
  const normalizedHierarchy = useMemo(() => {
    try {
      return normalizeLocationHierarchy(hierarchy);
    } catch {
      return createEmptyLocationHierarchy();
    }
  }, [hierarchy]);

  const safeValue = useMemo(() => normalizeSavedLocationScope(value), [value]);

  const [selectedAcState, setSelectedAcState] = useState<string>(
    () =>
      safeValue.constituencies[0] ||
      normalizedHierarchy.constituencyNodes[0]?.name ||
      "",
  );
  const [selectedMandalState, setSelectedMandalState] = useState<string>(() => {
    const firstAc =
      safeValue.constituencies[0] ||
      normalizedHierarchy.constituencyNodes[0]?.name ||
      "";
    return (
      safeValue.mandals[0] ||
      normalizedHierarchy.mandalsByConstituency[firstAc]?.[0] ||
      ""
    );
  });

  const activeConstituency = useMemo(() => {
    if (
      normalizedHierarchy.constituencyNodes.some(
        (c) => c.name === selectedAcState,
      )
    ) {
      return selectedAcState;
    }
    return (
      safeValue.constituencies.find((c) =>
        normalizedHierarchy.constituencies.includes(c),
      ) ||
      normalizedHierarchy.constituencyNodes[0]?.name ||
      ""
    );
  }, [normalizedHierarchy, selectedAcState, safeValue.constituencies]);

  const activeAcNode = useMemo(
    () =>
      normalizedHierarchy.constituencyNodes.find(
        (c) => c.name === activeConstituency,
      ) || null,
    [normalizedHierarchy, activeConstituency],
  );

  const availableMandalNodes = useMemo(
    () => activeAcNode?.mandals || [],
    [activeAcNode],
  );

  const activeMandal = useMemo(() => {
    if (availableMandalNodes.some((m) => m.name === selectedMandalState)) {
      return selectedMandalState;
    }
    return (
      safeValue.mandals.find((m) =>
        availableMandalNodes.some((node) => node.name === m),
      ) ||
      availableMandalNodes[0]?.name ||
      ""
    );
  }, [availableMandalNodes, selectedMandalState, safeValue.mandals]);

  const availableVillages = useMemo(() => {
    if (!activeMandal) return [];
    const nodeMatch = availableMandalNodes.find((m) => m.name === activeMandal);
    if (nodeMatch) return nodeMatch.villages;
    return normalizedHierarchy.villagesByMandal[activeMandal] || [];
  }, [availableMandalNodes, activeMandal, normalizedHierarchy]);

  const findParentConstituenciesForMandals = (mandals: string[]): string[] => {
    const out = new Set<string>();
    for (const [ac, mList] of Object.entries(
      normalizedHierarchy.mandalsByConstituency,
    )) {
      if (mandals.some((m) => mList.includes(m))) {
        out.add(ac);
      }
    }
    return [...out];
  };

  const findParentMandalsForVillages = (villages: string[]): string[] => {
    const out = new Set<string>();
    if (activeMandal) {
      const activeV = normalizedHierarchy.villagesByMandal[activeMandal] || [];
      if (villages.some((v) => activeV.includes(v))) {
        out.add(activeMandal);
      }
    }
    for (const v of villages) {
      const alreadyCovered = [...out].some((m) =>
        (normalizedHierarchy.villagesByMandal[m] || []).includes(v),
      );
      if (alreadyCovered) continue;
      for (const [m, vList] of Object.entries(
        normalizedHierarchy.villagesByMandal,
      )) {
        if (vList.includes(v)) {
          out.add(m);
          break;
        }
      }
    }
    return [...out];
  };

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
      const validAc = safeValue.constituencies.filter((c) =>
        normalizedHierarchy.constituencies.includes(c),
      );
      onChange({
        mode: "constituencies",
        constituencies: validAc,
        mandals: [],
        villages: [],
      });
      return;
    }
    if (mode === "mandals") {
      const validMandals = safeValue.mandals.filter((m) =>
        Object.values(normalizedHierarchy.mandalsByConstituency).some((list) =>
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
    const validVillages = safeValue.villages.filter((v) =>
      Object.values(normalizedHierarchy.villagesByMandal).some((list) =>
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
    if (disabled || !item) return;
    const current = safeValue[field] || [];
    const exists = current.includes(item);
    const nextList = exists
      ? current.filter((x) => x !== item)
      : [...new Set([...current, item])];

    if (field === "constituencies") {
      const allowedMandals = new Set(
        nextList.flatMap(
          (c) => normalizedHierarchy.mandalsByConstituency[c] || [],
        ),
      );
      const nextMandals = (safeValue.mandals || []).filter((m) =>
        allowedMandals.has(m),
      );
      const allowedVillages = new Set(
        nextMandals.flatMap(
          (m) => normalizedHierarchy.villagesByMandal[m] || [],
        ),
      );
      const nextVillages = (safeValue.villages || []).filter((v) =>
        allowedVillages.has(v),
      );
      onChange({
        ...safeValue,
        constituencies: nextList,
        mandals: safeValue.mode === "constituencies" ? [] : nextMandals,
        villages: safeValue.mode === "villages" ? nextVillages : [],
      });
      return;
    }

    if (field === "mandals") {
      const parentConstituencies = findParentConstituenciesForMandals(nextList);
      const allowedVillages = new Set(
        nextList.flatMap((m) => normalizedHierarchy.villagesByMandal[m] || []),
      );
      const nextVillages = (safeValue.villages || []).filter((v) =>
        allowedVillages.has(v),
      );
      onChange({
        ...safeValue,
        constituencies: parentConstituencies,
        mandals: nextList,
        villages: safeValue.mode === "villages" ? nextVillages : [],
      });
      return;
    }

    const parentMandals = findParentMandalsForVillages(nextList);
    const parentConstituencies =
      findParentConstituenciesForMandals(parentMandals);
    onChange({
      ...safeValue,
      constituencies: parentConstituencies,
      mandals: parentMandals,
      villages: nextList,
    });
  };

  const focusConstituency = (acName: string) => {
    setSelectedAcState(acName);
    const firstM = normalizedHierarchy.mandalsByConstituency[acName]?.[0] || "";
    setSelectedMandalState(firstM);
  };

  const activeChips: Array<{
    field: "constituencies" | "mandals" | "villages";
    label: string;
  }> =
    safeValue.mode === "constituencies"
      ? safeValue.constituencies.map((label) => ({
          field: "constituencies",
          label,
        }))
      : safeValue.mode === "mandals"
        ? safeValue.mandals.map((label) => ({ field: "mandals", label }))
        : safeValue.mode === "villages"
          ? safeValue.villages.map((label) => ({ field: "villages", label }))
          : [];

  return (
    <div className="space-y-4">
      <div className="grid gap-2.5 sm:grid-cols-2">
        {SCOPE_MODES.map((m) => {
          const selected = safeValue.mode === m.id;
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
              <p className="mt-1 text-xs text-muted-foreground">
                {m.description}
              </p>
            </button>
          );
        })}
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-border/80 bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          Geographical inheritance is strict: selecting one village never grants
          access to its parent mandal, and selecting one mandal never grants
          access to the entire constituency. Records with missing location data
          remain hidden from scoped staff.
        </span>
      </div>

      {safeValue.mode !== "workspace" ? (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          {normalizedHierarchy.constituencyNodes.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No constituencies found in this workspace hierarchy.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              {/* Column 1: Assembly Constituencies */}
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  1. Assembly Constituencies ({safeValue.constituencies.length}{" "}
                  selected)
                </p>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                  {normalizedHierarchy.constituencyNodes.map((acNode) => {
                    const checked = safeValue.constituencies.includes(
                      acNode.name,
                    );
                    const focused = activeConstituency === acNode.name;
                    return (
                      <div
                        key={acNode.name}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                          focused
                            ? "border-primary/60 bg-primary/5"
                            : "border-border/60"
                        }`}
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          {safeValue.mode === "constituencies" ? (
                            <input
                              type="checkbox"
                              disabled={disabled}
                              checked={checked}
                              onChange={() =>
                                toggleItem("constituencies", acNode.name)
                              }
                              className="accent-primary"
                            />
                          ) : null}
                          <span
                            onClick={() => focusConstituency(acNode.name)}
                            className="min-w-0 flex-1"
                          >
                            <span className="block truncate font-medium text-foreground">
                              {acNode.name}
                            </span>
                            {acNode.division ? (
                              <span className="block truncate text-[10px] text-muted-foreground">
                                {acNode.division} Division ·{" "}
                                {acNode.mandals.length} mandal
                                {acNode.mandals.length === 1 ? "" : "s"}
                              </span>
                            ) : null}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => focusConstituency(acNode.name)}
                          className="shrink-0 text-[11px] text-primary hover:underline"
                        >
                          Browse
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Column 2: Mandals */}
              <div
                className={
                  safeValue.mode === "constituencies" ? "opacity-50" : ""
                }
              >
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  2. Mandals ({activeConstituency || "Select constituency"})
                </p>
                {safeValue.mode === "constituencies" ? (
                  <p className="text-xs text-muted-foreground">
                    Constituency scope includes all child mandals automatically.
                  </p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {availableMandalNodes.length ? (
                      availableMandalNodes.map((mandalNode) => {
                        const checked = safeValue.mandals.includes(
                          mandalNode.name,
                        );
                        const focused = activeMandal === mandalNode.name;
                        return (
                          <div
                            key={`${activeConstituency}:${mandalNode.name}`}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                              focused
                                ? "border-primary/60 bg-primary/5"
                                : "border-border/60"
                            }`}
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                              {safeValue.mode === "mandals" ? (
                                <input
                                  type="checkbox"
                                  disabled={disabled}
                                  checked={checked}
                                  onChange={() =>
                                    toggleItem("mandals", mandalNode.name)
                                  }
                                  className="accent-primary"
                                />
                              ) : null}
                              <span
                                onClick={() =>
                                  setSelectedMandalState(mandalNode.name)
                                }
                                className="min-w-0 flex-1"
                              >
                                <span className="block truncate text-foreground">
                                  {mandalNode.name}
                                </span>
                                <span className="block text-[10px] text-muted-foreground">
                                  {mandalNode.villages.length} village
                                  {mandalNode.villages.length === 1 ? "" : "s"}
                                </span>
                              </span>
                            </label>
                            {safeValue.mode === "villages" ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedMandalState(mandalNode.name)
                                }
                                className="shrink-0 text-[11px] text-primary hover:underline"
                              >
                                Villages
                              </button>
                            ) : null}
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No mandals found for this constituency.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Column 3: Villages / Wards */}
              <div className={safeValue.mode !== "villages" ? "opacity-50" : ""}>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  3. Villages / Wards ({activeMandal || "Select mandal"})
                </p>
                {safeValue.mode !== "villages" ? (
                  <p className="text-xs text-muted-foreground">
                    Switch mode to Selected Villages / Wards to restrict access
                    to individual villages.
                  </p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {availableVillages.length ? (
                      availableVillages.map((villageName) => {
                        const checked =
                          safeValue.villages.includes(villageName);
                        return (
                          <label
                            key={`${activeMandal}:${villageName}`}
                            className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs"
                          >
                            <input
                              type="checkbox"
                              disabled={disabled}
                              checked={checked}
                              onChange={() => toggleItem("villages", villageName)}
                              className="accent-primary"
                            />
                            <span className="truncate text-foreground">
                              {villageName}
                            </span>
                          </label>
                        );
                      })
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No villages in this mandal.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeChips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
              <span className="text-[11px] font-medium text-muted-foreground">
                Selected ({activeChips.length}):
              </span>
              {activeChips.map((chip) => (
                <span
                  key={`${chip.field}:${chip.label}`}
                  className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
                >
                  <span>{chip.label}</span>
                  {!disabled ? (
                    <button
                      type="button"
                      onClick={() => toggleItem(chip.field, chip.label)}
                      className="rounded-full p-0.5 hover:bg-primary/20"
                      aria-label={`Remove ${chip.label}`}
                    >
                      <X className="size-2.5" />
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
