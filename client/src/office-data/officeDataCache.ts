import type {
  CustomTemplateItem,
  GeoHierarchyMandal,
  OfficeDataCatalog,
} from "./officeDataTypes";

interface CacheBucket {
  userKey: string;
  geoVersion: number;
  catalogSummary?: { at: number; data: OfficeDataCatalog };
  mandalsByAc: Map<string, { at: number; items: GeoHierarchyMandal[] }>;
  villagesByAcMandal: Map<
    string,
    { at: number; kind: string; items: string[] }
  >;
  customTemplates?: { at: number; items: CustomTemplateItem[] };
  inflight: Map<string, Promise<unknown>>;
}

const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
let activeBucket: CacheBucket | null = null;

function tokenUserKey(token: string): string {
  if (!token) return "anon";
  // Derive a non-secret session isolation key from JWT claims + tail signature
  try {
    const parts = token.split(".");
    if (parts.length >= 2) {
      const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
      const claims = JSON.parse(json) as {
        sub?: string;
        userId?: string;
        workspaceId?: string;
        sid?: string;
        role?: string;
      };
      return `${claims.sub || claims.userId || "u"}:${claims.workspaceId || "ws"}:${claims.role || "r"}:${claims.sid || parts[2]?.slice(-8) || ""}`;
    }
  } catch {
    // Fallback to tail slice only
  }
  return `tok:${token.slice(-16)}`;
}

function getBucket(token: string): CacheBucket {
  const key = tokenUserKey(token);
  if (!activeBucket || activeBucket.userKey !== key) {
    activeBucket = {
      userKey: key,
      geoVersion: 0,
      mandalsByAc: new Map(),
      villagesByAcMandal: new Map(),
      inflight: new Map(),
    };
  }
  return activeBucket;
}

export function clearOfficeDataClientCache(): void {
  activeBucket = null;
}

export function syncGeoCacheVersion(token: string, version?: number): void {
  if (!version) return;
  const bucket = getBucket(token);
  if (bucket.geoVersion && bucket.geoVersion !== version) {
    bucket.mandalsByAc.clear();
    bucket.villagesByAcMandal.clear();
  }
  bucket.geoVersion = version;
}

export function invalidateGeoClientCache(token: string): void {
  const bucket = getBucket(token);
  bucket.catalogSummary = undefined;
  bucket.mandalsByAc.clear();
  bucket.villagesByAcMandal.clear();
}

export function invalidateCustomTemplatesCache(token: string): void {
  const bucket = getBucket(token);
  bucket.customTemplates = undefined;
}

export function peekCachedCatalogSummary(token: string): OfficeDataCatalog | null {
  const bucket = getBucket(token);
  if (
    bucket.catalogSummary &&
    Date.now() - bucket.catalogSummary.at < CLIENT_CACHE_TTL_MS
  ) {
    return bucket.catalogSummary.data;
  }
  return null;
}

export function getOrFetchCatalogSummary(
  token: string,
  fetcher: () => Promise<OfficeDataCatalog>,
): Promise<OfficeDataCatalog> {
  const bucket = getBucket(token);
  if (
    bucket.catalogSummary &&
    Date.now() - bucket.catalogSummary.at < CLIENT_CACHE_TTL_MS
  ) {
    return Promise.resolve(bucket.catalogSummary.data);
  }
  const existing = bucket.inflight.get("catalogSummary") as
    | Promise<OfficeDataCatalog>
    | undefined;
  if (existing) return existing;

  const p = fetcher()
    .then((data) => {
      syncGeoCacheVersion(
        token,
        (data.geography as { geoVersion?: number })?.geoVersion,
      );
      bucket.catalogSummary = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      bucket.inflight.delete("catalogSummary");
    });
  bucket.inflight.set("catalogSummary", p);
  return p;
}

export function peekCachedMandals(
  token: string,
  assemblyConstituency: string,
): GeoHierarchyMandal[] | null {
  const key = assemblyConstituency.trim().toLowerCase();
  if (!key) return null;
  const bucket = getBucket(token);
  const hit = bucket.mandalsByAc.get(key);
  if (hit && Date.now() - hit.at < CLIENT_CACHE_TTL_MS) {
    return hit.items;
  }
  return null;
}

