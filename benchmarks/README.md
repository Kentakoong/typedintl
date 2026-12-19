# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. Three more stages measure typedintl's namespace modules on their own: the type cost of a large namespaced app, an app's bundle and first load, and namespace hydration. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
BENCH_ONLY=typecost,firstload,hydration pnpm bench:compare   # only typedintl's namespace stages
```

Stages: `runtime`, `size`, `memory`, `typecheck` (the library comparison), `typecost`, `firstload`, `hydration` (typedintl's namespace modules). `BENCH_ONLY` takes library ids and stage names; `BENCH_SKIP` takes stage names.

It writes [`results/latest.json`](results/latest.json) (every number, the machine, Node and library versions) and regenerates the tables below. The committed results come from a local run (the machine and its load are recorded with them). The [Bench workflow](../.github/workflows/bench.yml) runs the same command on a GitHub-hosted runner on demand and uploads the results, without committing them.

## Interpreting a run

Compare libraries on the same machine and look at the spread before drawing conclusions from small differences. For an initial page load, check cold start and the bundle with messages. For repeated renders, start with the scenarios your app uses most.

Run `pnpm --filter @typedintl/benchmarks report` to regenerate both READMEs and the charts from the saved JSON. `pnpm check:benchmarks` checks for drift without timing anything. Use a full run for published comparisons. Filters and skipped stages produce partial results.

## Results

<!-- bench:results:start -->

Last run: 2026-12-19 · Apple M4 Pro (14 cores, 48 GiB) · darwin 27.3.0 (arm64) · Node v24.22.0 · typedintl `5c08152` · 5 rounds · load average [12.15,10.4,11.83] → [6.37,8.46,10.31]

Versions: `@typedintl/core@0.3.1`, `@typedintl/cli@0.3.1`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/runtime-dark.svg">
  <img alt="Runtime speed of each library in each scenario, as a heatmap labelled with calls per second" src="charts/runtime-light.svg" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/bundle-dark.svg">
  <img alt="Bundle size of each library and of 200 messages in 2 locales, gzip, as horizontal bars" src="charts/bundle-light.svg" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/memory-dark.svg">
  <img alt="Retained memory after formatting 10,000 messages, as horizontal bars" src="charts/memory-light.svg" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/typecheck-dark.svg">
  <img alt="Extra tsc time for a 2,000-key typed catalog, as horizontal bars" src="charts/typecheck-light.svg" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="charts/typecost-dark.svg">
  <img alt="tsc check and total time for namespace modules and one typed catalog, on TypeScript 7 and 5.9, as horizontal bars" src="charts/typecost-light.svg" width="100%">
</picture>

### Runtime (operations per second, higher is better)

Best per-round median of each cell, as calls per second. **Bold** is the fastest in the column; `n/a` means the library has no such feature (reasons below); `✗` would mean the output check failed and the cell was excluded.

| Library                                   |    simple |    nested |   interp. |    plural |    select |  num+date |      rich |    fallback |    switch | cold start |
| ----------------------------------------- | --------: | --------: | --------: | --------: | --------: | --------: | --------: | ----------: | --------: | ---------: |
| typedintl (namespace modules)             |     39.6M |     42.2M |     11.0M | **9.40M** |     15.1M |     1.39M |     12.4M |       26.5M |     9.17M |        n/a |
| typedintl (simple syntax)                 |     43.2M |     29.3M |     6.89M |     8.31M |     21.0M |      756K |     3.57M |       26.3M | **12.1M** |      1.11M |
| typedintl (ICU, runtime parser)           |     37.1M |     28.6M |     9.98M |     8.87M |     13.4M |     1.41M |     11.7M |       22.5M |     10.9M |       569K |
| typedintl (ICU, precompiled)              |     38.0M |     28.5M |     9.90M |     7.89M |     13.5M |     1.38M |     11.0M |       22.2M |     10.9M |       789K |
| i18next                                   |     1.71M |     1.59M |     1.06M |      635K |     1.55M |      190K |       n/a |       1.41M |      452K |      68.9K |
| i18next + i18next-icu                     |     2.07M |     1.87M |     1.54M |      475K |     1.82M |      428K |       n/a |       1.64M |      498K |      65.6K |
| @formatjs/intl (runtime parse)            |      222K |      216K |      212K |      171K |      208K |      151K |      207K |        104K |     86.8K |      91.5K |
| @formatjs/intl (`formatjs compile --ast`) | **87.8M** | **82.2M** |      201K |      151K |      192K |      136K |      197K |       99.5K |      460K |       100K |
| use-intl (next-intl core)                 |     56.8M |     10.3M |     2.76M |     1.02M |     2.73M |      626K |     2.59M |       56.3M |     1.32M |       144K |
| Lingui (compiled catalogs)                |     17.8M |     17.3M |     7.19M |      698K |     4.35M |      778K |       n/a |       17.0M |     2.32M |      1.75M |
| Paraglide JS (compiled functions)         |     70.7M |     70.1M | **36.4M** |     2.11M | **69.2M** |     47.1K | **19.7M** | **1404.2M** |     10.3M |  **18.1M** |
| typesafe-i18n                             |     17.5M |     2.56M |     8.40M |     3.93M |     1.63M |     1.17M |       n/a |       17.7M |      227K |      33.7K |
| rosetta (baseline)                        |     18.0M |     13.2M |     3.07M |     6.46M |     51.3M | **1.48M** |       n/a |         n/a |     8.17M |      2.91M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 87.8M | 11.4 ns | 11.5 ns | 0.2% |         2.6% |      1.00× |
| Paraglide JS (compiled functions)         | 70.7M | 14.1 ns | 14.4 ns | 0.4% |        12.7% |      1.24× |
| use-intl (next-intl core)                 | 56.8M | 17.6 ns | 17.9 ns | 0.4% |         3.1% |      1.54× |
| typedintl (simple syntax)                 | 43.2M | 23.2 ns | 23.8 ns | 0.2% |         8.8% |      2.03× |
| typedintl (namespace modules)             | 39.6M | 25.3 ns | 25.6 ns | 0.2% |        16.7% |      2.22× |
| typedintl (ICU, precompiled)              | 38.0M | 26.3 ns | 26.7 ns | 0.6% |         5.7% |      2.31× |
| typedintl (ICU, runtime parser)           | 37.1M | 27.0 ns | 27.7 ns | 0.2% |        10.0% |      2.37× |
| rosetta (baseline)                        | 18.0M | 55.4 ns | 56.8 ns | 0.3% |        11.8% |      4.86× |
| Lingui (compiled catalogs)                | 17.8M | 56.2 ns | 58.0 ns | 0.6% |         2.1% |      4.93× |
| typesafe-i18n                             | 17.5M | 57.0 ns | 59.0 ns | 0.5% |         4.6% |      5.00× |
| i18next + i18next-icu                     | 2.07M |  483 ns |  499 ns | 0.7% |        12.5% |     42.39× |
| i18next                                   | 1.71M |  584 ns |  593 ns | 0.8% |        11.9% |     51.27× |
| @formatjs/intl (runtime parse)            |  222K | 4.51 µs | 4.60 µs | 0.8% |         4.3% |    396.07× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 82.2M | 12.2 ns | 12.3 ns | 0.2% |         4.0% |      1.00× |
| Paraglide JS (compiled functions)         | 70.1M | 14.3 ns | 14.6 ns | 0.8% |         9.2% |      1.17× |
| typedintl (namespace modules)             | 42.2M | 23.7 ns | 24.1 ns | 0.8% |         2.1% |      1.95× |
| typedintl (simple syntax)                 | 29.3M | 34.1 ns | 35.0 ns | 0.2% |        14.9% |      2.80× |
| typedintl (ICU, runtime parser)           | 28.6M | 35.0 ns | 35.4 ns | 0.2% |         4.0% |      2.88× |
| typedintl (ICU, precompiled)              | 28.5M | 35.1 ns | 35.8 ns | 0.1% |        14.4% |      2.89× |
| Lingui (compiled catalogs)                | 17.3M | 57.9 ns | 60.2 ns | 0.8% |         1.6% |      4.76× |
| rosetta (baseline)                        | 13.2M | 75.7 ns | 81.1 ns | 0.6% |         6.7% |      6.22× |
| use-intl (next-intl core)                 | 10.3M | 97.3 ns |  101 ns | 0.5% |         4.0% |      8.00× |
| typesafe-i18n                             | 2.56M |  391 ns |  395 ns | 0.5% |         6.1% |     32.12× |
| i18next + i18next-icu                     | 1.87M |  535 ns |  541 ns | 0.5% |         4.4% |     43.95× |
| i18next                                   | 1.59M |  628 ns |  642 ns | 0.9% |         4.6% |     51.61× |
| @formatjs/intl (runtime parse)            |  216K | 4.62 µs | 4.71 µs | 0.8% |         1.2% |    379.72× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 36.4M | 27.5 ns | 28.0 ns | 0.3% |         8.8% |      1.00× |
| typedintl (namespace modules)             | 11.0M | 91.2 ns | 95.1 ns | 0.5% |        12.1% |      3.32× |
| typedintl (ICU, runtime parser)           | 9.98M |  100 ns |  104 ns | 0.5% |         6.8% |      3.64× |
| typedintl (ICU, precompiled)              | 9.90M |  101 ns |  105 ns | 0.5% |        14.7% |      3.67× |
| typesafe-i18n                             | 8.40M |  119 ns |  125 ns | 1.3% |         2.8% |      4.33× |
| Lingui (compiled catalogs)                | 7.19M |  139 ns |  144 ns | 0.6% |         5.8% |      5.06× |
| typedintl (simple syntax)                 | 6.89M |  145 ns |  150 ns | 0.6% |         7.1% |      5.28× |
| rosetta (baseline)                        | 3.07M |  326 ns |  330 ns | 0.5% |         6.6% |     11.86× |
| use-intl (next-intl core)                 | 2.76M |  363 ns |  366 ns | 0.4% |        10.4% |     13.19× |
| i18next + i18next-icu                     | 1.54M |  648 ns |  661 ns | 0.8% |         6.4% |     23.57× |
| i18next                                   | 1.06M |  946 ns |  963 ns | 1.2% |         6.8% |     34.39× |
| @formatjs/intl (runtime parse)            |  212K | 4.72 µs | 4.73 µs | 0.5% |         4.5% |    171.75× |
| @formatjs/intl (`formatjs compile --ast`) |  201K | 4.96 µs | 5.00 µs | 0.5% |         6.8% |    180.52× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 9.40M |  106 ns |  110 ns | 0.4% |         8.9% |      1.00× |
| typedintl (ICU, runtime parser)           | 8.87M |  113 ns |  118 ns | 0.5% |        15.8% |      1.06× |
| typedintl (simple syntax)                 | 8.31M |  120 ns |  124 ns | 0.3% |         6.7% |      1.13× |
| typedintl (ICU, precompiled)              | 7.89M |  127 ns |  132 ns | 1.1% |        12.6% |      1.19× |
| rosetta (baseline)                        | 6.46M |  155 ns |  158 ns | 0.4% |         5.1% |      1.46× |
| typesafe-i18n                             | 3.93M |  255 ns |  260 ns | 0.4% |         7.5% |      2.39× |
| Paraglide JS (compiled functions)         | 2.11M |  474 ns |  486 ns | 0.6% |         5.5% |      4.46× |
| use-intl (next-intl core)                 | 1.02M |  976 ns |  986 ns | 0.8% |         0.7% |      9.18× |
| Lingui (compiled catalogs)                |  698K | 1.43 µs | 1.46 µs | 0.7% |         3.1% |     13.48× |
| i18next                                   |  635K | 1.57 µs | 1.59 µs | 0.6% |         3.0% |     14.80× |
| i18next + i18next-icu                     |  475K | 2.11 µs | 2.15 µs | 1.1% |         1.6% |     19.82× |
| @formatjs/intl (runtime parse)            |  171K | 5.85 µs | 6.16 µs | 1.5% |         3.0% |     54.99× |
| @formatjs/intl (`formatjs compile --ast`) |  151K | 6.61 µs | 6.65 µs | 0.4% |         1.4% |     62.11× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 69.2M | 14.5 ns | 14.7 ns | 0.5% |        11.6% |      1.00× |
| rosetta (baseline)                        | 51.3M | 19.5 ns | 19.8 ns | 0.3% |         2.0% |      1.35× |
| typedintl (simple syntax)                 | 21.0M | 47.6 ns | 48.5 ns | 0.2% |        10.2% |      3.29× |
| typedintl (namespace modules)             | 15.1M | 66.2 ns | 68.9 ns | 0.4% |         9.4% |      4.58× |
| typedintl (ICU, precompiled)              | 13.5M | 74.1 ns | 76.0 ns | 0.5% |        28.3% |      5.12× |
| typedintl (ICU, runtime parser)           | 13.4M | 74.6 ns | 78.2 ns | 0.4% |         5.8% |      5.16× |
| Lingui (compiled catalogs)                | 4.35M |  230 ns |  245 ns | 0.7% |         3.6% |     15.89× |
| use-intl (next-intl core)                 | 2.73M |  367 ns |  375 ns | 0.6% |         3.7% |     25.38× |
| i18next + i18next-icu                     | 1.82M |  550 ns |  555 ns | 0.8% |         2.9% |     38.07× |
| typesafe-i18n                             | 1.63M |  614 ns |  630 ns | 0.6% |         1.8% |     42.46× |
| i18next                                   | 1.55M |  644 ns |  661 ns | 0.8% |         5.5% |     44.58× |
| @formatjs/intl (runtime parse)            |  208K | 4.81 µs | 4.85 µs | 1.1% |         2.7% |    332.47× |
| @formatjs/intl (`formatjs compile --ast`) |  192K | 5.20 µs | 5.27 µs | 0.6% |         2.1% |    359.49× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        | 1.48M |   676 ns |   689 ns | 0.6% |         2.2% |      1.00× |
| typedintl (ICU, runtime parser)           | 1.41M |   711 ns |   727 ns | 1.2% |         6.2% |      1.05× |
| typedintl (namespace modules)             | 1.39M |   718 ns |   736 ns | 0.7% |         2.4% |      1.06× |
| typedintl (ICU, precompiled)              | 1.38M |   725 ns |   737 ns | 0.7% |         5.1% |      1.07× |
| typesafe-i18n                             | 1.17M |   855 ns |   872 ns | 0.9% |         3.6% |      1.26× |
| Lingui (compiled catalogs)                |  778K |  1.28 µs |  1.30 µs | 0.8% |         5.9% |      1.90× |
| typedintl (simple syntax)                 |  756K |  1.32 µs |  1.35 µs | 1.0% |         2.5% |      1.96× |
| use-intl (next-intl core)                 |  626K |  1.60 µs |  1.61 µs | 0.4% |         7.1% |      2.36× |
| i18next + i18next-icu                     |  428K |  2.33 µs |  2.37 µs | 0.7% |         5.0% |      3.45× |
| i18next                                   |  190K |  5.26 µs |  5.32 µs | 0.8% |         3.4% |      7.77× |
| @formatjs/intl (runtime parse)            |  151K |  6.63 µs |  6.68 µs | 0.5% |         3.4% |      9.80× |
| @formatjs/intl (`formatjs compile --ast`) |  136K |  7.35 µs |  7.38 µs | 0.5% |         2.3% |     10.87× |
| Paraglide JS (compiled functions)         | 47.1K | 21.22 µs | 21.97 µs | 1.5% |         1.8% |     31.38× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 19.7M | 50.8 ns | 54.3 ns | 0.4% |         3.5% |      1.00× |
| typedintl (namespace modules)             | 12.4M | 80.6 ns | 84.4 ns | 0.5% |        15.9% |      1.59× |
| typedintl (ICU, runtime parser)           | 11.7M | 85.2 ns | 89.2 ns | 0.4% |        13.4% |      1.68× |
| typedintl (ICU, precompiled)              | 11.0M | 91.0 ns | 95.0 ns | 0.6% |        12.2% |      1.79× |
| typedintl (simple syntax)                 | 3.57M |  280 ns |  287 ns | 0.5% |         2.7% |      5.51× |
| use-intl (next-intl core)                 | 2.59M |  386 ns |  396 ns | 0.7% |         7.5% |      7.59× |
| @formatjs/intl (runtime parse)            |  207K | 4.82 µs | 4.98 µs | 0.9% |         1.6% |     94.87× |
| @formatjs/intl (`formatjs compile --ast`) |  197K | 5.07 µs | 5.14 µs | 0.8% |         3.1% |     99.77× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1404.2M |   0.7 ns |   0.7 ns | 0.3% |        14.3% |      1.00× |
| use-intl (next-intl core)                 |   56.3M |  17.8 ns |  18.3 ns | 0.4% |         1.9% |     24.94× |
| typedintl (namespace modules)             |   26.5M |  37.7 ns |  38.4 ns | 0.2% |         6.7% |     52.95× |
| typedintl (simple syntax)                 |   26.3M |  38.0 ns |  39.1 ns | 0.7% |        14.2% |     53.29× |
| typedintl (ICU, runtime parser)           |   22.5M |  44.4 ns |  45.5 ns | 0.2% |         7.2% |     62.35× |
| typedintl (ICU, precompiled)              |   22.2M |  45.0 ns |  45.9 ns | 0.2% |         9.7% |     63.25× |
| typesafe-i18n                             |   17.7M |  56.6 ns |  59.4 ns | 0.4% |         4.0% |     79.53× |
| Lingui (compiled catalogs)                |   17.0M |  58.7 ns |  60.5 ns | 0.4% |         3.6% |     82.42× |
| i18next + i18next-icu                     |   1.64M |   610 ns |   620 ns | 0.8% |         3.5% |    856.77× |
| i18next                                   |   1.41M |   710 ns |   729 ns | 0.9% |         3.8% |    997.23× |
| @formatjs/intl (runtime parse)            |    104K |  9.59 µs |  9.73 µs | 1.0% |         6.1% |  13470.95× |
| @formatjs/intl (`formatjs compile --ast`) |   99.5K | 10.05 µs | 10.14 µs | 0.6% |         2.5% |  14105.96× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 12.1M |  82.9 ns |  84.3 ns | 0.3% |         6.7% |      1.00× |
| typedintl (ICU, runtime parser)           | 10.9M |  91.6 ns |  95.1 ns | 0.4% |         3.4% |      1.11× |
| typedintl (ICU, precompiled)              | 10.9M |  92.1 ns |  95.7 ns | 0.4% |         5.8% |      1.11× |
| Paraglide JS (compiled functions)         | 10.3M |  96.9 ns |   100 ns | 0.3% |         4.3% |      1.17× |
| typedintl (namespace modules)             | 9.17M |   109 ns |   112 ns | 0.4% |         6.9% |      1.32× |
| rosetta (baseline)                        | 8.17M |   122 ns |   126 ns | 0.4% |         3.5% |      1.48× |
| Lingui (compiled catalogs)                | 2.32M |   432 ns |   439 ns | 0.7% |         7.0% |      5.21× |
| use-intl (next-intl core)                 | 1.32M |   755 ns |   802 ns | 8.9% |        21.8% |      9.11× |
| i18next + i18next-icu                     |  498K |  2.01 µs |  2.03 µs | 0.5% |         3.9% |     24.25× |
| @formatjs/intl (`formatjs compile --ast`) |  460K |  2.17 µs |  2.26 µs | 1.1% |         7.5% |     26.22× |
| i18next                                   |  452K |  2.21 µs |  2.25 µs | 0.8% |         2.8% |     26.71× |
| typesafe-i18n                             |  227K |  4.40 µs |  4.48 µs | 1.2% |        13.2% |     53.14× |
| @formatjs/intl (runtime parse)            | 86.8K | 11.51 µs | 11.55 µs | 0.5% |         4.3% |    138.94× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 18.1M |  55.3 ns |  58.0 ns | 0.3% |        11.8% |      1.00× |
| rosetta (baseline)                        | 2.91M |   344 ns |   350 ns | 0.3% |         2.2% |      6.22× |
| Lingui (compiled catalogs)                | 1.75M |   572 ns |   589 ns | 0.5% |         5.4% |     10.35× |
| typedintl (simple syntax)                 | 1.11M |   901 ns |   911 ns | 0.4% |         7.7% |     16.28× |
| typedintl (ICU, precompiled)              |  789K |  1.27 µs |  1.30 µs | 1.2% |         7.9% |     22.90× |
| typedintl (ICU, runtime parser)           |  569K |  1.76 µs |  1.80 µs | 2.4% |         6.0% |     31.78× |
| use-intl (next-intl core)                 |  144K |  6.96 µs |  7.27 µs | 2.7% |         4.0% |    125.84× |
| @formatjs/intl (`formatjs compile --ast`) |  100K |  9.97 µs | 10.03 µs | 0.3% |         1.3% |    180.15× |
| @formatjs/intl (runtime parse)            | 91.5K | 10.93 µs | 11.69 µs | 2.4% |        13.4% |    197.58× |
| i18next                                   | 68.9K | 14.51 µs | 14.80 µs | 1.3% |         3.6% |    262.22× |
| i18next + i18next-icu                     | 65.6K | 15.24 µs | 15.37 µs | 4.5% |         8.9% |    275.52× |
| typesafe-i18n                             | 33.7K | 29.66 µs | 30.27 µs | 0.9% |         4.6% |    536.23× |

</details>

How each library does a scenario, where it is not a plain call:

- **typedintl (namespace modules)**: switch: `forLocale(locale).t.scope(namespace)`, the per-locale view a request renders with (`setLocale` waits for the new locale's namespaces, so it is asynchronous); cold start n/a: a fresh instance loads its namespaces asynchronously (`await intl.loadNamespace(namespace)`), so the first format follows an await.
- **typedintl (simple syntax)**: plural: `t.match` + `selectPlural` from `@typedintl/core/intl` in app code (the simple syntax has no plural); select: `t.match` on a sub-object; num+date: values pre-formatted with `@typedintl/core/intl` cached formatters.
- **typedintl (ICU, precompiled)**: cold start: includes re-registering the packed payload (drops decoded IR, like a fresh load).
- **i18next**: plural: `_zero/_one/_other` keys + `count`; select: `context` keys (`invite_female`); num+date: built-in `currency` and `datetime` formatters; rich n/a: no rich text in core (react-i18next `<Trans>` renders it).
- **i18next + i18next-icu**: rich n/a: i18next-icu parses with `ignoreTag: true`; react-i18next `<Trans>` renders tags.
- **@formatjs/intl (runtime parse)**: fallback: `defaultMessage` (the en source message), formatjs's fallback mechanism.
- **@formatjs/intl (`formatjs compile --ast`)**: fallback: `defaultMessage` (the en source message), formatjs's fallback mechanism.
- **use-intl (next-intl core)**: fallback: de messages deep-merged over en at load, as the next-intl docs suggest; rich: `t.markup`.
- **Lingui (compiled catalogs)**: fallback: filled from en at compile time (`fallbackLocales`); num+date: named format `eur` passed in `formats` (Lingui has no ICU number skeletons); rich n/a: core leaves `<0>…</0>` tags to the React `<Trans>` component.
- **Paraglide JS (compiled functions)**: nested: nested keys compile to one flat function per message; rich: `.parts()` rendered by app code (frameworks ship renderers); num+date: the generated `registry.datetime` creates a new `Intl.DateTimeFormat` on every call when the message sets no `timeZone` (so it follows host time zone changes); that is most of this cell; fallback: base-locale fallback compiled into the function (a constant return, so the cell is call overhead only); de via `{ locale }` option; cold start: no instance to create: `setLocale` + first call (module load not timed).
- **typesafe-i18n**: plural: `{{count:zero|one|other}}` plural syntax; select: switch-case syntax `{gender|{female: …}}`; num+date: `typesafe-i18n/formatters` (`number`, `date`); fallback: `extendDictionary(en, de)` at load, the documented way to fall back; cold start: includes `initFormatters`; rich n/a: no rich text support.
- **rosetta (baseline)**: plural: function value with `Intl.PluralRules` (app code); select: function value (app code); num+date: function value with cached `Intl` formatters (app code); rich n/a: no rich text support; fallback n/a: no fallback locale.

### Bundle size (esbuild, minified; lower is better)

“Runtime” is the library plus three en messages (simple, interpolated, plural); “+200×2” adds 200 messages in en and de, all formatted. Catalog cost is the gzip difference. 1 kB = 1,000 bytes.

| Library                                   | runtime min |       gzip |  brotli | +200×2 min |       gzip |  brotli | catalog (gzip) |
| ----------------------------------------- | ----------: | ---------: | ------: | ---------: | ---------: | ------: | -------------: |
| typedintl (namespace modules)             |     62.8 kB |    21.5 kB | 19.3 kB |    93.2 kB |    25.9 kB | 20.9 kB |         4.4 kB |
| typedintl (simple syntax)                 |     11.0 kB |     4.8 kB |  4.5 kB |    41.6 kB |     8.4 kB |  6.0 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     47.8 kB |    16.0 kB | 14.3 kB |    78.5 kB |    19.7 kB | 15.9 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     19.9 kB |     8.1 kB |  7.4 kB |    56.5 kB |    12.2 kB |  9.3 kB |         4.1 kB |
| i18next                                   |     51.2 kB |    16.6 kB | 15.1 kB |    82.8 kB |    20.4 kB | 16.7 kB |         3.8 kB |
| i18next + i18next-icu                     |     93.7 kB |    29.4 kB | 26.1 kB |   124.4 kB |    33.0 kB | 27.7 kB |         3.5 kB |
| @formatjs/intl (runtime parse)            |     46.3 kB |    13.4 kB | 12.0 kB |    77.0 kB |    17.1 kB | 13.6 kB |         3.6 kB |
| @formatjs/intl (`formatjs compile --ast`) |     20.0 kB |     6.1 kB |  5.5 kB |    67.7 kB |     9.9 kB |  7.3 kB |         3.8 kB |
| use-intl (next-intl core)                 |     47.0 kB |    14.8 kB | 13.2 kB |    77.7 kB |    18.5 kB | 14.8 kB |         3.7 kB |
| Lingui (compiled catalogs)                |      6.2 kB |     2.6 kB |  2.3 kB |    40.1 kB |     6.1 kB |  4.0 kB |         3.6 kB |
| Paraglide JS (compiled functions)         |     12.0 kB |     4.6 kB |  4.1 kB |    55.3 kB |     8.6 kB |  6.1 kB |         4.0 kB |
| typesafe-i18n                             |      2.4 kB |     1.3 kB |  1.2 kB |    32.2 kB |     4.6 kB |  2.8 kB |         3.3 kB |
| rosetta (baseline)                        |      1.7 kB | **0.9 kB** |  0.8 kB |    34.1 kB | **4.2 kB** |  2.4 kB |         3.3 kB |

### Memory (5,000 messages × 2 locales; lower is better)

Retained heap (`--expose-gc`, median of 3 processes) after importing the catalogs and creating the instance, and after formatting every message once in both locales (parse caches, compiled formatters).

| Library                                   | after load | after formatting all |
| ----------------------------------------- | ---------: | -------------------: |
| typedintl (namespace modules)             |    3.2 MiB |              6.7 MiB |
| typedintl (simple syntax)                 |    2.3 MiB |              2.5 MiB |
| typedintl (ICU, runtime parser)           |    2.1 MiB |              4.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              5.2 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.9 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.7 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             17.6 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.9 MiB |             33.9 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |      Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |   73 ms |     287 ms | 213 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |   66 ms |     207 ms | 141 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |   71 ms |     215 ms | 144 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |   70 ms |     299 ms | 230 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |   73 ms |     708 ms | 634 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |   66 ms |     646 ms | 580 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |   68 ms |     313 ms | 245 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   68 ms |     143 ms |  74 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   68 ms |     164 ms |  96 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |  total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | -----: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 1.03 s | 1.35 s | 1652 MiB |      4,122,440 |             +29% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 0.79 s | 1.06 s | 1640 MiB |      4,450,488 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 4.88 s | 6.30 s | 2001 MiB |      3,008,981 |             +16% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 4.21 s | 5.63 s | 1996 MiB |      3,197,166 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         44,317 B |          13,468 B |          1 |                   175 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.5× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 |  4.5 ms |  4.6 ms |        4.5 µs |
|      4,000 | 15.9 ms | 18.2 ms |        4.0 µs |

<!-- bench:results:end -->

## How to read this

- **Runtime numbers are calls per second for one message**, measured after warm-up, so they show the steady-state cost of a lookup. Most apps format a few hundred messages per render, so differences below a few million ops/s rarely matter; a 2× gap at 10M ops/s is 50 ns per call.
- **Cold start** is "create the instance and format the first message" inside an already-loaded process, with every cache the library scopes to an instance fresh. It does not include downloading, parsing or evaluating the library's JavaScript; the bundle-size table is the proxy for that.
- **Bundle size** of the "runtime" entry is close to the cost of the library alone; the "+200×2" column shows how the catalog format grows. Compiled approaches (Paraglide, Lingui, precompiled typedintl and formatjs) trade parser bytes for larger catalogs.
- **Memory** "after load" is what an app pays to hold 10,000 messages; "after formatting all" adds what the library caches once every message has been shown.
- **Type-checking** only matters for the libraries that type keys and params; a few hundred milliseconds on 2,000 keys is the editor latency you feel on each change.
- **Type cost of namespaced catalogs** is a whole large app (hundreds of namespaces in a dozen locales), where a type-checking change shows up in CI time and editor start-up. It compares the namespace modules 0.4 recommends with one typed catalog of the same words, on TypeScript 7 and on 5.9 (the JavaScript compiler many tools still run).
- **App bundle and first load** is what the namespace runtime costs a page: the root entry is downloaded and parsed before anything renders, and each root file is one more request on the critical path. A route's words load with the route, one chunk per locale.
- **Namespace hydration** is the browser's cost of taking over the namespaces a server rendered with, with the modules already downloaded: it should grow linearly with their number.

## Methodology

- **Same messages everywhere.** One semantic message set in en and de ([`src/messages.ts`](src/messages.ts)), written once per syntax family (ICU, typedintl simple, i18next, typesafe-i18n, Paraglide's inlang message format, rosetta). `onlyEn` is deliberately missing from de for the fallback scenario.
- **Each library as its docs recommend for a client app**, at the version pinned in [`package.json`](package.json): typedintl namespace modules (the form 0.4 recommends: the main language's module `export default defineMessages({ ... })`, the other languages plain objects, each import a handle `defineNamespace(id, { locale: () => import(module) })` as `@typedintl/cli/register` and the `typedintl()` plugins resolve it, and `t` from `await intl.loadNamespace(handle, locale)`, ICU with the runtime parser as under `register`), typedintl `createIntl` with a whole catalog (simple syntax; ICU with the runtime parser; and ICU precompiled exactly as the build plugin emits it, `packCompiled` + `registerCompiled` with `@typedintl/core/syntax/icu/precompiled`), i18next with synchronous init and bundled resources (and i18next-icu), `@formatjs/intl` `createIntl` with a shared `createIntlCache` (runtime parse, and `formatjs compile --ast` with the parser aliased to its `no-parser` build), use-intl `createTranslator`, Lingui `setupI18n` with catalogs from its compile API, Paraglide JS message functions from its compiler, typesafe-i18n `i18nObject`, and rosetta. How each library does each scenario is listed under the results.
- **Correctness before timing.** Every library must produce exactly the same string for every scenario (expected values for numbers and dates come from the platform `Intl`). The check runs twice per case so state left by a case (locale switches) is caught. A failing cell is excluded, never timed; bundle-size entries are executed once and their output checked too, and every type-checking project must reject an unknown key.
- **Isolation.** Each library is bundled into its own worker (the harness bundled, every npm package external so Node loads the published production builds), and every runtime cell runs in a fresh process.
- **Timer.** [mitata](https://github.com/evanwashere/mitata) `measure` after an explicit warm-up (≥ 1,000 calls and ≥ 150 ms), at least 300 ms of samples, the result passed through `do_not_optimize`. Reported: median and p75 of the samples, and the relative margin of error of the mean (95%).
- **Drift.** Five rounds by default. Each round alternates the scenario order and rotates the library order, so a busy machine does not favour whoever runs first. The table reports the best round's median; the details report the spread between the fastest and slowest round.
- **Fair caching.** Library-provided caches are used as normal usage (formatjs `createIntlCache`, i18next-icu memoization, typedintl's template cache, Lingui's formatter cache, and Paraglide's, which it skips for dates without a `timeZone`). The cold-start scenario gives every library fresh instance-scoped caches. Locale switching uses each library's own mechanism: `setLocale`/`changeLanguage`/`activate`/`locale()` where the instance is mutable, and a new `createIntl`/`createTranslator`/`i18nObject` where it is immutable (as their React providers do on a locale change).
- **Bundles.** esbuild with identical settings for every entry: ESM, browser platform, ES2022 target, minify, tree-shaking, `process.env.NODE_ENV = "production"`, no legal comments. gzip level 9 and brotli quality 11.
- **Memory.** `node --expose-gc`; the library is warmed first so its lazy internals are in the baseline; retained heap is measured after three forced GCs. Median of 3 processes.
- **Type-checking.** TypeScript (the version in `package.json`), `strict`, `skipLibCheck`; wall clock of `tsc -p`, median of 3 runs. The namespace row splits the 2,000 keys into 40 namespace modules of 50 keys.
- **Type cost of namespaced catalogs** ([`src/typecost.ts`](src/typecost.ts)). Generated at run time in a temporary directory: 564 namespaces × 140 keys (plain text, two placeholders, a plural, a tag) × 12 locales, once as namespace modules (`defineMessages`, `satisfies TranslationOf<typeof ns>`, `#locales/*` imports, `t` from `loadNamespace`) and once as one typed catalog (`as const` modules, `LocaleShape<typeof source>`, an index typing `lazyMessages<typeof en>()`, `t.scope("ns")`), with three typed calls per namespace. `tsc --noEmit --extendedDiagnostics` with TypeScript 7 and 5.9 (both pinned in `package.json`), median of 3 runs each, the order alternating. Before timing, each form must reject an unknown key on both versions.
- **App bundle and first load** ([`src/firstload.ts`](src/firstload.ts)). The app of `packages/cli/test/helpers/size-app.ts` (20 namespaces × 12 locales, 6 lazy routes, the app `vite-size.scale.test.ts` checks), generated in a temporary directory and built with Vite 8 and the `typedintl()` plugin in production mode. Root files are read from the build manifest.
- **Namespace hydration** ([`src/hydration.ts`](src/hydration.ts)). 1,000 and 4,000 namespaces defined as the plugin defines them, with in-memory modules, loaded by one `hydrateNamespaces` call; each sample is a fresh process that hydrates 200 namespaces first. Fastest and median of 5 samples.

