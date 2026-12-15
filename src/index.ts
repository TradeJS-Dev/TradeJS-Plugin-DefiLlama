import type {
  DataReader,
  DataProjection,
  DataRequest,
  CollectorIO,
  DataInput,
  DataRequirement,
} from '@tradejs/types';
import { mappings, chainSource, type Series } from './chains';
import { collect, day, parserVersion, resources } from './collect';

export { planCollection } from './chains';

function project(
  reader: DataReader & { mode?: DataInput['mode'] },
  series: Series,
  field: string,
): DataProjection {
  const missing = (reason: string) => ({
    values: { [field]: null },
    missing: { [field]: reason },
  });
  const values: number[] = [];
  const { rows, subject, asOf } = reader;
  const last = rows.at(-1);
  if (
    rows.length !== 8 ||
    last?.kind !== 'period' ||
    last.end > asOf ||
    asOf - last.end > 2 * day
  )
    return missing('window');
  for (const [index, row] of rows.entries()) {
    if (
      row.kind !== 'period' ||
      row.start % day ||
      row.end !== row.start + day ||
      row.end !== last.end - (7 - index) * day ||
      !Number.isSafeInteger(row.availableAt) ||
      row.availableAt < row.end ||
      row.availableAt > asOf ||
      (row.provenance === 'observed'
        ? !Number.isSafeInteger(row.observedAt) ||
          row.observedAt > row.availableAt
        : row.provenance !== 'reconstructed' || reader.mode !== 'observe') ||
      row.subject !== subject ||
      row.value.chainId !== subject ||
      row.value.mappingVersion !== chainSource(subject).mappingVersion ||
      row.value.parserVersion !== parserVersion
    )
      return missing('window');
    const value = row.value[series];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      return missing('amount');
    values.push(value);
  }
  const base =
    series === 'stableSupply'
      ? values[0]!
      : values.slice(0, 7).reduce((sum, n) => sum + n, 0) / 7;
  if (!base) return missing('zeroBaseline');
  const ratio = values[7]! / base;
  const result = series === 'stableSupply' ? 100 * (ratio - 1) : ratio;
  if (!Number.isFinite(base) || !Number.isFinite(result))
    return missing('overflow');
  return { values: { [field]: result } };
}

function dataset(
  id:
    | 'defillama.stableSupply'
    | 'defillama.dexVolume'
    | 'defillama.globalStableSupply',
) {
  const global = id === 'defillama.globalStableSupply';
  const series: Series =
    id === 'defillama.dexVolume' ? 'dexVolume' : 'stableSupply';
  const supply = series === 'stableSupply';
  const scope = global ? ('global' as const) : ('target' as const);
  const field = supply ? 'stableSupplyChange7dPct' : 'dexVolumeVs7d';
  return {
    id,
    ...(global ? { globalViewOf: 'defillama.stableSupply' } : {}),
    kind: 'features' as const,
    schemaVersion: 1,
    projectionVersion: 2,
    subject: global
      ? { kind: 'global' as const }
      : { kind: 'mapped' as const, mappings },
    dailyGroup: 'liquidity',
    lookbackMs: 8 * day,
    maxAgeMs: 2 * day,
    fields: {
      [field]: {
        ai: true,
        scope,
        unit: supply ? 'percent' : 'ratio',
        description: supply
          ? 'Seven-day change in the face amount of USD-pegged stablecoins'
          : 'Daily DEX volume in USD divided by its previous seven-day mean',
      },
    },
    resources: resources(series),
    parseParams(raw: unknown) {
      if (
        !raw ||
        typeof raw !== 'object' ||
        Array.isArray(raw) ||
        Object.keys(raw).length
      )
        throw Error('DefiLlama v1 accepts no parameters');
      return {};
    },
    collect(request: DataRequest, io: CollectorIO) {
      return collect(series, request, io);
    },
    project(reader: DataReader & { mode?: DataInput['mode'] }) {
      return project(reader, series, field);
    },
  };
}

const datasets = [
  dataset('defillama.stableSupply'),
  dataset('defillama.dexVolume'),
  dataset('defillama.globalStableSupply'),
];
export const dataProviderEntries = [
  { id: 'defillama', apiVersion: 1 as const, datasets },
];

export const observeInputs = datasets.map(
  ({ id, schemaVersion, projectionVersion }) => ({
    dataset: id,
    schemaVersion,
    projectionVersion,
    mode: 'observe' as const,
    params: {},
  }),
);

/** Declare the same series in the strategy manifest and its Project binding. */
export function createGateBinding({
  mode = 'optional',
  datasets: selected = datasets.map((ds) => ds.id),
}: {
  mode?: 'optional' | 'required';
  datasets?: readonly (typeof datasets)[number]['id'][];
} = {}) {
  if (mode !== 'optional' && mode !== 'required')
    throw Error('Invalid gate mode');
  const bound = datasets.filter((ds) => selected.includes(ds.id));
  if (!bound.length || bound.length !== selected.length)
    throw Error('Expected distinct DefiLlama datasets');
  const requirements: DataRequirement[] = bound.map(
    ({ id, schemaVersion, projectionVersion, fields }) => ({
      dataset: id,
      schemaVersion,
      projectionVersion,
      fields: Object.keys(fields),
    }),
  );
  const dataInputs: DataInput[] = requirements.map(
    ({ fields: _, ...binding }) => ({
      ...binding,
      mode,
      params: {},
    }),
  );
  return { dataInputs, requirements };
}
