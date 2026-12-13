# @tradejs/plugin-defillama

[По-русски](README.ru.md)

Track how the supply of USD-pegged stablecoins changes on Solana and worldwide, and compare daily Solana DEX volume with the previous seven days. This [TradeJS](https://tradejs.dev) data provider uses the [public DefiLlama API](https://api-docs.defillama.com/llms-free.txt). No API key is required.

The plugin runs in `observe` mode. Values appear in `decision.inputs` for analysis and stay out of trading signals, model inputs and orders. Collection uses the host's HTTP transport. Replay works offline.

| Dataset                        | Field                     | Measurement                                                                         |
| ------------------------------ | ------------------------- | ----------------------------------------------------------------------------------- |
| `defillama.stableSupply`       | `stableSupplyChange7dPct` | Seven-day percentage change in nominal USD-pegged supply on the instrument's chain  |
| `defillama.globalStableSupply` | `stableSupplyChange7dPct` | The same change worldwide, from DefiLlama's global series                           |
| `defillama.dexVolume`          | `dexVolumeVs7d`           | The chain's daily DEX volume in USD divided by the mean for the previous seven days |

## Build and install

Use Node.js 24 and Yarn 4. Build and run the offline tests in a clone of this repository.

```sh
corepack enable
yarn install --immutable
yarn checks
yarn pack -o tradejs-plugin-defillama-0.1.0.tgz
```

**Host compatibility.** Collection and replay require a [TradeJS build](https://github.com/TradeJS-Dev/TradeJS) with data provider API v1, `data:sync`, `data:coverage` and the `dailyGroup`, `globalViewOf`, `observeOnly`, `rechecks` and `diagnostics` fields. TradeJS 3.1.30 predates this support. The plugin can build and run its unit tests independently.

In your TradeJS Project, install the archive from the build directory. Adjust the relative path if needed.

```sh
yarn add file:../TradeJS-Plugin-DefiLlama/tradejs-plugin-defillama-0.1.0.tgz
```

Add the package to `dataProviders` in `tradejs.config.ts`.

```ts
import { basePreset } from '@tradejs/base';
import { defineConfig } from '@tradejs/core/config';

export default defineConfig(basePreset, {
  dataProviders: ['@tradejs/plugin-defillama'],
});
```

Import `observeInputs` from `@tradejs/plugin-defillama` and set `dataInputs: observeInputs` on the candle strategy you want to observe. Filter the array by `dataset` to select individual series.

## Collect daily observations

Run these commands from a configured Project with PostgreSQL. Each import has its own request budget. The timestamps are UTC milliseconds with an exclusive upper bound.

```sh
to=$(node -p 'Math.floor(Date.now()/86400000)*86400000')
from=$((to - 8 * 86400000))
yarn exec tradejs data:sync --dataset defillama.stableSupply --subjects solana --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:sync --dataset defillama.dexVolume --subjects solana --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:sync --dataset defillama.stableSupply --subjects global --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:coverage --dataset defillama.stableSupply --subjects global,solana --from "$from" --to "$to"
```

`planCollection(symbols, asOf, true)` returns one job per chain and dataset, one global job and a list of unmapped instruments. The initial mapping covers `SOLUSDT` and [`RAYUSDT`](https://docs.raydium.io/ray) on Solana from 13 December 2026 at 00:00 UTC. Earlier decisions and other instruments receive `unmapped` for chain data. The global series remains separate.

## Interpret and replay a snapshot

Pin the `snapshot` from the final coverage report to reproduce all series together. The plugin uses eight consecutive closed UTC days ending on the last common date available at decision time. `periodEnd` records the end of that day.

- Data older than 48 hours is `stale`, including weekends.
- A gap, chain change or zero denominator yields `partial` and `null`. A zero volume with a positive baseline yields 0.
- The current day appears only in import diagnostics. Sync checks existing archived dates for corrections and preserves previous revisions.
- `data:backfill` marks history as `reconstructed`. Only explicit diagnostic runs with `diagnostic: true` include it.

## Integration test

Run this optional test from a Project with a test PostgreSQL connection in `.env`. Point `TRADEJS_FRAMEWORK_REPOSITORY_ROOT` at a built framework checkout. The test checks the plugin's public types against the host, mocks HTTP and uses temporary database tables.

```sh
export TRADEJS_FRAMEWORK_REPOSITORY_ROOT=/path/to/TradeJS
node --env-file=.env --test ../TradeJS-Plugin-DefiLlama/test/archive.integration.mjs
```

## License

[MIT](LICENSE).
