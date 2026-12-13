import type { AiFeaturePrimitive } from '@tradejs/types';

// Only the parts of the v1 provider protocol used here. Released TradeJS
// types do not yet export data providers. The host compatibility test checks
// the resulting public declarations against the full framework contract.
type Range = { from: number; to: number };
type Values = Readonly<Record<string, AiFeaturePrimitive>>;
type Origin = {
  subject: string;
  provenance: 'observed' | 'reconstructed';
  availableAt?: number;
};

export type DataRequest = Range & {
  operation: 'sync' | 'backfill';
  subjects: readonly string[];
  maxRequests: number;
  signal: AbortSignal;
  params: Values;
  cursor: string | null;
};

export interface CollectorIO {
  read(request: {
    resource: string;
    query: Readonly<Record<string, string>>;
  }): AsyncIterable<Uint8Array>;
}

type Period = { kind: 'period'; start: number; end: number };
export type DataRecord = Period &
  Origin & {
    key: string;
    value: Values;
    publishedAt: null;
  };
export type DataCoverageInterval = Range & Origin;
export type DataPage = {
  rows: readonly DataRecord[];
  rechecks?: readonly DataRecord[];
  diagnostics: readonly DataRecord[];
  coverage: readonly DataCoverageInterval[];
  cursor: null;
  complete: true;
};

type Observation = (Period | { kind: 'event' | 'tick' }) & {
  subject: string;
  availableAt: number;
  value: Values;
};
export type DataReader = {
  asOf: number;
  subject: string;
  rows: readonly Observation[];
};
export type DataProjection = {
  values: Values;
  missing?: Readonly<Record<string, string>>;
};
