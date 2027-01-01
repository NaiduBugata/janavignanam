import { BadRequestException } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKS, GENERAL_DESK } from '../chatbot/grievance-priority';
import { type LocationScope } from './iam.constants';

export const WORKSPACE_FIXED_GEOGRAPHY = {
  state: 'Andhra Pradesh',
  district: 'Palnadu',
  parliamentaryConstituency: 'Narasaraopet',
  label: 'Narasaraopet Parliamentary Constituency, Andhra Pradesh',
  entireConstituencyLabel: 'Entire Parliamentary Constituency',
} as const;

export interface VillageNode {
  id?: string;
  name: string;
}

export interface MandalNode {
  id?: string;
  name: string;
  constituency: string;
  division: string;
  kind?: 'mandal' | 'municipality' | 'nagar_panchayat';
  villages: string[];
  wards?: string[];
  villageIds?: Record<string, string>;
}

export interface ConstituencyNode {
  id?: string;
  name: string;
  division: string;
  mandals: MandalNode[];
}

export interface GeoIdentifiers {
  stateId: string;
  districtId: string;
  parliamentaryConstituencyId: string;
  assemblyConstituencyId: string | null;
  mandalId: string | null;
  villageId: string | null;
}

export function makeGeoId(prefix: string, name: string): string {
  const slug = normalizePlaceKey(name)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug ? `${prefix}:${slug}` : prefix;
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
    return trimmed.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return trimmed;
}

let cachedDefaultHierarchy: WorkspaceLocationHierarchy | null = null;

interface PalnaduAssemblySpec {
  name: string;
  division: string;
  mandals: string[];
  urbanBodies: Array<{
    name: string;
    kind: 'municipality' | 'nagar_panchayat';
    wardCount: number;
  }>;
}

/**
 * Verified Assembly Constituencies, Mandals, and Urban Local Bodies under
 * Narasaraopet Parliamentary Constituency (Palnadu District, Andhra Pradesh).
 */
const PALNADU_ASSEMBLY_SPECS: readonly PalnaduAssemblySpec[] = [
  {
    name: 'Pedakurapadu',
    division: 'Sattenapalle',
    mandals: [
      'Amaravathi',
      'Atchampet',
      'Bellamkonda',
      'Krosuru',
      'Pedakurapadu',
    ],
    urbanBodies: [],
  },
  {
    name: 'Chilakaluripet',
    division: 'Narasaraopet',
    mandals: ['Chilakaluripet', 'Edlapadu', 'Nadendla'],
    urbanBodies: [
      {
        name: 'Chilakaluripet Municipality',
        kind: 'municipality',
        wardCount: 38,
      },
    ],
  },
  {
    name: 'Narasaraopet',
    division: 'Narasaraopet',
    mandals: ['Narasaraopet', 'Rompicherla'],
    urbanBodies: [
      {
        name: 'Narasaraopet Municipality',
        kind: 'municipality',
        wardCount: 34,
      },
    ],
  },
  {
    name: 'Sattenapalle',
    division: 'Sattenapalle',
    mandals: ['Muppalla', 'Nekarikallu', 'Rajupalem', 'Sattenapalle'],
    urbanBodies: [
      {
        name: 'Sattenapalle Municipality',
        kind: 'municipality',
        wardCount: 30,
      },
    ],
  },
  {
    name: 'Vinukonda',
    division: 'Narasaraopet',
    mandals: ['Bollapalli', 'Ipur', 'Nuzendla', 'Savalyapuram', 'Vinukonda'],
    urbanBodies: [
      { name: 'Vinukonda Municipality', kind: 'municipality', wardCount: 26 },
    ],
  },
  {
    name: 'Gurazala',
    division: 'Gurazala',
    mandals: ['Dachepalli', 'Gurazala', 'Machavaram', 'Piduguralla'],
    urbanBodies: [
      { name: 'Piduguralla Municipality', kind: 'municipality', wardCount: 30 },
      {
        name: 'Dachepalli Nagar Panchayat',
        kind: 'nagar_panchayat',
        wardCount: 20,
      },
      {
        name: 'Gurazala Nagar Panchayat',
        kind: 'nagar_panchayat',
        wardCount: 20,
      },
    ],
  },
  {
    name: 'Macherla',
    division: 'Gurazala',
    mandals: ['Durgi', 'Karempudi', 'Macherla', 'Rentachintala', 'Veldurthi'],
    urbanBodies: [
      { name: 'Macherla Municipality', kind: 'municipality', wardCount: 29 },
    ],
  },
];

function isCleanVillageLabel(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.length < 2) return false;
  if (/^\d+$/.test(s)) return false;
  if (/^(town\s*)?unit\b/i.test(s)) return false;
  if (/^(\d+(st|nd|rd|th)\s*)?ward([-\s]*\d*)?$/i.test(s)) return false;
  if (/^ward[-\s]+\d+/i.test(s)) return false;
  return true;
}

