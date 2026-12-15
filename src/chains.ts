// Record when each mapping became known, separately from the source history.
const expansion = {
  mappingVersion: 2,
  availableAt: Date.UTC(2026, 11, 15, 15, 11),
};
const chains = [
  {
    chainId: 'solana',
    source: 'Solana',
    symbols: ['SOLUSDT', 'RAYUSDT'],
    mappingVersion: 1,
    availableAt: Date.UTC(2026, 11, 13),
  },
  {
    ...expansion,
    chainId: 'ethereum',
    source: 'Ethereum',
    symbols: ['ETHUSDT'],
  },
  { ...expansion, chainId: 'bsc', source: 'BSC', symbols: ['BNBUSDT'] },
  {
    ...expansion,
    chainId: 'arbitrum',
    source: 'Arbitrum',
    symbols: ['ARBUSDT'],
  },
  { ...expansion, chainId: 'base', source: 'Base', symbols: ['AEROUSDT'] },
  {
    ...expansion,
    chainId: 'avalanche',
    source: 'Avalanche',
    symbols: ['AVAXUSDT'],
  },
] as const;
export const supportedChains = chains.map(({ chainId }) => chainId);
export function chainSource(subject: string) {
  if (subject === 'global') return { source: 'all', mappingVersion: 1 };
  const chain = chains.find((c) => c.chainId === subject);
  if (!chain) throw Error('Unsupported DefiLlama subject');
  return chain;
}
export type Series = 'stableSupply' | 'dexVolume';
export const mappings = chains.flatMap((chain) =>
  chain.symbols.map((symbol) => ({
    symbol,
    subject: chain.chainId,
    mappingVersion: chain.mappingVersion,
    supplySource: chain.source,
    dexSource: chain.source,
    from: 0,
    to: Number.MAX_SAFE_INTEGER,
    availableAt: chain.availableAt,
  })),
);

export function planCollection(
  symbols: readonly string[],
  asOf: number,
  includeGlobal = false,
) {
  if (!Number.isSafeInteger(asOf) || asOf < 0)
    throw Error('Invalid collection time');
  const subjects = new Set<string>();
  const unmapped: string[] = [];
  for (const symbol of new Set(symbols)) {
    const matches = mappings.filter(
      (m) =>
        m.symbol === symbol &&
        m.availableAt <= asOf &&
        m.from <= asOf &&
        asOf < m.to,
    );
    if (matches.length === 1) subjects.add(matches[0]!.subject);
    else unmapped.push(symbol);
  }
  // Each job gets its own request budget and atomic publication.
  const jobs = [...subjects].sort().flatMap((subject) =>
    ['defillama.stableSupply', 'defillama.dexVolume'].map((dataset) => ({
      dataset,
      subjects: [subject],
    })),
  );
  if (includeGlobal)
    jobs.push({ dataset: 'defillama.stableSupply', subjects: ['global'] });
  return { jobs, unmapped };
}
