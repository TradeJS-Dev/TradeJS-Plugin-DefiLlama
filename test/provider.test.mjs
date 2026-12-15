import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dataProviderEntries,
  createGateBinding,
  observeInputs,
  planCollection,
} from '../dist/index.js';

const day = 86400000;
const today = Date.UTC(2026, 11, 14);
const now = today + 3600000;
const [supply, dex, world] = dataProviderEntries[0].datasets;
const stable = (i, value = 100) => ({
  date: String((today + i * day) / 1000),
  totalCirculating: { peggedUSD: value },
  totalCirculatingUSD: { peggedUSD: 99999 },
  priceChange: 20,
});
const volume = (i, value = 10) => [(today + i * day) / 1000, value];
const dates = Array.from({ length: 10 }, (_, i) => i - 9);
const balances = dates.map((i) =>
  stable(i, i === -1 ? 105 : i === 0 ? 777 : 100),
);
const volumes = dates.map((i) => volume(i, i === -1 ? 30 : i === 0 ? 777 : 10));

async function load(ds, data, options = {}, seen = []) {
  const request = {
    subjects: ['solana'],
    operation: 'sync',
    signal: new AbortController().signal,
    from: today - 8 * day,
    to: now,
    maxRequests: 1,
    cursor: null,
    params: {},
    ...options,
  };
  const io = {
    async *read(q) {
      seen.push(q);
      if (data instanceof Error) throw data;
      const bytes = Buffer.from(
        JSON.stringify(ds === dex ? { totalDataChart: data } : data),
      );
      yield bytes.subarray(0, 17);
      yield bytes.subarray(17);
    },
  };
  const pages = await Array.fromAsync(ds.collect(request, io));
  assert.equal(pages.length, 1);
  return pages[0];
}
function project(ds, page, subject = 'solana') {
  return ds.project(
    {
      asOf: now,
      subject,
      rows: page.rows.map((r) => ({ ...r, observedAt: now, availableAt: now })),
    },
    {},
  );
}
test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now }));
test('plans one import per network and series and never substitutes global', async () => {
  const symbols = ['SOLUSDT', 'RAYUSDT', 'UNKNOWNUSDT', 'SOLUSDT'];
  const { jobs, unmapped } = planCollection(symbols, now, true);
  assert.deepEqual(unmapped, ['UNKNOWNUSDT']);
  assert.deepEqual(jobs, [
    { dataset: supply.id, subjects: ['solana'] },
    { dataset: dex.id, subjects: ['solana'] },
    { dataset: supply.id, subjects: ['global'] },
  ]);
  assert.equal(planCollection(symbols, Date.UTC(2025, 0, 1)).jobs.length, 0);
  assert.equal(planCollection(['UNKNOWNUSDT'], now).jobs.length, 0);
  const seen = [];
  for (const job of jobs)
    await load(
      job.dataset === dex.id ? dex : supply,
      job.dataset === dex.id ? volumes : balances,
      job,
      seen,
    );
  assert.deepEqual(seen, [
    { resource: 'solana', query: {} },
    {
      resource: 'solana',
      query: {
        excludeTotalDataChartBreakdown: 'true',
        excludeTotalDataChart: 'false',
      },
    },
    { resource: 'global', query: {} },
  ]);
  assert.equal(
    supply.resources.global.url,
    'https://stablecoins.llama.fi/stablecoincharts/all',
  );
  assert.equal(
    supply.resources.solana.url,
    'https://stablecoins.llama.fi/stablecoincharts/Solana',
  );
  assert.equal(
    dex.resources.solana.url,
    'https://api.llama.fi/overview/dexs/Solana',
  );
});
test('observes nominal supply and DEX volume including zero, excluding the current UTC day', async () => {
  const a = await load(supply, [...balances.toReversed(), balances[0]]);
  assert.equal(a.rows.length, 8);
  assert.equal(a.rows[0].key, '2026-12-06');
  assert.deepEqual(a.rows[0].value, {
    chainId: 'solana',
    sourceChain: 'Solana',
    mappingVersion: 1,
    parserVersion: 1,
    stableSupply: 100,
  });
  assert.equal(a.rows.at(-1).end, today);
  assert.equal(a.rechecks.length, 1);
  assert.equal(a.rechecks[0].end, today - 8 * day);
  assert.equal(a.diagnostics.length, 1);
  assert.equal(a.diagnostics[0].value.stableSupply, 777);
  assert.deepEqual(a.coverage, [
    {
      subject: 'solana',
      from: today - 8 * day,
      to: today,
      provenance: 'observed',
    },
  ]);
  assert.ok(
    Math.abs(project(supply, a).values.stableSupplyChange7dPct - 5) < 1e-10,
  );
  assert.equal(project(dex, await load(dex, volumes)).values.dexVolumeVs7d, 3);
  assert.equal(
    project(dex, await load(dex, volumes.with(-2, volume(-1, 0)))).values
      .dexVolumeVs7d,
    0,
  );
});
test('keeps global and target features distinct and the initial backfill diagnostic', async () => {
  const page = await load(supply, balances, {
    subjects: ['global'],
    operation: 'backfill',
  });
  assert.equal(page.rechecks, undefined);
  assert.equal(page.rows[0].value.sourceChain, 'all');
  assert.ok(
    page.rows.every(
      (r) => r.provenance === 'reconstructed' && r.availableAt === r.end,
    ),
  );
  assert.equal(page.coverage[0].provenance, 'reconstructed');
  assert.equal(world.globalViewOf, supply.id);
  assert.equal(world.fields.stableSupplyChange7dPct.scope, 'global');
  assert.equal(supply.fields.stableSupplyChange7dPct.scope, 'target');
  assert.ok(observeInputs.every((i) => i.mode === 'observe'));
  assert.ok(dataProviderEntries[0].datasets.every((d) => !d.observeOnly));
  assert.throws(() => world.parseParams({ scope: 'global' }));
});
test('declares only selected gate fields without mutating observe bindings', () => {
  const { dataInputs, requirements } = createGateBinding({
    datasets: [world.id],
    mode: 'required',
  });
  const spec = { dataset: world.id, schemaVersion: 1, projectionVersion: 2 };
  assert.deepEqual(dataInputs, [{ ...spec, params: {}, mode: 'required' }]);
  assert.deepEqual(requirements, [
    { ...spec, fields: ['stableSupplyChange7dPct'] },
  ]);
  assert.ok(createGateBinding().dataInputs.every((i) => i.mode === 'optional'));
  assert.ok(observeInputs.every((i) => i.mode === 'observe'));
  for (const ds of [supply, dex, world])
    assert.equal(Object.values(ds.fields)[0].ai, true);
  for (const datasets of [[], [world.id, world.id], ['other']])
    assert.throws(() => createGateBinding({ datasets }));
  assert.throws(() => createGateBinding({ mode: 'observe' }));
});
test('rejects late and reconstructed rows at the signal even on hosts without reader mode', async () => {
  const page = await load(dex, volumes);
  const rows = page.rows.map((r) => ({
    ...r,
    observedAt: now,
    availableAt: now,
  }));
  const read = (mode, patch) =>
    dex.project(
      {
        mode,
        subject: 'solana',
        asOf: now,
        rows: rows.with(2, { ...rows[2], ...patch }),
      },
      {},
    ).values.dexVolumeVs7d;
  for (const mode of [undefined, 'optional', 'required']) {
    assert.equal(read(mode, {}), 3);
    for (const patch of [
      { availableAt: now + 1 },
      { observedAt: now + 1 },
      { provenance: 'reconstructed' },
      { availableAt: rows[2].end - 1 },
    ]) {
      assert.equal(read(mode, patch), null);
    }
  }
  assert.equal(
    read('observe', { provenance: 'reconstructed', observedAt: now + 1 }),
    3,
  );
});
test('separates older history and checks closed dates beyond the sync window', async () => {
  const mixed = await load(supply, balances, { from: today - 9 * day });
  assert.deepEqual(
    mixed.coverage.map((c) => c.provenance),
    ['reconstructed', 'observed'],
  );
  assert.equal(mixed.rows[0].provenance, 'reconstructed');
  const earlier = await load(supply, balances, {
    from: today - 9 * day,
    to: today - day,
  });
  assert.deepEqual(
    earlier.rechecks.map((r) => r.end),
    [today],
  );
});
test('reports gaps, mapping changes, invalid denominators and missing baselines', async () => {
  const gap = await load(dex, volumes.toSpliced(4, 1));
  assert.equal(gap.coverage.length, 2);
  assert.equal(project(dex, gap).values.dexVolumeVs7d, null);
  const moved = await load(dex, volumes);
  moved.rows[3].value.chainId = 'other';
  assert.equal(project(dex, moved).values.dexVolumeVs7d, null);
  const zeros = await load(
    dex,
    dates.map((i) => volume(i, i === -1 ? 1 : 0)),
  );
  assert.equal(project(dex, zeros).missing.dexVolumeVs7d, 'zeroBaseline');
  const empty = await load(
    supply,
    dates.map((i) => stable(i, i === -8 ? 0 : 100)),
  );
  assert.equal(project(supply, empty).values.stableSupplyChange7dPct, null);
});
test('rejects malformed or conflicting rows before returning a page, including older dates', async () => {
  for (const invalid of [
    [...volumes, volume(-9, 100)],
    [...volumes, volume(-3, -1)],
    [volume(-1, '10')],
    [[today, 1]],
    [[today / 1000 - 1, 1]],
    [volume(1)],
    [[null, 1]],
    [[today / 1000, 1, 1]],
    [],
  ])
    await assert.rejects(load(dex, invalid));
  await assert.rejects(
    load(supply, [
      { date: today / 1000, totalCirculatingUSD: { peggedUSD: 100 } },
    ]),
  );
  await assert.rejects(load(supply, [stable(-3, -10)]));
});
test('isolates failed imports, rejects unsupported subjects and respects the budget and cancellation', async () => {
  const seen = [];
  await assert.rejects(load(dex, volumes, { subjects: ['global'] }, seen));
  await assert.rejects(
    load(supply, balances, { subjects: ['global', 'solana'] }, seen),
  );
  await assert.rejects(
    load(supply, balances, { signal: AbortSignal.abort() }, seen),
  );
  assert.equal(seen.length, 0);
  await assert.rejects(load(supply, Error('HTTP 429'), {}, seen), /429/);
  const ok = await load(dex, volumes, {}, seen);
  assert.equal(ok.coverage.length, 1);
  assert.equal(seen.length, 2);
});

