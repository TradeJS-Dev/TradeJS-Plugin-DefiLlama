import type {
  DataReader,
  DataProjection,
  DataRequest,
  CollectorIO,
} from './protocol';
import { mappings, mappingVersion, type Series } from './chains';
import { collect, day, parserVersion, resources } from './collect';

export { planCollection } from './chains';

function project(
  reader: DataReader,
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
      row.availableAt > asOf ||
      row.subject !== subject ||
      row.value.chainId !== subject ||
      row.value.mappingVersion !== mappingVersion ||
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

function dataset(series: Series, global = false) {
  const supply = series === 'stableSupply';
  const scope = global ? ('global' as const) : ('target' as const);
  const field = supply ? 'stableSupplyChange7dPct' : 'dexVolumeVs7d';
  return {
    id: global ? 'defillama.globalStableSupply' : 'defillama.' + series,
    ...(global ? { globalViewOf: 'defillama.stableSupply' } : {}),
    kind: 'features' as const,
    schemaVersion: 1,
    projectionVersion: 1,
    subject: global
      ? { kind: 'global' as const }
      : { kind: 'mapped' as const, mappings },
    dailyGroup: 'liquidity',
    observeOnly: true,
    lookbackMs: 8 * day,
    maxAgeMs: 2 * day,
    fields: {
      [field]: {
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
    project(reader: DataReader) {
      return project(reader, series, field);
    },
  };
}

const datasets = [
  dataset('stableSupply'),
  dataset('dexVolume'),
  dataset('stableSupply', true),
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