function resolveDataJsonPath(filename: string): string | null {
  const candidates = [
    join(__dirname, '..', 'workspace', 'data', filename),
    join(process.cwd(), 'src', 'workspace', 'data', filename),
    join(process.cwd(), 'dist', 'workspace', 'data', filename),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

/**
 * Builds the verified Narasaraopet Parliamentary Constituency location hierarchy
 * from verified revenue villages (`palnadu-master-villages.json`), official Palnadu
 * mandal/municipality/ward boundaries, and cleaned GP names from `palnadu-contacts.json`.
 */
export function getDefaultLocationHierarchy(): WorkspaceLocationHierarchy {
  if (cachedDefaultHierarchy) return cachedDefaultHierarchy;

  const masterPath = resolveDataJsonPath('palnadu-master-villages.json');
  const masterByMandal: Record<
    string,
    { division: string; villages: string[] }
  > = masterPath ? JSON.parse(readFileSync(masterPath, 'utf8')) : {};

  // Map each canonical mandal -> verified parent AC to reject stray cross-AC rows
  const mandalToSpec = new Map<
    string,
    { acName: string; division: string; mandalName: string }
  >();
  for (const spec of PALNADU_ASSEMBLY_SPECS) {
    for (const mName of spec.mandals) {
      mandalToSpec.set(normalizePlaceKey(mName), {
        acName: spec.name,
        division: masterByMandal[mName]?.division || spec.division,
        mandalName: mName,
      });
    }
  }

  const villagesByMandalKey = new Map<string, Map<string, string>>();
  const addVillage = (mandalKey: string, rawVillage: string) => {
    if (!isCleanVillageLabel(rawVillage)) return;
    const label = toDisplayLabel(rawVillage);
    const vKey = normalizePlaceKey(label);
    let bucket = villagesByMandalKey.get(mandalKey);
    if (!bucket) {
      bucket = new Map();
      villagesByMandalKey.set(mandalKey, bucket);
    }
    if (!bucket.has(vKey)) bucket.set(vKey, label);
  };

  for (const [mName, entry] of Object.entries(masterByMandal)) {
    const mKey = normalizePlaceKey(mName);
    for (const v of entry.villages || []) addVillage(mKey, v);
  }

  const contactsPath = resolveDataJsonPath('palnadu-contacts.json');
  if (contactsPath) {
    const rows = JSON.parse(
      readFileSync(contactsPath, 'utf8'),
    ) as RawContactRow[];
    for (const row of rows) {
      const mandalRaw = String(row[6] || '').trim();
      const villageRaw = String(row[7] || '').trim();
      if (!mandalRaw || !villageRaw) continue;
      const mKey = normalizePlaceKey(mandalRaw);
      const specOwner = mandalToSpec.get(mKey);
      if (!specOwner) continue;
      const acRaw = String(row[5] || '').trim();
      // Only absorb GP/habitation names when the row is consistent with the mandal's verified AC
      if (
        acRaw &&
        acRaw.toLowerCase() !== 'unassigned' &&
        !samePlaceName(acRaw, specOwner.acName)
      ) {
        continue;
      }
      addVillage(mKey, villageRaw);
    }
  }

  const constituencies: ConstituencyNode[] = PALNADU_ASSEMBLY_SPECS.map(
    (spec) => {
      const mandalNodes: MandalNode[] = spec.mandals.map((mName) => {
        const mKey = normalizePlaceKey(mName);
        const vMap = villagesByMandalKey.get(mKey) || new Map<string, string>();
        const villages = [...vMap.values()].sort((a, b) => a.localeCompare(b));
        const villageIds: Record<string, string> = {};
        for (const v of villages) {
          villageIds[v] = makeGeoId(`vlg:${normalizePlaceKey(mName)}`, v);
        }
        return {
          id: makeGeoId('mdl', `${spec.name}_${mName}`),
          name: mName,
          constituency: spec.name,
          division: masterByMandal[mName]?.division || spec.division,
          kind: 'mandal',
          villages,
          villageIds,
        };
      });

      const urbanNodes: MandalNode[] = spec.urbanBodies.map((ulb) => {
        const wards = Array.from(
          { length: ulb.wardCount },
          (_, idx) => `Ward ${idx + 1}`,
        );
        const villageIds: Record<string, string> = {};
        for (const w of wards) {
          villageIds[w] = makeGeoId(`wrd:${normalizePlaceKey(ulb.name)}`, w);
        }
        return {
          id: makeGeoId('ulb', `${spec.name}_${ulb.name}`),
          name: ulb.name,
          constituency: spec.name,
          division: spec.division,
          kind: ulb.kind,
          villages: wards,
          wards,
          villageIds,
        };
      });

      return {
        id: makeGeoId('ac', spec.name),
        name: spec.name,
        division: spec.division,
        mandals: [...mandalNodes, ...urbanNodes].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      };
    },
  );

  cachedDefaultHierarchy = {
    workspaceId: 'default',
    constituencies,
  };
  return cachedDefaultHierarchy;
}

const ALL_PC_MARKERS = new Set([
  'entire parliamentary constituency',
  'all constituencies',
  'narasaraopet parliamentary constituency',
  '__all__',
]);
const ALL_MANDAL_MARKERS = new Set([
  'entire assembly constituency',
  'all mandals',
  'all mandals / municipalities',
  'all ulbs',
  '__all__',
]);
const ALL_VILLAGE_MARKERS = new Set([
  'all villages',
  'all villages within selected mandal',
  'all villages within the selected mandal',
  'all villages / gps',
  'all wards',
  'all wards within selected municipality',
  '__all__',
]);

const EXTERNAL_AP_PARLIAMENTARY_NAMES = [
  'guntur',
  'vijayawada',
  'bapatla',
  'ongole',
  'tirupati',
  'visakhapatnam',
  'nellore',
  'kurnool',
  'anantapur',
  'rajahmundry',
  'eluru',
  'kakinada',
  'machilipatnam',
  'hindupur',
  'kadapa',
  'chittoor',
  'amalapuram',
  'narsapuram',
  'vizianagaram',
  'srikakulam',
  'nandyal',
  'anakapalle',
  'araku',
  'rajampet',
];

export function detectExternalParliamentaryConstituency(
  text: string,
): string | null {
  const lower = String(text || '').toLowerCase();
  if (!lower) return null;
  for (const pc of EXTERNAL_AP_PARLIAMENTARY_NAMES) {
    const rx = new RegExp(
      `\\b${pc}\\s+(?:parliamentary\\s+constituency|lok\\s+sabha|pc|district)\\b|\\bparliamentary\\s+constituency\\s+(?:of\\s+)?${pc}\\b`,
      'i',
    );
    if (rx.test(lower)) {
      return pc.charAt(0).toUpperCase() + pc.slice(1);
    }
  }
  return null;
}

export function resolveAndValidateWorkspaceGeography(
  input: {
    state?: string | null;
    district?: string | null;
    parliamentaryConstituency?: string | null;
    assemblyConstituency?: string | null;
    mandalOrMunicipality?: string | null;
    villageOrGp?: string | null;
    wardOrSecretariat?: string | null;
    geographicalScope?: string | null;
  },
  hierarchy: WorkspaceLocationHierarchy = getDefaultLocationHierarchy(),
  options: {
    requireExplicitScope?: boolean;
    requireStrictCascade?: boolean;
  } = {},
): {
  state: string;
  district: string;
  parliamentaryConstituency: string;
  assemblyConstituency: string | null;
  mandalOrMunicipality: string | null;
  villageOrGp: string | null;
  wardOrSecretariat: string | null;
  geographicalScope: string | null;
  geoIdentifiers: GeoIdentifiers;
} {
  const clean = (v: unknown) => String(v ?? '').trim();
  const rawState = clean(input.state);
  const rawPc = clean(input.parliamentaryConstituency);
  if (rawState && !samePlaceName(rawState, WORKSPACE_FIXED_GEOGRAPHY.state)) {
    throw new BadRequestException(
      `Unauthorized state "${rawState}". Records in this workspace belong strictly to ${WORKSPACE_FIXED_GEOGRAPHY.state}.`,
    );
  }
  if (
    rawPc &&
    !samePlaceName(
      rawPc,
      WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
    ) &&
    !samePlaceName(rawPc, WORKSPACE_FIXED_GEOGRAPHY.label)
  ) {
    throw new BadRequestException(
      `Unauthorized parliamentary constituency "${rawPc}". Records belong strictly to ${WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency} Parliamentary Constituency.`,
    );
  }

  const rawAc = clean(input.assemblyConstituency);
  const rawMandal = clean(input.mandalOrMunicipality);
  const rawVillage = clean(input.villageOrGp);
  const rawWard = clean(input.wardOrSecretariat);
  const rawScope = clean(input.geographicalScope);

  if (options.requireExplicitScope && !rawAc) {
    throw new BadRequestException('Please select an assembly constituency.');
  }

  const isAllAc = !rawAc || ALL_PC_MARKERS.has(rawAc.toLowerCase());
  const isAllMandal = ALL_MANDAL_MARKERS.has(rawMandal.toLowerCase());
  const isAllVillage = ALL_VILLAGE_MARKERS.has(rawVillage.toLowerCase());

  if (options.requireStrictCascade && !isAllAc && !rawMandal) {
    throw new BadRequestException('Please select a mandal or municipality.');
  }
  if (options.requireStrictCascade && !isAllAc && !isAllMandal && !rawVillage) {
    throw new BadRequestException(
      'Please select a village or applicable geographical scope.',
    );
  }

  let resolvedAc: ConstituencyNode | null = null;
  if (!isAllAc) {
    resolvedAc =
      hierarchy.constituencies.find((c) => samePlaceName(c.name, rawAc)) ||
      null;
    if (!resolvedAc) {
      throw new BadRequestException(
        `Invalid assembly constituency "${rawAc}" for ${WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency} Parliamentary Constituency.`,
      );
    }
  }

  let resolvedMandal: MandalNode | null = null;
  if (rawMandal && !isAllMandal) {
    const allMandals = hierarchy.constituencies.flatMap((c) => c.mandals);
    const matches = allMandals.filter((m) => samePlaceName(m.name, rawMandal));
    if (!matches.length) {
      throw new BadRequestException(
        `Unknown mandal or municipality "${rawMandal}". Select a valid option under ${WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency} Parliamentary Constituency.`,
      );
    }
    if (resolvedAc) {
      resolvedMandal =
        matches.find((m) => samePlaceName(m.constituency, resolvedAc!.name)) ||
        null;
      if (!resolvedMandal) {
        throw new BadRequestException(
          `"${rawMandal}" does not belong to ${resolvedAc.name} Assembly Constituency.`,
        );
      }
    } else {
      resolvedMandal = matches[0];
      resolvedAc =
        hierarchy.constituencies.find((c) =>
          samePlaceName(c.name, resolvedMandal!.constituency),
        ) || null;
    }
  }

  let resolvedVillage: string | null = null;
  if (rawVillage && !isAllVillage) {
    if (!resolvedMandal) {
      throw new BadRequestException(
        `Select a Mandal / Municipality before assigning village "${rawVillage}".`,
      );
    }
    const matchedLocal = resolvedMandal.villages.find((v) =>
      samePlaceName(v, rawVillage),
    );
    if (matchedLocal) {
      resolvedVillage = matchedLocal;
    } else {
      // Reject if the entered village clearly belongs to another verified mandal
      const allMandals = hierarchy.constituencies.flatMap((c) => c.mandals);
      const otherOwner = allMandals.find(
        (m) =>
          !samePlaceName(m.name, resolvedMandal!.name) &&
          m.villages.some((v) => samePlaceName(v, rawVillage)),
      );
      if (otherOwner) {
        throw new BadRequestException(
          `Village/Ward "${rawVillage}" belongs to ${otherOwner.name}, not ${resolvedMandal.name}.`,
        );
      }
      resolvedVillage = rawVillage;
    }
  }

  const effectiveScope =
    rawScope ||
    (isAllAc && rawAc && !resolvedMandal
      ? WORKSPACE_FIXED_GEOGRAPHY.entireConstituencyLabel
      : resolvedAc && isAllMandal
        ? 'Entire Assembly Constituency'
        : resolvedMandal && isAllVillage
          ? 'All Villages within selected Mandal'
          : '');

  const geoIdentifiers: GeoIdentifiers = {
    stateId: 'state:AP',
    districtId: makeGeoId(
      'dist',
      clean(input.district) ||
        resolvedAc?.division ||
        WORKSPACE_FIXED_GEOGRAPHY.district,
    ),
    parliamentaryConstituencyId: 'pc:narasaraopet',
    assemblyConstituencyId: resolvedAc
      ? resolvedAc.id || makeGeoId('ac', resolvedAc.name)
      : null,
    mandalId: resolvedMandal
      ? resolvedMandal.id ||
        makeGeoId('mdl', `${resolvedAc?.name || ''}_${resolvedMandal.name}`)
      : null,
    villageId:
      resolvedVillage && resolvedMandal
        ? resolvedMandal.villageIds?.[resolvedVillage] ||
          makeGeoId(
            `vlg:${normalizePlaceKey(resolvedMandal.name)}`,
            resolvedVillage,
          )
        : null,
  };

  return {
    state: WORKSPACE_FIXED_GEOGRAPHY.state,
    district:
      clean(input.district) ||
      resolvedAc?.division ||
      WORKSPACE_FIXED_GEOGRAPHY.district,
    parliamentaryConstituency:
      WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
    assemblyConstituency: resolvedAc ? resolvedAc.name : null,
    mandalOrMunicipality: resolvedMandal ? resolvedMandal.name : null,
    villageOrGp: resolvedVillage,
    wardOrSecretariat:
      rawWard ||
      (resolvedMandal && resolvedMandal.kind !== 'mandal' && resolvedVillage
        ? resolvedVillage
        : null),
    geographicalScope: effectiveScope || null,
    geoIdentifiers,
  };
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
      if (!scope.constituencies.some((allowed) => samePlaceName(allowed, ac))) {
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
