# @tradejs/plugin-defillama

[English](README.md)

Плагин для наблюдения за предложением долларовых стейблкоинов и дневным оборотом децентрализованных бирж. Версия 0.1.0 использует [открытый API DefiLlama](https://api-docs.defillama.com/llms-free.txt). Ключ не нужен. Импорт модуля и расчёты по архиву не отправляют HTTP-запросов.

## Совместимость и сборка

Соберите пакет в его каталоге с Node.js 24 и Yarn 4. Для сборки и модульных тестов достаточно зависимостей из npm.

```sh
corepack enable
yarn install --immutable
yarn checks
yarn pack -o tradejs-plugin-defillama-0.1.0.tgz
```

Для сбора данных и воспроизведения нужна сборка [TradeJS](https://github.com/TradeJS-Dev/TradeJS) с поддержкой поставщиков данных версии 1 и дневных окон. Проверьте наличие команд `data:sync` и `data:coverage` и полей `dailyGroup`, `globalViewOf`, `observeOnly`, `rechecks` и `diagnostics`. В версии TradeJS 3.1.30 этой поддержки ещё нет.

Интеграционный тест проверяет совместимость типов и воспроизведение из PostgreSQL. Он подменяет HTTP и использует временные таблицы. Запустите его из Project с настройками тестовой базы в `.env`. В `TRADEJS_FRAMEWORK_REPOSITORY_ROOT` укажите каталог собранного фреймворка.

```sh
export TRADEJS_FRAMEWORK_REPOSITORY_ROOT=/path/to/TradeJS
node --env-file=.env --test ../tradejs-plugin-defillama/test/archive.integration.mjs
```

В отдельном тестовом Project установите архив командой `yarn add file:../tradejs-plugin-defillama/tradejs-plugin-defillama-0.1.0.tgz`. Добавьте `dataProviders: ['@tradejs/plugin-defillama']` в параметры `defineConfig`. В привязке свечной стратегии укажите `dataInputs: observeInputs`, импортировав список из пакета. Для одного ряда оставьте в списке только нужный идентификатор. В режиме `observe` значения доступны в `decision.inputs` для анализа. Они не влияют на сигналы, модель и заявки.

| Ключ в `decision.inputs`       | Поле в `values`           | Смысл                                                                      |
| ------------------------------ | ------------------------- | -------------------------------------------------------------------------- |
| `defillama.stableSupply`       | `stableSupplyChange7dPct` | Изменение номинального предложения в сети за семь дней, %                  |
| `defillama.globalStableSupply` | `stableSupplyChange7dPct` | Такое же изменение по всему миру                                           |
| `defillama.dexVolume`          | `dexVolumeVs7d`           | Оборот DEX сети за сутки, делённый на средний оборот предыдущих семи суток |

`globalStableSupply` читает объект `global` из `stableSupply`. Для мира используется отдельный запрос `all`. Справочник версии 1 связывает `SOLUSDT` и [`RAYUSDT`](https://docs.raydium.io/ray) с `solana` для решений с 13 декабря 2026 года, 00:00 UTC. До этой даты и для других инструментов сетевые данные имеют статус `unmapped`.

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

Закрепите `snapshot` из последнего отчёта для воспроизведения всех рядов. `data:sync` проверяет минимум восемь завершённых дней. Для остальных дат из полного ответа сверяются ранее сохранённые версии. Текущий день попадает только в `diagnostics`. `data:backfill` загружает историю как `reconstructed`. В обычных решениях она исключена, в диагностическом запуске её можно читать с `diagnostic: true`.

`periodEnd` указывает конец последнего общего закрытого дня. После 48 часов, включая выходные, значения устаревают. Пропуск, смена сети или нулевая база дают `partial` и `null`. Нулевой оборот при положительной базе даёт 0. При отсутствии сети у инструмента мировой ряд доступен только по своему ключу. Для отключения уберите привязки и остановите сбор. Архив и его снимки сохранятся.

## Лицензия

[MIT](LICENSE).
