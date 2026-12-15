import type {
  CollectorIO,
  DataCoverageInterval,
  DataPage,
  DataRecord,
  DataRequest,
} from '@tradejs/types';
import { chains, mappingVersion, type Series } from './chains';

export const day = 86_400_000;
export const parserVersion = 1;

function source(series: Series, subject: string) {
  if (series === 'stableSupply' && subject === 'global') return 'all';
  const chain = chains.find((c) => c.chainId === subject);
  if (!chain) throw Error('Unsupported DefiLlama subject');
  return chain[series];
}

export function resources(series: Series) {
  const subjects: string[] = chains.map((c) => c.chainId);
  if (series === 'stableSupply') subjects.push('global');
  const base =
    series === 'stableSupply'
      ? 'https://stablecoins.llama.fi/stablecoincharts/'
      : 'https://api.llama.fi/overview/dexs/';
  return Object.fromEntries(
    subjects.map((subject) => [
      subject,
      { url: base + source(series, subject) },
    ]),
  );
}

async function readSeries(
  io: CollectorIO,
  series: Series,
  subject: string,
  signal: AbortSignal,
) {
  const query: Record<string, string> =
    series === 'stableSupply'
      ? {}
      : {
          excludeTotalDataChartBreakdown: 'true',
          excludeTotalDataChart: 'false',
        };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let json = '';
  for await (const chunk of io.read({ resource: subject, query })) {
    signal.throwIfAborted();
    json += decoder.decode(chunk, { stream: true });
  }
  const response: unknown = JSON.parse(json + decoder.decode());
  const rows =
    series === 'stableSupply' ? response : object(response)?.totalDataChart;
  if (!Array.isArray(rows) || !rows.length)
    throw Error('Missing DefiLlama series');
  return rows as unknown[];
}

function object(value: unknown) {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>;
}

function startOfDay(raw: unknown, today: number) {
  const seconds =
    typeof raw === 'string' && /^(0|[1-9]\d*)$/.test(raw) ? Number(raw) : raw;
  if (
    typeof seconds !== 'number' ||
    !Number.isSafeInteger(seconds) ||
    seconds < 0 ||
    seconds % 86400 !== 0 ||
    seconds * 1000 > today
  )
    throw Error('Expected UTC day in epoch seconds');
  return seconds * 1000;
}

function parse(series: Series, rows: unknown[], today: number) {
  const values = new Map<number, number>();
  for (const row of rows) {
    let date: unknown, value: unknown;
    if (series === 'stableSupply') {
      const item = object(row);
      date = item?.date;
      value = object(item?.totalCirculating)?.peggedUSD;
    } else {
      if (!Array.isArray(row) || row.length !== 2)
        throw Error('Expected daily DEX volume pair');
      [date, value] = row;
    }
    const start = startOfDay(date, today);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      throw Error('Invalid DefiLlama amount');
    if (values.has(start) && values.get(start) !== value)
      throw Error('Conflicting DefiLlama day');
    values.set(start, value);
  }
  return [...values].sort(([a], [b]) => a - b);
}

export async function* collect(
  series: Series,
  request: DataRequest,
  io: CollectorIO,
): AsyncIterable<DataPage> {
  const { operation, subjects, signal, from, to } = request;
  signal.throwIfAborted();
  const today = Math.floor(Date.now() / day) * day;
  const rows: DataRecord[] = [],
    rechecks: DataRecord[] = [],
    diagnostics: DataRecord[] = [];
  const coverage: DataCoverageInterval[] = [];
  const planned = [...new Set(subjects)].map((subject) => ({
    subject,
    sourceChain: source(series, subject),
  }));
  if (planned.length > request.maxRequests)
    throw Error('Insufficient DefiLlama request budget');
  for (const { subject, sourceChain } of planned) {
    signal.throwIfAborted();
    const values = parse(
      series,
      await readSeries(io, series, subject, signal),
      today,
    );
    for (const [start, amount] of values) {
      const end = start + day;
      const inWindow = start >= from && end <= to;
      const historical =
        inWindow &&
        end <= today &&
        (operation === 'backfill' || start < today - 8 * day);
      const record: DataRecord = {
        kind: 'period',
        subject,
        start,
        end,
        key: new Date(start).toISOString().slice(0, 10),
        value: {
          chainId: subject,
          sourceChain,
          mappingVersion,
          parserVersion,
          [series]: amount,
        },
        publishedAt: null,
        provenance: historical ? 'reconstructed' : 'observed',
        ...(historical ? { availableAt: end } : {}),
      };
      if (end > today) diagnostics.push(record);
      else if (!inWindow && operation === 'sync') rechecks.push(record);
      else if (inWindow) {
        rows.push(record);
        const previous = coverage.at(-1);
        if (
          previous?.subject === subject &&
          previous.to === start &&
          previous.provenance === record.provenance
        )
          previous.to = end;
        else
          coverage.push({
            subject,
            from: start,
            to: end,
            provenance: record.provenance,
            ...(historical ? { availableAt: end } : {}),
          });
      }
    }
  }
  yield {
    rows,
    coverage,
    ...(operation === 'sync' ? { rechecks } : {}),
    diagnostics,
    complete: true,
    cursor: null,
  };
}
