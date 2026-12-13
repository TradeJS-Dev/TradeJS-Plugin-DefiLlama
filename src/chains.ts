export const mappingVersion = 1;
export const chains = [
  {
    chainId: 'solana',
    stableSupply: 'Solana',
    dexVolume: 'Solana',
    symbols: ['SOLUSDT', 'RAYUSDT'],
  },
] as const;
export type Series = 'stableSupply' | 'dexVolume';
export const mappings = chains.flatMap((chain) =>
  chain.symbols.map((symbol) => ({
    symbol,
    subject: chain.chainId,
    mappingVersion,
    supplySource: chain.stableSupply,
    dexSource: chain.dexVolume,
    from: 0,
    to: Number.MAX_SAFE_INTEGER,
    availableAt: Date.UTC(2026, 11, 13),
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
