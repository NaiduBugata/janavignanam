import { RotateCcw } from "lucide-react";
import type { GeoFilterValue, OfficeDataCatalog } from "./officeDataTypes";
import { emptyGeoFilter } from "./officeDataTypes";

interface GeoCascadeFilterProps {
  geography: OfficeDataCatalog["geography"];
  value: GeoFilterValue;
  onChange: (next: GeoFilterValue) => void;
  compact?: boolean;
  title?: string;
}

const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:bg-slate-50 disabled:opacity-60";

export function GeoCascadeFilter({
  geography,
  value,
  onChange,
  compact = false,
  title,
}: GeoCascadeFilterProps) {
  const constituencies = geography.constituencies || [];
  const selectedAc = constituencies.find(
    (c) => c.name.toLowerCase() === value.assemblyConstituency.toLowerCase(),
  );
  const mandals = selectedAc
    ? selectedAc.mandals
    : constituencies.flatMap((c) => c.mandals);

  const selectedMandal = mandals.find(
    (m) => m.name.toLowerCase() === value.mandalOrMunicipality.toLowerCase(),
  );
  const villages = selectedMandal ? selectedMandal.villages : [];

  const hasAny = Object.values(value).some(Boolean);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600">
          {title || "Geographical Scope"}
        </span>
        {hasAny && (
          <button
            type="button"
            onClick={() => onChange({ ...emptyGeoFilter })}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <RotateCcw className="size-3" />
            Reset Geo
          </button>
        )}
      </div>

      <div
        className={`grid gap-2 ${compact ? "sm:grid-cols-3 lg:grid-cols-4" : "sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7"}`}
      >
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            State
          </label>
          <input
            type="text"
            list="od-geo-states"
            value={value.state}
            placeholder="All States"
            onChange={(e) => onChange({ ...value, state: e.target.value })}
            className={inputCls}
          />
          <datalist id="od-geo-states">
            {(geography.states || []).map((st) => (
              <option key={st} value={st} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            District
          </label>
          <input
            type="text"
            list="od-geo-districts"
            value={value.district}
            placeholder="All Districts"
            onChange={(e) => onChange({ ...value, district: e.target.value })}
            className={inputCls}
          />
          <datalist id="od-geo-districts">
            {(geography.districts || []).map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            Parliamentary Const.
          </label>
          <input
            type="text"
            list="od-geo-pcs"
            value={value.parliamentaryConstituency}
            placeholder="All Parliamentary"
            onChange={(e) =>
              onChange({
                ...value,
                parliamentaryConstituency: e.target.value,
              })
            }
            className={inputCls}
          />
          <datalist id="od-geo-pcs">
            {(geography.parliamentaryConstituencies || []).map((pc) => (
              <option key={pc} value={pc} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            Assembly Constituency
          </label>
          <select
            value={value.assemblyConstituency}
            onChange={(e) =>
              onChange({
                ...value,
                assemblyConstituency: e.target.value,
                mandalOrMunicipality: "",
                villageOrGp: "",
              })
            }
            className={inputCls}
          >
            <option value="">All Constituencies</option>
            {constituencies.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            Mandal / Municipality
          </label>
          <select
            value={value.mandalOrMunicipality}
            onChange={(e) => {
              const nextMandal = e.target.value;
              const match = mandals.find((m) => m.name === nextMandal);
              onChange({
                ...value,
                assemblyConstituency:
                  value.assemblyConstituency || match?.constituency || "",
                mandalOrMunicipality: nextMandal,
                villageOrGp: "",
              });
            }}
            className={inputCls}
          >
            <option value="">All Mandals / ULBs</option>
            {mandals.map((m) => (
              <option key={`${m.constituency}-${m.name}`} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            Village / Gram Panchayat
          </label>
          <select
            value={value.villageOrGp}
            disabled={!value.mandalOrMunicipality && villages.length === 0}
            onChange={(e) =>
              onChange({ ...value, villageOrGp: e.target.value })
            }
            className={inputCls}
          >
            <option value="">All Villages / GPs</option>
            {villages.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">
            Ward / Secretariat
          </label>
          <input
            type="text"
            value={value.wardOrSecretariat}
            placeholder="Optional ward/sec"
            onChange={(e) =>
              onChange({ ...value, wardOrSecretariat: e.target.value })
            }
            className={inputCls}
          />
        </div>
      </div>
    </div>
  );
}
