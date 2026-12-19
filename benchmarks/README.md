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

Last run: 2026-12-19 · Apple M4 Pro (14 cores, 48 GiB) · darwin 27.3.0 (arm64) · Node v24.22.0 · typedintl `d10b322` · 5 rounds · load average [9.41,10.21,14.54] → [10.33,15.73,16.28]

Versions: `@typedintl/core@0.4.1`, `@typedintl/cli@0.4.1`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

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
| typedintl (namespace modules)             |     40.3M |     42.1M |     10.7M | **9.44M** |     14.4M |     1.37M |     11.8M |       25.1M |     8.68M |        n/a |
| typedintl (simple syntax)                 |     44.2M |     28.8M |     6.77M |     8.54M |     21.8M |      765K |     3.55M |       25.6M | **11.8M** |      1.09M |
| typedintl (ICU, runtime parser)           |     37.4M |     28.2M |     10.3M |     9.16M |     13.8M |     1.34M |     10.9M |       21.9M |     11.0M |       575K |
| typedintl (ICU, precompiled)              |     36.7M |     28.8M |     9.73M |     8.01M |     13.7M |     1.37M |     10.8M |       21.8M |     10.7M |       797K |
| i18next                                   |     1.70M |     1.62M |     1.01M |      648K |     1.52M |      193K |       n/a |       1.38M |      454K |      68.3K |
| i18next + i18next-icu                     |     2.01M |     1.88M |     1.52M |      468K |     1.79M |      420K |       n/a |       1.60M |      490K |      64.2K |
| @formatjs/intl (runtime parse)            |      218K |      220K |      211K |      169K |      209K |      147K |      206K |        101K |     85.7K |      91.0K |
| @formatjs/intl (`formatjs compile --ast`) | **86.8M** | **83.2M** |      199K |      156K |      192K |      141K |      195K |       99.4K |      458K |       102K |
| use-intl (next-intl core)                 |     57.3M |     10.1M |     2.71M |     1.06M |     2.70M |      611K |     2.57M |       56.5M |     1.26M |       165K |
| Lingui (compiled catalogs)                |     18.0M |     17.3M |     7.20M |      705K |     4.33M |      778K |       n/a |       17.0M |     2.26M |      1.74M |
| Paraglide JS (compiled functions)         |     70.9M |     70.8M | **36.4M** |     2.12M | **68.7M** |     46.5K | **20.4M** | **1384.7M** |     10.5M |  **17.4M** |
| typesafe-i18n                             |     17.3M |     2.55M |     8.48M |     3.84M |     1.62M |     1.15M |       n/a |       17.2M |      210K |      32.7K |
| rosetta (baseline)                        |     19.2M |     13.6M |     3.05M |     6.36M |     50.8M | **1.49M** |       n/a |         n/a |     7.97M |      2.91M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 86.8M | 11.5 ns | 11.7 ns | 0.2% |         2.4% |      1.00× |
| Paraglide JS (compiled functions)         | 70.9M | 14.1 ns | 14.6 ns | 2.0% |        13.2% |      1.22× |
| use-intl (next-intl core)                 | 57.3M | 17.5 ns | 18.1 ns | 0.5% |         4.8% |      1.51× |
| typedintl (simple syntax)                 | 44.2M | 22.6 ns | 23.1 ns | 0.2% |        14.7% |      1.96× |
| typedintl (namespace modules)             | 40.3M | 24.8 ns | 25.2 ns | 0.2% |        18.1% |      2.16× |
| typedintl (ICU, runtime parser)           | 37.4M | 26.7 ns | 27.7 ns | 0.2% |        12.5% |      2.32× |
| typedintl (ICU, precompiled)              | 36.7M | 27.2 ns | 27.9 ns | 0.2% |         7.5% |      2.36× |
| rosetta (baseline)                        | 19.2M | 52.2 ns | 54.9 ns | 0.6% |        16.5% |      4.53× |
| Lingui (compiled catalogs)                | 18.0M | 55.5 ns | 56.4 ns | 0.4% |         3.4% |      4.82× |
| typesafe-i18n                             | 17.3M | 57.7 ns | 60.6 ns | 0.4% |         1.4% |      5.01× |
| i18next + i18next-icu                     | 2.01M |  496 ns |  515 ns | 0.9% |         4.5% |     43.07× |
| i18next                                   | 1.70M |  587 ns |  615 ns | 0.9% |         3.7% |     50.93× |
| @formatjs/intl (runtime parse)            |  218K | 4.58 µs | 4.63 µs | 0.8% |         3.0% |    397.11× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 83.2M | 12.0 ns | 12.2 ns | 0.2% |         5.1% |      1.00× |
| Paraglide JS (compiled functions)         | 70.8M | 14.1 ns | 14.4 ns | 0.3% |        12.7% |      1.18× |
| typedintl (namespace modules)             | 42.1M | 23.8 ns | 24.2 ns | 0.2% |        19.0% |      1.98× |
| typedintl (ICU, precompiled)              | 28.8M | 34.7 ns | 35.5 ns | 0.2% |        14.9% |      2.89× |
| typedintl (simple syntax)                 | 28.8M | 34.7 ns | 35.5 ns | 0.2% |        15.9% |      2.89× |
| typedintl (ICU, runtime parser)           | 28.2M | 35.4 ns | 35.7 ns | 0.1% |        12.4% |      2.95× |
| Lingui (compiled catalogs)                | 17.3M | 58.0 ns | 59.5 ns | 0.9% |         3.6% |      4.82× |
| rosetta (baseline)                        | 13.6M | 73.5 ns | 77.6 ns | 0.4% |         9.5% |      6.12× |
| use-intl (next-intl core)                 | 10.1M | 98.6 ns |  101 ns | 0.3% |         4.9% |      8.20× |
| typesafe-i18n                             | 2.55M |  392 ns |  399 ns | 0.4% |         9.2% |     32.60× |
| i18next + i18next-icu                     | 1.88M |  532 ns |  544 ns | 0.6% |         7.4% |     44.29× |
| i18next                                   | 1.62M |  617 ns |  627 ns | 0.7% |        28.8% |     51.32× |
| @formatjs/intl (runtime parse)            |  220K | 4.54 µs | 4.59 µs | 0.6% |         8.6% |    378.18× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 36.4M | 27.4 ns | 28.1 ns | 0.3% |         9.8% |      1.00× |
| typedintl (namespace modules)             | 10.7M | 93.5 ns | 97.7 ns | 0.4% |        11.5% |      3.41× |
| typedintl (ICU, runtime parser)           | 10.3M | 97.4 ns |  102 ns | 0.4% |        10.7% |      3.55× |
| typedintl (ICU, precompiled)              | 9.73M |  103 ns |  108 ns | 0.5% |         6.5% |      3.74× |
| typesafe-i18n                             | 8.48M |  118 ns |  122 ns | 0.4% |         3.9% |      4.30× |
| Lingui (compiled catalogs)                | 7.20M |  139 ns |  143 ns | 0.6% |         3.4% |      5.06× |
| typedintl (simple syntax)                 | 6.77M |  148 ns |  152 ns | 0.4% |         5.1% |      5.38× |
| rosetta (baseline)                        | 3.05M |  328 ns |  334 ns | 0.5% |         1.9% |     11.95× |
| use-intl (next-intl core)                 | 2.71M |  369 ns |  374 ns | 0.3% |         9.3% |     13.46× |
| i18next + i18next-icu                     | 1.52M |  656 ns |  662 ns | 0.6% |         5.7% |     23.90× |
| i18next                                   | 1.01M |  985 ns | 1.00 µs | 0.8% |         4.1% |     35.91× |
| @formatjs/intl (runtime parse)            |  211K | 4.74 µs | 4.77 µs | 0.4% |         6.9% |    172.53× |
| @formatjs/intl (`formatjs compile --ast`) |  199K | 5.03 µs | 5.09 µs | 0.6% |         7.1% |    183.38× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 9.44M |  106 ns |  109 ns | 0.4% |        11.8% |      1.00× |
| typedintl (ICU, runtime parser)           | 9.16M |  109 ns |  113 ns | 0.4% |        17.4% |      1.03× |
| typedintl (simple syntax)                 | 8.54M |  117 ns |  119 ns | 0.2% |         7.5% |      1.11× |
| typedintl (ICU, precompiled)              | 8.01M |  125 ns |  129 ns | 0.4% |        14.0% |      1.18× |
| rosetta (baseline)                        | 6.36M |  157 ns |  161 ns | 0.4% |         5.0% |      1.48× |
| typesafe-i18n                             | 3.84M |  260 ns |  266 ns | 0.4% |         3.2% |      2.46× |
| Paraglide JS (compiled functions)         | 2.12M |  471 ns |  477 ns | 0.4% |         6.4% |      4.44× |
| use-intl (next-intl core)                 | 1.06M |  943 ns |  959 ns | 0.7% |         4.9% |      8.89× |
| Lingui (compiled catalogs)                |  705K | 1.42 µs | 1.44 µs | 0.9% |         5.2% |     13.39× |
| i18next                                   |  648K | 1.54 µs | 1.58 µs | 0.9% |         4.6% |     14.56× |
| i18next + i18next-icu                     |  468K | 2.14 µs | 2.17 µs | 7.4% |         3.2% |     20.18× |
| @formatjs/intl (runtime parse)            |  169K | 5.93 µs | 5.97 µs | 0.8% |         3.5% |     55.92× |
| @formatjs/intl (`formatjs compile --ast`) |  156K | 6.39 µs | 6.44 µs | 0.3% |         5.0% |     60.31× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 68.7M | 14.6 ns | 14.9 ns | 0.4% |        12.3% |      1.00× |
| rosetta (baseline)                        | 50.8M | 19.7 ns | 20.2 ns | 0.8% |         1.4% |      1.35× |
| typedintl (simple syntax)                 | 21.8M | 45.9 ns | 46.8 ns | 0.2% |        13.6% |      3.15× |
| typedintl (namespace modules)             | 14.4M | 69.3 ns | 72.7 ns | 0.4% |         7.6% |      4.76× |
| typedintl (ICU, runtime parser)           | 13.8M | 72.7 ns | 77.0 ns | 0.5% |         9.0% |      4.99× |
| typedintl (ICU, precompiled)              | 13.7M | 73.1 ns | 75.0 ns | 0.3% |        10.2% |      5.02× |
| Lingui (compiled catalogs)                | 4.33M |  231 ns |  234 ns | 0.4% |         3.0% |     15.87× |
| use-intl (next-intl core)                 | 2.70M |  371 ns |  377 ns | 0.4% |         1.5% |     25.46× |
| i18next + i18next-icu                     | 1.79M |  558 ns |  565 ns | 0.6% |         7.3% |     38.35× |
| typesafe-i18n                             | 1.62M |  617 ns |  632 ns | 0.6% |         3.2% |     42.39× |
| i18next                                   | 1.52M |  658 ns |  671 ns | 0.6% |         3.6% |     45.18× |
| @formatjs/intl (runtime parse)            |  209K | 4.77 µs | 4.80 µs | 0.5% |         6.5% |    327.97× |
| @formatjs/intl (`formatjs compile --ast`) |  192K | 5.20 µs | 5.32 µs | 0.9% |         4.5% |    357.04× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        | 1.49M |   672 ns |   688 ns | 0.6% |         2.0% |      1.00× |
| typedintl (namespace modules)             | 1.37M |   728 ns |   740 ns | 0.5% |         2.4% |      1.08× |
| typedintl (ICU, precompiled)              | 1.37M |   729 ns |   743 ns | 0.6% |         4.3% |      1.08× |
| typedintl (ICU, runtime parser)           | 1.34M |   748 ns |   765 ns | 0.7% |         1.8% |      1.11× |
| typesafe-i18n                             | 1.15M |   872 ns |   886 ns | 0.5% |         5.6% |      1.30× |
| Lingui (compiled catalogs)                |  778K |  1.29 µs |  1.30 µs | 0.5% |         5.2% |      1.91× |
| typedintl (simple syntax)                 |  765K |  1.31 µs |  1.32 µs | 0.5% |         4.7% |      1.94× |
| use-intl (next-intl core)                 |  611K |  1.64 µs |  1.66 µs | 2.8% |         2.7% |      2.43× |
| i18next + i18next-icu                     |  420K |  2.38 µs |  2.43 µs | 1.1% |         5.5% |      3.54× |
| i18next                                   |  193K |  5.17 µs |  5.24 µs | 0.8% |         9.1% |      7.69× |
| @formatjs/intl (runtime parse)            |  147K |  6.80 µs |  6.87 µs | 2.1% |         0.8% |     10.11× |
| @formatjs/intl (`formatjs compile --ast`) |  141K |  7.12 µs |  7.16 µs | 0.6% |         5.2% |     10.58× |
| Paraglide JS (compiled functions)         | 46.5K | 21.49 µs | 21.75 µs | 0.6% |         2.3% |     31.95× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 20.4M | 49.1 ns | 53.4 ns | 0.5% |         6.7% |      1.00× |
| typedintl (namespace modules)             | 11.8M | 84.7 ns | 89.4 ns | 1.6% |         8.4% |      1.73× |
| typedintl (ICU, runtime parser)           | 10.9M | 92.1 ns | 96.1 ns | 2.8% |        27.9% |      1.88× |
| typedintl (ICU, precompiled)              | 10.8M | 92.5 ns | 97.4 ns | 0.6% |         8.0% |      1.88× |
| typedintl (simple syntax)                 | 3.55M |  282 ns |  290 ns | 0.7% |         2.6% |      5.74× |
| use-intl (next-intl core)                 | 2.57M |  388 ns |  395 ns | 0.7% |         5.9% |      7.91× |
| @formatjs/intl (runtime parse)            |  206K | 4.85 µs | 4.88 µs | 0.4% |         1.8% |     98.85× |
| @formatjs/intl (`formatjs compile --ast`) |  195K | 5.13 µs | 5.26 µs | 1.2% |         2.4% |    104.50× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1384.7M |   0.7 ns |   0.7 ns | 0.3% |         7.1% |      1.00× |
| use-intl (next-intl core)                 |   56.5M |  17.7 ns |  18.3 ns | 0.5% |         5.1% |     24.51× |
| typedintl (simple syntax)                 |   25.6M |  39.0 ns |  39.8 ns | 0.2% |        15.5% |     54.05× |
| typedintl (namespace modules)             |   25.1M |  39.8 ns |  40.9 ns | 0.3% |         2.9% |     55.16× |
| typedintl (ICU, runtime parser)           |   21.9M |  45.7 ns |  46.9 ns | 0.3% |        26.2% |     63.32× |
| typedintl (ICU, precompiled)              |   21.8M |  45.9 ns |  47.5 ns | 0.3% |         6.2% |     63.58× |
| typesafe-i18n                             |   17.2M |  58.2 ns |  61.2 ns | 0.5% |       161.1% |     80.66× |
| Lingui (compiled catalogs)                |   17.0M |  58.8 ns |  62.0 ns | 0.5% |         2.1% |     81.43× |
| i18next + i18next-icu                     |   1.60M |   625 ns |   635 ns | 2.3% |         2.8% |    866.11× |
| i18next                                   |   1.38M |   725 ns |   747 ns | 1.4% |         2.9% |   1004.35× |
| @formatjs/intl (runtime parse)            |    101K |  9.87 µs |  9.99 µs | 1.4% |         1.8% |  13668.84× |
| @formatjs/intl (`formatjs compile --ast`) |   99.4K | 10.06 µs | 10.08 µs | 0.4% |         1.7% |  13925.89× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 11.8M |  84.5 ns |  86.8 ns | 0.4% |         4.2% |      1.00× |
| typedintl (ICU, runtime parser)           | 11.0M |  91.2 ns |  94.5 ns | 0.4% |         6.3% |      1.08× |
| typedintl (ICU, precompiled)              | 10.7M |  93.1 ns |  96.8 ns | 0.5% |         2.2% |      1.10× |
| Paraglide JS (compiled functions)         | 10.5M |  95.5 ns |   100 ns | 0.4% |         5.3% |      1.13× |
| typedintl (namespace modules)             | 8.68M |   115 ns |   119 ns | 0.4% |         4.2% |      1.36× |
| rosetta (baseline)                        | 7.97M |   125 ns |   130 ns | 1.9% |        10.6% |      1.48× |
| Lingui (compiled catalogs)                | 2.26M |   442 ns |   452 ns | 0.6% |         3.5% |      5.23× |
| use-intl (next-intl core)                 | 1.26M |   795 ns |   813 ns | 1.4% |       132.1% |      9.40× |
| i18next + i18next-icu                     |  490K |  2.04 µs |  2.07 µs | 0.8% |         5.2% |     24.16× |
| @formatjs/intl (`formatjs compile --ast`) |  458K |  2.18 µs |  2.25 µs | 4.5% |       101.3% |     25.84× |
| i18next                                   |  454K |  2.20 µs |  2.24 µs | 0.8% |         4.1% |     26.08× |
| typesafe-i18n                             |  210K |  4.75 µs |  4.78 µs | 0.9% |         3.8% |     56.24× |
| @formatjs/intl (runtime parse)            | 85.7K | 11.66 µs | 11.71 µs | 0.4% |         3.5% |    138.00× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 17.4M |  57.5 ns |  61.1 ns | 0.5% |         6.3% |      1.00× |
| rosetta (baseline)                        | 2.91M |   344 ns |   353 ns | 0.6% |         4.6% |      5.99× |
| Lingui (compiled catalogs)                | 1.74M |   576 ns |   582 ns | 0.3% |         4.7% |     10.02× |
| typedintl (simple syntax)                 | 1.09M |   919 ns |   943 ns | 0.8% |         8.3% |     15.99× |
| typedintl (ICU, precompiled)              |  797K |  1.25 µs |  1.29 µs | 1.2% |         6.1% |     21.83× |
| typedintl (ICU, runtime parser)           |  575K |  1.74 µs |  1.77 µs | 0.9% |        10.9% |     30.28× |
| use-intl (next-intl core)                 |  165K |  6.05 µs |  6.98 µs | 3.7% |        18.3% |    105.32× |
| @formatjs/intl (`formatjs compile --ast`) |  102K |  9.85 µs | 10.01 µs | 2.1% |        10.4% |    171.43× |
| @formatjs/intl (runtime parse)            | 91.0K | 10.99 µs | 12.14 µs | 3.3% |         8.7% |    191.17× |
| i18next                                   | 68.3K | 14.65 µs | 14.87 µs | 0.9% |         4.7% |    254.91× |
| i18next + i18next-icu                     | 64.2K | 15.57 µs | 15.71 µs | 1.2% |         8.7% |    271.03× |
| typesafe-i18n                             | 32.7K | 30.60 µs | 31.20 µs | 0.6% |         3.8% |    532.58× |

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
| typedintl (namespace modules)             |     63.0 kB |    21.6 kB | 19.3 kB |    93.4 kB |    26.0 kB | 21.0 kB |         4.4 kB |
| typedintl (simple syntax)                 |     11.1 kB |     4.9 kB |  4.5 kB |    41.6 kB |     8.5 kB |  6.1 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     47.8 kB |    16.0 kB | 14.4 kB |    78.5 kB |    19.7 kB | 16.0 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     19.9 kB |     8.1 kB |  7.5 kB |    56.5 kB |    12.3 kB |  9.3 kB |         4.1 kB |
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
| Paraglide JS (compiled functions)         |   33.8 MiB |             33.9 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |      Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |   70 ms |     279 ms | 209 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |   68 ms |     212 ms | 145 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |   72 ms |     218 ms | 146 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |   70 ms |     293 ms | 223 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |   73 ms |     681 ms | 608 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |   70 ms |     643 ms | 572 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |   68 ms |     296 ms | 228 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   69 ms |     143 ms |  75 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   67 ms |     176 ms | 110 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |  total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | -----: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 1.00 s | 1.27 s | 1652 MiB |      4,122,440 |             +33% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 0.75 s | 1.07 s | 1640 MiB |      4,450,488 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 4.72 s | 6.03 s | 2006 MiB |      3,008,981 |             +15% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 4.12 s | 5.44 s | 1997 MiB |      3,197,166 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         44,430 B |          13,501 B |          1 |                   175 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.9× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 |  4.4 ms |  4.7 ms |        4.4 µs |
|      4,000 | 17.5 ms | 18.9 ms |        4.4 µs |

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