export function getOrFetchMandals(
  token: string,
  assemblyConstituency: string,
  fetcher: () => Promise<{ mandals: GeoHierarchyMandal[]; geoVersion?: number }>,
): Promise<GeoHierarchyMandal[]> {
  const key = assemblyConstituency.trim().toLowerCase();
  const bucket = getBucket(token);
  const hit = bucket.mandalsByAc.get(key);
  if (hit && Date.now() - hit.at < CLIENT_CACHE_TTL_MS) {
    return Promise.resolve(hit.items);
  }
  const inflightKey = `mandals:${key}`;
  const existing = bucket.inflight.get(inflightKey) as
    | Promise<GeoHierarchyMandal[]>
    | undefined;
  if (existing) return existing;

  const p = fetcher()
    .then((res) => {
      syncGeoCacheVersion(token, res.geoVersion);
      bucket.mandalsByAc.set(key, { at: Date.now(), items: res.mandals || [] });
      return res.mandals || [];
    })
    .finally(() => {
      bucket.inflight.delete(inflightKey);
    });
  bucket.inflight.set(inflightKey, p);
  return p;
}

export function peekCachedVillages(
  token: string,
  assemblyConstituency: string,
  mandal: string,
): { kind: string; items: string[] } | null {
  const key = `${assemblyConstituency.trim().toLowerCase()}::${mandal.trim().toLowerCase()}`;
  const bucket = getBucket(token);
  const hit = bucket.villagesByAcMandal.get(key);
  if (hit && Date.now() - hit.at < CLIENT_CACHE_TTL_MS) {
    return { kind: hit.kind, items: hit.items };
  }
  return null;
}

export function getOrFetchVillages(
  token: string,
  assemblyConstituency: string,
  mandal: string,
  fetcher: () => Promise<{ kind: string; items: string[]; geoVersion?: number }>,
): Promise<{ kind: string; items: string[] }> {
  const key = `${assemblyConstituency.trim().toLowerCase()}::${mandal.trim().toLowerCase()}`;
  const bucket = getBucket(token);
  const hit = bucket.villagesByAcMandal.get(key);
  if (hit && Date.now() - hit.at < CLIENT_CACHE_TTL_MS) {
    return Promise.resolve({ kind: hit.kind, items: hit.items });
  }
  const inflightKey = `villages:${key}`;
  const existing = bucket.inflight.get(inflightKey) as
    | Promise<{ kind: string; items: string[] }>
    | undefined;
  if (existing) return existing;

  const p = fetcher()
    .then((res) => {
      syncGeoCacheVersion(token, res.geoVersion);
      const entry = {
        at: Date.now(),
        kind: res.kind || "mandal",
        items: res.items || [],
      };
      bucket.villagesByAcMandal.set(key, entry);
      return { kind: entry.kind, items: entry.items };
    })
    .finally(() => {
      bucket.inflight.delete(inflightKey);
    });
  bucket.inflight.set(inflightKey, p);
  return p;
}

export function peekCachedCustomTemplates(
  token: string,
): CustomTemplateItem[] | null {
  const bucket = getBucket(token);
  if (
    bucket.customTemplates &&
    Date.now() - bucket.customTemplates.at < CLIENT_CACHE_TTL_MS
  ) {
    return bucket.customTemplates.items;
  }
  return null;
}

export function getOrFetchCustomTemplates(
  token: string,
  fetcher: () => Promise<CustomTemplateItem[]>,
): Promise<CustomTemplateItem[]> {
  const bucket = getBucket(token);
  if (
    bucket.customTemplates &&
    Date.now() - bucket.customTemplates.at < CLIENT_CACHE_TTL_MS
  ) {
    return Promise.resolve(bucket.customTemplates.items);
  }
  const existing = bucket.inflight.get("customTemplates") as
    | Promise<CustomTemplateItem[]>
    | undefined;
  if (existing) return existing;

  const p = fetcher()
    .then((items) => {
      bucket.customTemplates = { at: Date.now(), items };
      return items;
    })
    .finally(() => {
      bucket.inflight.delete("customTemplates");
    });
  bucket.inflight.set("customTemplates", p);
  return p;
}
