import type {
  IamConstituencyItem,
  IamLocationHierarchy,
  IamMandalItem,
  LocationScope,
} from "./iamTypes";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Safely extracts a human-readable location label from either a string
 * or a structured geographical node ({ name, ... }), never returning "[object Object]".
 */
export function extractLocationLabel(item: unknown): string {
  if (typeof item === "string") {
    return item.trim();
  }
  if (isPlainRecord(item) && typeof item.name === "string") {
    return item.name.trim();
  }
  return "";
}

function dedupeStrings(values: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const val of values) {
    const trimmed = val.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

export function createEmptyLocationHierarchy(
  workspaceId = "default",
): IamLocationHierarchy {
  return {
    workspaceId,
    constituencyNodes: [],
    constituencies: [],
    mandalsByConstituency: {},
    villagesByMandal: {},
  };
}

/**
 * Normalizes `/api/workspace/iam/locations` responses into a single canonical,
 * type-safe structure. Supports:
 * - Backend `WorkspaceLocationHierarchy` (`constituencies: [{ name, division, mandals: [{ name, division, constituency, villages }] }]`)
 * - Legacy/pre-flattened string-array payloads (`{ constituencies: string[], mandalsByConstituency, villagesByMandal }`)
 * - Mixed string/object village or mandal entries and optional division fields
 *
 * Throws an Error on null/non-object/malformed responses instead of returning
 * raw objects that would trigger React Error #31 when rendered.
 */
export function normalizeLocationHierarchy(
  raw: unknown,
): IamLocationHierarchy {
  if (!isPlainRecord(raw)) {
    throw new Error(
      "Location hierarchy response is malformed: expected a JSON object.",
    );
  }

  if (!Array.isArray(raw.constituencies)) {
    throw new Error(
      "Location hierarchy response is malformed: missing 'constituencies' list.",
    );
  }

  const workspaceId =
    typeof raw.workspaceId === "string" && raw.workspaceId.trim()
      ? raw.workspaceId.trim()
      : "default";

  const legacyMandalsMap = isPlainRecord(raw.mandalsByConstituency)
    ? raw.mandalsByConstituency
    : {};
  const legacyVillagesMap = isPlainRecord(raw.villagesByMandal)
    ? raw.villagesByMandal
    : {};

  const constituencyNodes: IamConstituencyItem[] = [];
  const constituencies: string[] = [];
  const mandalsByConstituency: Record<string, string[]> = {};
  const villagesByMandal: Record<string, string[]> = {};
  const seenConstituencies = new Set<string>();

  for (const rawAc of raw.constituencies) {
    const acName = extractLocationLabel(rawAc);
    if (!acName) {
      throw new Error(
        "Location hierarchy response contains an invalid constituency entry.",
      );
    }

    const acKey = acName.toLowerCase();
    if (seenConstituencies.has(acKey)) continue;
    seenConstituencies.add(acKey);

    const acDivision =
      isPlainRecord(rawAc) && typeof rawAc.division === "string"
        ? rawAc.division.trim()
        : "";

    const rawMandalsList: unknown[] =
      isPlainRecord(rawAc) && Array.isArray(rawAc.mandals)
        ? rawAc.mandals
        : Array.isArray(legacyMandalsMap[acName])
          ? (legacyMandalsMap[acName] as unknown[])
          : [];

    const mandalNodes: IamMandalItem[] = [];
    const mandalNames: string[] = [];
    const seenMandals = new Set<string>();

    for (const rawMandal of rawMandalsList) {
      const mandalName = extractLocationLabel(rawMandal);
      if (!mandalName) continue;
      const mKey = mandalName.toLowerCase();
      if (seenMandals.has(mKey)) continue;
      seenMandals.add(mKey);

      const mandalDivision =
        isPlainRecord(rawMandal) && typeof rawMandal.division === "string"
          ? rawMandal.division.trim()
          : acDivision;

      const rawVillagesList: unknown[] =
        isPlainRecord(rawMandal) && Array.isArray(rawMandal.villages)
          ? rawMandal.villages
          : Array.isArray(legacyVillagesMap[mandalName])
            ? (legacyVillagesMap[mandalName] as unknown[])
            : [];

      const villages = dedupeStrings(
        rawVillagesList.map(extractLocationLabel).filter(Boolean),
      );

      mandalNodes.push({
        name: mandalName,
        constituency: acName,
        division: mandalDivision,
        villages,
      });
      mandalNames.push(mandalName);
      villagesByMandal[mandalName] = dedupeStrings([
        ...(villagesByMandal[mandalName] || []),
        ...villages,
      ]);
    }

    constituencyNodes.push({
      name: acName,
      division: acDivision,
      mandals: mandalNodes,
    });
    constituencies.push(acName);
    mandalsByConstituency[acName] = mandalNames;
  }

  return {
    workspaceId,
    constituencyNodes,
    constituencies,
    mandalsByConstituency,
    villagesByMandal,
  };
}

/**
 * Ensures any persisted LocationScope only contains canonical strings,
 * safely unwrapping `{ name }` objects if encountered.
 */
export function normalizeSavedLocationScope(raw: unknown): LocationScope {
  if (!isPlainRecord(raw)) {
    return {
      mode: "workspace",
      constituencies: [],
      mandals: [],
      villages: [],
      recordIds: [],
    };
  }
  const modeRaw = typeof raw.mode === "string" ? raw.mode.trim() : "workspace";
  const mode: LocationScope["mode"] =
    modeRaw === "constituencies" ||
    modeRaw === "mandals" ||
    modeRaw === "villages" ||
    modeRaw === "records"
      ? modeRaw
      : "workspace";

  const toList = (val: unknown) =>
    Array.isArray(val)
      ? dedupeStrings(val.map(extractLocationLabel).filter(Boolean))
      : [];

  return {
    mode,
    constituencies: toList(raw.constituencies),
    mandals: toList(raw.mandals),
    villages: toList(raw.villages),
    recordIds: toList(raw.recordIds),
  };
}