test('expands chain coverage from the decision timestamp without rewriting Solana', async () => {
  const at = Date.UTC(2026, 11, 15, 15, 11);
  const added = {
    ETHUSDT: 'Ethereum',
    BNBUSDT: 'BSC',
    ARBUSDT: 'Arbitrum',
    AEROUSDT: 'Base',
    AVAXUSDT: 'Avalanche',
  };
  const symbols = Object.keys(added);
  assert.deepEqual(planCollection(symbols, at - 1).unmapped, symbols);
  assert.equal(
    planCollection([...symbols, 'SOLUSDT', 'RAYUSDT'], at, true).jobs.length,
    13,
  );
  assert.deepEqual(
    planCollection(['BTCUSDT', 'ETHUSDC', 'BASEUSDT'], at).jobs,
    [],
  );
  for (const [symbol, source] of Object.entries(added)) {
    const subject = source.toLowerCase();
    const planned = planCollection([symbol], at);
    assert.deepEqual(planned.jobs, [
      { dataset: supply.id, subjects: [subject] },
      { dataset: dex.id, subjects: [subject] },
    ]);
    for (const ds of [supply, dex]) {
      assert.equal(
        new URL(ds.resources[subject].url).pathname.split('/').pop(),
        source,
      );
      const page = await load(ds, ds === dex ? volumes : balances, {
        subjects: [subject],
      });
      assert.equal(page.rows.length, 8);
      assert(
        page.rows.every(
          (r) => r.value.mappingVersion === 2 && r.value.sourceChain === source,
        ),
      );
      const projected = ds.project(
        {
          asOf: at,
          subject,
          rows: page.rows.map((r) => ({
            ...r,
            observedAt: at,
            availableAt: at,
          })),
        },
        {},
      );
      assert.ok(Number.isFinite(Object.values(projected.values)[0]));
      page.rows[0].value.mappingVersion = 1;
      assert.deepEqual(
        Object.values(
          ds.project(
            {
              asOf: at,
              subject,
              rows: page.rows.map((r) => ({
                ...r,
                observedAt: at,
                availableAt: at,
              })),
            },
            {},
          ).values,
        ),
        [null],
      );
    }
  }
  for (const subject of ['solana', 'global']) {
    const page = await load(supply, balances, { subjects: [subject] });
    assert(page.rows.every((r) => r.value.mappingVersion === 1));
  }
});
