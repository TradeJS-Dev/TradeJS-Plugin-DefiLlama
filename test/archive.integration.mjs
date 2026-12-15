import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';

test('archives two series atomically per import and replays corrections offline', async (t) => {
  // The host and plugin use only public package entry points. Run as a separate process.
  const plugin = resolve(import.meta.dirname, '..');
  const framework =
    process.env.TRADEJS_FRAMEWORK_REPOSITORY_ROOT ||
    resolve(plugin, '../investing');
  const host = createRequire(join(framework, 'package.json'));
  const root = mkdtempSync(join(tmpdir(), 'tradejs-defillama-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.PROJECT_CWD = root;
  process.env.PG_POOL_MAX = '1';
  process.env.PGOPTIONS = '-c search_path=pg_temp';
  const { closeTimescalePool } = host('@tradejs/infra/timescale/client');
  t.after(() => closeTimescalePool());
  const {
    collectProvider,
    prepareDataSnapshot,
    providerCoverage,
    createDataPlan,
    resolveDataFrame,
  } = host('@tradejs/node/dataProviders');
  const { readProviderArchive } = host('@tradejs/infra/dataProviders');
  const scope = join(root, 'node_modules', '@tradejs');
  mkdirSync(scope, { recursive: true });
  symlinkSync(plugin, join(scope, 'plugin-defillama'), 'dir');
  symlinkSync(
    join(framework, 'node_modules', '@tradejs', 'types'),
    join(scope, 'types'),
    'dir',
  );
  const contract = join(root, 'host-contract.mts');
  copyFileSync(join(import.meta.dirname, 'host-contract.mts'), contract);
  execFileSync(
    process.execPath,
    [
      createRequire(import.meta.url).resolve('typescript/bin/tsc'),
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--noEmit',
      contract,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  writeFileSync(
    join(root, 'tradejs.config.cjs'),
    "module.exports={dataProviders:['@tradejs/plugin-defillama']}",
  );
  const { planCollection, observeInputs, createGateBinding } = createRequire(
    join(root, 'package.json'),
  )('@tradejs/plugin-defillama');
  const day = 86400000,
    today = Math.floor(Date.now() / day) * day;
  const { jobs } = planCollection(
    ['SOLUSDT', 'RAYUSDT', 'UNKNOWNUSDT'],
    Date.now(),
  );
  assert.equal(jobs.length, 2);
  const [supply, dex] = jobs;
  const inputs = observeInputs.filter((input) =>
    jobs.some((job) => job.dataset === input.dataset),
  );
  const { projectAiFeatures } = host('@tradejs/core/aiFeatures');
  const binding = createGateBinding({
    mode: 'required',
    datasets: jobs.map((j) => j.dataset),
  });
  const gate = async (snapshot, at, diagnostic = false) => {
    const plan = await createDataPlan(
      root,
      'SOLUSDT',
      { contextRequirements: { dataProviders: binding.requirements } },
      {
        inputs: binding.dataInputs,
        snapshot,
        diagnostic,
      },
    );
    const frame = await resolveDataFrame(plan, at);
    const signal = {
      additionalIndicators: { baseContext: { providers: frame.providers } },
    };
    return {
      blocked: frame.blocked,
      values: projectAiFeatures(frame.features, { signal, payload: {} }).values,
    };
  };
  const query = { projectRoot: root, from: today - 8 * day, to: today };
  const collect = (job, operation = 'sync') =>
    collectProvider({
      ...query,
      ...job,
      from: today - (operation === 'sync' ? 1 : 9) * day,
      operation,
      maxRequests: 1,
    });
  const read = async (symbol, snapshot, time, extra = {}) => {
    const plan = await createDataPlan(root, symbol, undefined, {
      inputs,
      snapshot,
      ...extra,
    });
    const frame = await resolveDataFrame(plan, time);
    assert.deepEqual(frame.providers, {});
    assert.deepEqual(frame.signalDecision.inputs, {});
    assert.equal(frame.blocked, undefined);
    return frame.decision;
  };
  const last = async (snapshot, job) => {
    const data = await readProviderArchive({
      ...query,
      dataset: job.dataset,
      schemaVersion: 1,
      subject: 'solana',
      snapshot,
      scope: snapshot.scope,
    });
    return data.rows.at(-1).availableAt;
  };
  let denied = false,
    level = 105,
    older = 95;
  const http = t.mock.method(globalThis, 'fetch', async (url) => {
    const volume = url.host === 'api.llama.fi';
    if (denied && volume) return new Response('quota', { status: 429 });
    const dates = Array.from({ length: 10 }, (_, i) => i - 9);
    const seconds = (i) => (today + i * day) / 1000;
    return Response.json(
      volume
        ? { totalDataChart: dates.map((i) => [seconds(i), i === -1 ? 30 : 10]) }
        : dates.map((i) => ({
            date: String(seconds(i)),
            totalCirculating: {
              peggedUSD: i === -1 ? level : i === -9 ? older : 100,
            },
          })),
    );
  });
  const ratio = (d) => d.inputs[dex.dataset].values.dexVolumeVs7d;
  const change = (d) => d.inputs[supply.dataset].values.stableSupplyChange7dPct;
  await collect(supply, 'backfill');
  const history = await collect(dex, 'backfill');
  for (const diagnostic of [true, false]) {
    const estimate = await gate(history.snapshot, Date.now(), diagnostic);
    assert.match(estimate.blocked, /DATA_PROVIDER_UNAVAILABLE/);
    assert.deepEqual(Object.values(estimate.values), [null, null]);
  }
  assert.equal(
    ratio(await read('SOLUSDT', history.snapshot, Date.now())),
    null,
  );
  assert.equal(
    ratio(
      await read('SOLUSDT', history.snapshot, Date.now(), { diagnostic: true }),
    ),
    3,
  );
  const a = await collect(supply);
  assert.equal(a.updates, 8);
  assert.equal(a.repeats, 1);
  assert.equal(a.diagnostics.length, 1);
  denied = true;
  await assert.rejects(collect(dex), /quota/);
  assert.deepEqual(await prepareDataSnapshot(root), a.snapshot);
  assert.deepEqual(
    (await providerCoverage({ ...query, ...supply })).subjects[0].gaps,
    [],
  );
  denied = false;
  const b = await collect(dex);
  const before = await last(b.snapshot, dex);
  const first = await read('SOLUSDT', b.snapshot, before);
  assert.ok(Math.abs(change(first) - 5) < 1e-8);
  assert.equal(ratio(first), 3);
  await wait(20);
  level = 110;
  older = 98;
  const c = await collect(supply);
  assert.equal(c.updates, 2);
  const after = await last(c.snapshot, supply);
  assert.ok(after > before);
  const repeat = await collect(supply);
  assert.equal(repeat.updates, 0);
  assert.equal(repeat.repeats, 9);
  const calls = http.mock.callCount();
  http.mock.mockImplementation(() => {
    throw Error('Network disabled');
  });
  assert.equal(
    change(await read('SOLUSDT', c.snapshot, after - 1)),
    change(first),
  );
  assert.equal(change(await read('SOLUSDT', b.snapshot, after)), change(first));
  const revised = await read('RAYUSDT', c.snapshot, after);
  assert.ok(Math.abs(change(revised) - 10) < 1e-8);
  assert.equal(ratio(revised), 3);
  const original = await gate(b.snapshot, before);
  assert.equal(original.blocked, undefined);
  assert.equal(
    original.values['providers.defillama.dexVolume.dexVolumeVs7d'],
    3,
  );
  const key = 'providers.defillama.stableSupply.stableSupplyChange7dPct';
  assert.equal(original.values[key], change(first));
  assert.deepEqual(await gate(c.snapshot, after - 1), original);
  assert.deepEqual(await gate(b.snapshot, after), original);
  assert.equal((await gate(c.snapshot, after)).values[key], change(revised));
  assert.equal(
    (await read('UNKNOWNUSDT', c.snapshot, after)).inputs[supply.dataset]
      .status,
    'unmapped',
  );
  const expected = new Map([[before, JSON.parse(JSON.stringify(first))]]);
  assert.deepEqual(await read('SOLUSDT', null, before, { expected }), first);
  assert.equal(http.mock.callCount(), calls);
});
