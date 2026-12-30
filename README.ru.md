# @tradejs/plugin-defillama

[English](README.md)

Используйте изменение предложения долларовых стейблкоинов и дневной оборот децентрализованных бирж в AI Gate и бэктестах. Плагин читает [открытый API DefiLlama](https://api-docs.defillama.com/llms-free.txt). Ключ не нужен. Импорт модуля и расчёты по архиву не отправляют HTTP-запросов.

> **[Риски торговли](https://docs.tradejs.dev/ru/introduction/trading-risks)**
>
> Данные и примеры не являются инвестиционными рекомендациями. Задержки и пропуски в данных могут повлиять на торговые решения и привести к убыткам.

## Совместимость и сборка

Соберите пакет в его каталоге с Node.js 24 и Yarn 4. Для сборки и модульных тестов достаточно зависимостей из npm.

```sh
corepack enable
yarn install --immutable
yarn checks
yarn pack -o tradejs-plugin-defillama-0.3.0.tgz
```

Для сбора данных и воспроизведения нужна сборка [TradeJS](https://github.com/TradeJS-Dev/TradeJS) с поддержкой поставщиков данных версии 1 и дневных окон. Проверьте наличие команд `data:sync` и `data:coverage` и полей `dailyGroup`, `globalViewOf`, `observeOnly`, `rechecks` и `diagnostics`. В версии TradeJS 3.1.30 этой поддержки ещё нет.

Интеграционный тест проверяет совместимость типов и воспроизведение из PostgreSQL. Он подменяет HTTP и использует временные таблицы. Запустите его из Project с настройками тестовой базы в `.env`. В `TRADEJS_FRAMEWORK_REPOSITORY_ROOT` укажите каталог собранного фреймворка.

```sh
export TRADEJS_FRAMEWORK_REPOSITORY_ROOT=/path/to/TradeJS
node --env-file=.env --test ../tradejs-plugin-defillama/test/archive.integration.mjs
```

В отдельном тестовом Project установите архив командой `yarn add file:../tradejs-plugin-defillama/tradejs-plugin-defillama-0.3.0.tgz`. Добавьте `dataProviders: ['@tradejs/plugin-defillama']` в параметры `defineConfig`. Для наблюдения в привязке свечной стратегии укажите `dataInputs: observeInputs`, импортировав список из пакета. Для одного ряда оставьте в списке только нужный идентификатор. В режиме `observe` значения доступны в `decision.inputs` для анализа. Они не влияют на сигналы, модель и заявки.

| Ключ в `decision.inputs`       | Поле в `values`           | Смысл                                                                      |
| ------------------------------ | ------------------------- | -------------------------------------------------------------------------- |
| `defillama.stableSupply`       | `stableSupplyChange7dPct` | Изменение номинального предложения в сети за семь дней, %                  |
| `defillama.globalStableSupply` | `stableSupplyChange7dPct` | Такое же изменение по всему миру                                           |
| `defillama.dexVolume`          | `dexVolumeVs7d`           | Оборот DEX сети за сутки, делённый на средний оборот предыдущих семи суток |

`globalStableSupply` читает объект `global` из `stableSupply`. Для мира используется отдельный запрос `all`. Справочник версии 1 связывает `SOLUSDT` и [`RAYUSDT`](https://docs.raydium.io/ray) с `solana` для решений с 13 декабря 2026 года, 00:00 UTC. С 15 декабря 2026 года, 15:11 UTC, версия 2 добавляет Ethereum (`ETHUSDT`), BNB Chain (`BNBUSDT`, ключ `bsc`), Arbitrum (`ARBUSDT`), Base ([Aerodrome](https://aerodrome.finance/), `AEROUSDT`) и Avalanche (`AVAXUSDT`). Для Solana и мирового ряда сохранена версия 1. До появления каждой привязки и для остальных инструментов сетевые данные имеют статус `unmapped`.

## AI Gate и бэктесты

Пример подключает только мировой ряд. Уберите `datasets`, чтобы использовать все три. Для расчёта нужны восемь закрытых дней, доступных в архиве на момент решения. Исправления учитываются с момента получения. Загрузка истории через `data:backfill` не создаёт признаков для прошлых сигналов.

```ts
import { createGateBinding } from '@tradejs/plugin-defillama';

const binding = createGateBinding({
  mode: 'optional',
  datasets: ['defillama.globalStableSupply'],
});
const contextRequirements = { dataProviders: binding.requirements };
const dataInputs = binding.dataInputs;
```

В манифесте стратегии добавьте `contextRequirements.dataProviders`, в настройках этой стратегии в Project укажите `dataInputs`. Для повтора передайте в `backtest` оба аргумента в формате JSON — `--dataInputs` со списком входов и `--dataSnapshot` с сохранённым снимком архива.

В `postProcessLocalAnalysis` читайте `payload.featureSnapshot?.values['providers.defillama.globalStableSupply.stableSupplyChange7dPct']`. При `optional` обработайте пропуск отдельно, сохраняя различие между `null` и нулём. При `required` отсутствие любого выбранного значения блокирует вход и увеличение позиции.

Версия 0.3.0 использует `@tradejs/types@^3.1.31-beta.348`. Для правил бэктеста с путями вида `registered.providers.defillama.globalStableSupply.stableSupplyChange7dPct` нужна сборка TradeJS с поддержкой этих путей. В `beta.348` её ещё нет. При переходе с 0.1.0 пересоздайте привязки через функции пакета для `projectionVersion: 2`. Архив сохраняет `schemaVersion: 1`. Для точного повтора старых решений оставьте прежнюю версию пакета.

## Сбор из Project

Требуется подключение к PostgreSQL. Время задаётся в миллисекундах UTC, правая граница исключается. Каждая команда публикует отдельную партию. Если один адрес исчерпал лимит запросов, можно продолжить сбор с остальных. Для автоматизации `planCollection(symbols, asOf, true)` возвращает список таких заданий в `jobs` и неизвестные тикеры в `unmapped`. Последний аргумент включает мировой ряд.

```sh
to=$(node -p 'Math.floor(Date.now()/86400000)*86400000')
from=$((to - 8 * 86400000))
yarn exec tradejs data:sync --dataset defillama.stableSupply --subjects solana --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:sync --dataset defillama.dexVolume --subjects solana --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:sync --dataset defillama.stableSupply --subjects global --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:coverage --dataset defillama.stableSupply --subjects global,solana --from "$from" --to "$to"
```

Закрепите `snapshot` из последнего отчёта для воспроизведения всех рядов. `data:sync` проверяет минимум восемь завершённых дней. Для остальных дат из полного ответа сверяются ранее сохранённые версии. Текущий день попадает только в `diagnostics`. `data:backfill` загружает историю как `reconstructed`. Для её просмотра нужны `observe`, `diagnostic: true` и сборка TradeJS с `DataReader.mode`.

`periodEnd` указывает конец последнего общего закрытого дня. После 48 часов, включая выходные, значения устаревают. Пропуск, смена сети или нулевая база дают `partial` и `null`. Нулевой оборот при положительной базе даёт 0. При отсутствии сети у инструмента мировой ряд доступен только по своему ключу. Для отключения уберите привязки и остановите сбор. Архив и его снимки сохранятся.

## Лицензия

[MIT](LICENSE).
