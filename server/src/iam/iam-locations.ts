import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKS, GENERAL_DESK } from '../chatbot/grievance-priority';
import { ASSEMBLY_CONSTITUENCIES } from '../workspace/workspace.dto';
import { type LocationScope } from './iam.constants';

export interface VillageNode {
  name: string;
}

export interface MandalNode {
  name: string;
  constituency: string;
  division: string;
  villages: string[];
}

export interface ConstituencyNode {
  name: string;
  division: string;
  mandals: MandalNode[];
}

export interface WorkspaceLocationHierarchy {
  workspaceId: string;
  constituencies: ConstituencyNode[];
}

type RawContactRow = [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  ...string[],
];

export function normalizePlaceKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/sattenapalle\b/g, 'sattenapalli');
}

export function samePlaceName(a: unknown, b: unknown): boolean {
  const left = normalizePlaceKey(a);
  const right = normalizePlaceKey(b);
  return Boolean(left) && left === right;
}

function toDisplayLabel(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  if (trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase()) {
    return trimmed
      .toLowerCase()
      .replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return trimmed;
}

let cachedDefaultHierarchy: WorkspaceLocationHierarchy | null = null;

function resolveContactsJsonPath(): string | null {
  const candidates = [
    join(__dirname, '..', 'workspace', 'data', 'palnadu-contacts.json'),
    join(
      process.cwd(),
      'src',
      'workspace',
      'data',
      'palnadu-contacts.json',
    ),
    join(
      process.cwd(),
      'dist',
      'workspace',
      'data',
      'palnadu-contacts.json',
    ),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

/**
 * Builds the default Narasaraopet Parliamentary Constituency location hierarchy
 * directly from existing application datasets (`palnadu-contacts.json` and
 * `ASSEMBLY_CONSTITUENCIES`), without duplicating location tables.
 */
export function getDefaultLocationHierarchy(): WorkspaceLocationHierarchy {
  if (cachedDefaultHierarchy) return cachedDefaultHierarchy;

  const acMap = new Map<
    string,
    { name: string; division: string; mandals: Map<string, MandalNode> }
  >();
  for (const ac of ASSEMBLY_CONSTITUENCIES) {
    acMap.set(normalizePlaceKey(ac), {
      name: ac,
      division: '',
      mandals: new Map(),
    });
  }

  const file = resolveContactsJsonPath();
  if (file) {
    const rows = JSON.parse(readFileSync(file, 'utf8')) as RawContactRow[];
    for (const row of rows) {
      const acRaw = String(row[5] || '').trim();
      const mandalRaw = String(row[6] || '').trim();
      const villageRaw = String(row[7] || '').trim();
      const divisionRaw = String(row[8] || '').trim();
      if (!acRaw || acRaw.toLowerCase() === 'unassigned') continue;

      const acKey = normalizePlaceKey(acRaw);
      let acEntry = acMap.get(acKey);
      if (!acEntry) {
        acEntry = {
          name: acRaw,
          division: divisionRaw,
          mandals: new Map(),
        };
        acMap.set(acKey, acEntry);
      }
      if (!acEntry.division && divisionRaw && divisionRaw !== 'No division') {
        acEntry.division = divisionRaw;
      }
      if (!mandalRaw) continue;
      const mKey = normalizePlaceKey(mandalRaw);
      let mandalEntry = acEntry.mandals.get(mKey);
      if (!mandalEntry) {
        mandalEntry = {
          name: toDisplayLabel(mandalRaw),
          constituency: acEntry.name,
          division: divisionRaw && divisionRaw !== 'No division' ? divisionRaw : acEntry.division,
          villages: [],
        };
        acEntry.mandals.set(mKey, mandalEntry);
      }
      if (villageRaw) {
        const vKey = normalizePlaceKey(villageRaw);
        const already = mandalEntry.villages.some(
          (existing) => normalizePlaceKey(existing) === vKey,
        );
        if (!already) {
          mandalEntry.villages.push(toDisplayLabel(villageRaw));
        }
      }
    }
  }

  const constituencies: ConstituencyNode[] = [...acMap.values()].map((ac) => ({
    name: ac.name,
    division: ac.division,
    mandals: [...ac.mandals.values()]
      .map((m) => ({
        ...m,
        villages: [...m.villages].sort((a, b) => a.localeCompare(b)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));

  cachedDefaultHierarchy = {
    workspaceId: 'default',
    constituencies,
  };
  return cachedDefaultHierarchy;
}

export function validateLocationScopeAgainstHierarchy(
  scope: LocationScope,
  hierarchy: WorkspaceLocationHierarchy,
): { valid: boolean; normalized: LocationScope; error?: string } {
  const mode = scope.mode;
  const cleanList = (arr?: string[]) => [
    ...new Set((arr || []).map((s) => String(s).trim()).filter(Boolean)),
  ];

  const constituencies = cleanList(scope.constituencies);
  const mandals = cleanList(scope.mandals);
  const villages = cleanList(scope.villages);
  const recordIds = cleanList(scope.recordIds);

  if (mode === 'workspace') {
    return {
      valid: true,
      normalized: {
        mode: 'workspace',
        constituencies: [],
        mandals: [],
        villages: [],
        recordIds: [],
      },
    };
  }

  const allConstituencies = hierarchy.constituencies;
  const allMandals = allConstituencies.flatMap((c) => c.mandals);

  const canonicalConstituency = (name: string): string | null => {
    const found = allConstituencies.find((c) => samePlaceName(c.name, name));
    return found ? found.name : null;
  };

  const canonicalMandal = (
    name: string,
    allowedConstituencies: string[],
  ): MandalNode | null => {
    const matches = allMandals.filter((m) => samePlaceName(m.name, name));
    if (!matches.length) return null;
    if (!allowedConstituencies.length) return matches[0];
    return (
      matches.find((m) =>
        allowedConstituencies.some((ac) => samePlaceName(ac, m.constituency)),
      ) || null
    );
  };

  const canonicalVillage = (
    name: string,
    allowedMandals: MandalNode[],
  ): string | null => {
    const pool = allowedMandals.length ? allowedMandals : allMandals;
    for (const m of pool) {
      const hit = m.villages.find((v) => samePlaceName(v, name));
      if (hit) return hit;
    }
    return null;
  };

  if (mode === 'constituencies') {
    if (!constituencies.length) {
      return {
        valid: false,
        normalized: scope,
        error: 'Select at least one assembly constituency.',
      };
    }
    const resolvedAc: string[] = [];
    for (const ac of constituencies) {
      const canonical = canonicalConstituency(ac);
      if (!canonical) {
        return {
          valid: false,
          normalized: scope,
          error: `Unknown constituency "${ac}" for workspace "${hierarchy.workspaceId}".`,
        };
      }
      if (!resolvedAc.includes(canonical)) resolvedAc.push(canonical);
    }
    return {
      valid: true,
      normalized: {
        mode: 'constituencies',
        constituencies: resolvedAc,
        mandals: [],
        villages: [],
        recordIds: [],
      },
    };
  }

  if (mode === 'mandals') {
    if (!mandals.length) {
      return {
        valid: false,
        normalized: scope,
        error: 'Select at least one mandal.',
      };
    }
    const resolvedAc: string[] = [];
    for (const ac of constituencies) {
      const canonical = canonicalConstituency(ac);
      if (!canonical) {
        return {
          valid: false,
          normalized: scope,
          error: `Unknown constituency "${ac}".`,
        };
      }
      if (!resolvedAc.includes(canonical)) resolvedAc.push(canonical);
    }
    const resolvedMandals: string[] = [];
    for (const mandal of mandals) {
      const node = canonicalMandal(mandal, resolvedAc);
      if (!node) {
        return {
          valid: false,
          normalized: scope,
          error: `Mandal "${mandal}" does not belong to the selected constituency hierarchy.`,
        };
      }
      if (!resolvedMandals.includes(node.name)) resolvedMandals.push(node.name);
      if (!resolvedAc.includes(node.constituency)) {
        resolvedAc.push(node.constituency);
      }
    }
    return {
      valid: true,
      normalized: {
        mode: 'mandals',
        constituencies: resolvedAc,
        mandals: resolvedMandals,
        villages: [],
        recordIds: [],
      },
    };
  }

  if (mode === 'villages') {
    if (!villages.length) {
      return {
        valid: false,
        normalized: scope,
        error: 'Select at least one village or ward.',
      };
    }
    const resolvedAc: string[] = [];
    for (const ac of constituencies) {
      const canonical = canonicalConstituency(ac);
      if (!canonical) {
        return {
          valid: false,
          normalized: scope,
          error: `Unknown constituency "${ac}".`,
        };
      }
      if (!resolvedAc.includes(canonical)) resolvedAc.push(canonical);
    }
    const mandalNodes: MandalNode[] = [];
    const resolvedMandals: string[] = [];
    for (const mandal of mandals) {
      const node = canonicalMandal(mandal, resolvedAc);
      if (!node) {
        return {
          valid: false,
          normalized: scope,
          error: `Mandal "${mandal}" does not belong to the selected constituency.`,
        };
      }
      mandalNodes.push(node);
      if (!resolvedMandals.includes(node.name)) resolvedMandals.push(node.name);
      if (!resolvedAc.includes(node.constituency)) {
        resolvedAc.push(node.constituency);
      }
    }
    const resolvedVillages: string[] = [];
    for (const village of villages) {
      const canonical = canonicalVillage(village, mandalNodes);
      if (!canonical) {
        return {
          valid: false,
          normalized: scope,
          error: `Village "${village}" does not belong to the selected mandal/constituency hierarchy.`,
        };
      }
      if (!resolvedVillages.includes(canonical)) {
        resolvedVillages.push(canonical);
      }
    }
    return {
      valid: true,
      normalized: {
        mode: 'villages',
        constituencies: resolvedAc,
        mandals: resolvedMandals,
        villages: resolvedVillages,
        recordIds: [],
      },
    };
  }

  if (mode === 'records') {
    if (!recordIds.length) {
      return {
        valid: false,
        normalized: scope,
        error: 'Provide at least one record ID.',
      };
    }
    return {
      valid: true,
      normalized: {
        mode: 'records',
        constituencies: [],
        mandals: [],
        villages: [],
        recordIds,
      },
    };
  }

  return {
    valid: false,
    normalized: scope,
    error: `Unsupported location scope mode "${String(mode)}".`,
  };
}

/**
 * Evaluates whether a record satisfies the user's geographical scope.
 * Fail-closed: missing or ambiguous location info is NEVER exposed to restricted users.
 */
export function recordMatchesLocationScope(
  scope: LocationScope,
  record: {
    id?: string;
    _id?: unknown;
    assemblyConstituency?: unknown;
    constituency?: unknown;
    mandal?: unknown;
    village?: unknown;
    place?: unknown;
  },
  hierarchy?: WorkspaceLocationHierarchy,
): boolean {
  if (scope.mode === 'workspace') return true;

  const recId = String(record.id ?? record._id ?? '').trim();
  if (scope.mode === 'records') {
    return Boolean(recId) && scope.recordIds.includes(recId);
  }

  const ac = String(
    record.assemblyConstituency || record.constituency || '',
  ).trim();
  const mandal = String(record.mandal || '').trim();
  const village = String(record.village || '').trim();

  if (scope.mode === 'constituencies') {
    if (ac) {
      return scope.constituencies.some((allowed) => samePlaceName(allowed, ac));
    }
    if (mandal && hierarchy) {
      const matchedMandal = hierarchy.constituencies
        .flatMap((c) => c.mandals)
        .find((m) => samePlaceName(m.name, mandal));
      if (matchedMandal) {
        return scope.constituencies.some((allowed) =>
          samePlaceName(allowed, matchedMandal.constituency),
        );
      }
    }
    return false;
  }

  if (scope.mode === 'mandals') {
    if (!mandal) return false;
    const mandalOk = scope.mandals.some((allowed) =>
      samePlaceName(allowed, mandal),
    );
    if (!mandalOk) return false;
    if (ac && scope.constituencies.length) {
      return scope.constituencies.some((allowed) => samePlaceName(allowed, ac));
    }
    return true;
  }

  if (scope.mode === 'villages') {
    if (!village) return false;
    const villageOk = scope.villages.some((allowed) =>
      samePlaceName(allowed, village),
    );
    if (!villageOk) return false;
    if (mandal && scope.mandals.length) {
      if (!scope.mandals.some((allowed) => samePlaceName(allowed, mandal))) {
        return false;
      }
    }
    if (ac && scope.constituencies.length) {
      if (
        !scope.constituencies.some((allowed) => samePlaceName(allowed, ac))
      ) {
        return false;
      }
    }
    return true;
  }

  return false;
}

export function getKnownDepartments(extraFromRecords: string[] = []): string[] {
  const seen = new Map<string, string>();
  const add = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, trimmed);
  };
  for (const desk of DESKS) add(desk.name);
  add(GENERAL_DESK.name);
  for (const name of extraFromRecords) add(name);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