## Caveats

- Microbenchmarks on one machine. Absolute numbers vary by CPU, Node version and load; compare rows within a table, and re-run on your hardware before deciding.
- Some features are app code, not the library: the simple syntax and rosetta have no plural or select, so the cell uses `t.match` or a function value; Paraglide returns rich text as parts that frameworks render. These are footnoted, and they flatter the library because there is no message parsing at all.
- Fallback differs by design: typedintl, i18next and formatjs fall back at lookup time; Lingui and Paraglide fill missing messages at compile time; use-intl and typesafe-i18n merge dictionaries at load time (as their docs suggest), so their fallback cell is an ordinary lookup.
- Paraglide's runtime uses the `globalVariable` strategy in the timed runs, because the default `cookie` strategy needs `document`; its bundle uses the default strategy.
- Lingui has no ICU number skeletons, so its payment message uses a named `eur` format passed at the call site.
- typesafe-i18n's generator needs the TypeScript compiler API, which TypeScript 7 no longer ships, so its type-checking row uses `typesafeI18nObject` instead of generated types.
- The namespace stages have no typedintl 0.3 row: the workspace installs only npm versions at least 7 days old (`minimumReleaseAge`), and 0.2 and 0.3 were less than 7 days old at this run, while 0.1.0 predates split namespaces. For reference, `vite-size.scale.test.ts` records the same app written for 0.3.1's split runtime and built from its tag: a 13,429-byte root entry (gzip) and 1 root file on Vite 8.
- The namespace runtime row has no cold start: a fresh instance loads its namespaces asynchronously, so its first format follows an `await`. Its locale switch uses `forLocale`, because `setLocale` waits for the new locale's namespaces.
- use-intl's precompiled mode (`icu-minify`, enabled by the next-intl plugin) is not benchmarked; the row is the default runtime-parse `createTranslator`.
