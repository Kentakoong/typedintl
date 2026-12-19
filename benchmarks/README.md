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

Last run: 2026-12-19 · Apple M4 Pro (14 cores, 48 GiB) · darwin 27.3.0 (arm64) · Node v24.22.0 · typedintl `aa65ece` · 5 rounds · load average [12.57,13.57,21.05] → [10.5,9.16,15.41]

Versions: `@typedintl/core@0.4.2`, `@typedintl/cli@0.4.1`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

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
| typedintl (namespace modules)             |     39.2M |     41.9M |     10.8M | **9.31M** |     14.4M |     1.39M |     12.6M |       26.9M |     9.36M |        n/a |
| typedintl (simple syntax)                 |     42.8M |     26.5M |     6.77M |     8.37M |     21.9M |      780K |     3.61M |       25.7M | **11.9M** |      1.09M |
| typedintl (ICU, runtime parser)           |     37.8M |     27.8M |     10.2M |     8.91M |     14.1M |     1.38M |     11.8M |       22.3M |     10.8M |       567K |
| typedintl (ICU, precompiled)              |     37.5M |     28.1M |     9.97M |     8.31M |     12.6M |     1.36M |     10.3M |       21.6M |     10.7M |       802K |
| i18next                                   |     1.72M |     1.60M |     1.04M |      646K |     1.54M |      194K |       n/a |       1.42M |      459K |      69.1K |
| i18next + i18next-icu                     |     2.01M |     1.88M |     1.54M |      472K |     1.83M |      422K |       n/a |       1.63M |      495K |      65.5K |
| @formatjs/intl (runtime parse)            |      223K |      221K |      210K |      169K |      210K |      151K |      207K |        102K |     86.9K |      93.7K |
| @formatjs/intl (`formatjs compile --ast`) | **85.3M** | **83.1M** |      196K |      153K |      193K |      139K |      195K |        101K |      462K |       103K |
| use-intl (next-intl core)                 |     57.2M |     10.4M |     2.70M |     1.04M |     2.73M |      614K |     2.60M |       56.5M |     1.29M |       151K |
| Lingui (compiled catalogs)                |     17.7M |     17.2M |     7.08M |      702K |     4.35M |      770K |       n/a |       16.9M |     2.30M |      1.76M |
| Paraglide JS (compiled functions)         |     71.3M |     70.6M | **35.9M** |     2.15M | **67.3M** |     48.7K | **19.7M** | **1365.3M** |     10.4M |  **17.4M** |
| typesafe-i18n                             |     17.4M |     2.55M |     8.35M |     3.92M |     1.64M |     1.20M |       n/a |       17.3M |      219K |      33.6K |
| rosetta (baseline)                        |     18.9M |     13.1M |     3.10M |     6.34M |     50.8M | **1.53M** |       n/a |         n/a |     8.11M |      2.89M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 85.3M | 11.7 ns | 11.8 ns | 0.2% |         1.1% |      1.00× |
| Paraglide JS (compiled functions)         | 71.3M | 14.0 ns | 14.2 ns | 0.3% |        12.4% |      1.20× |
| use-intl (next-intl core)                 | 57.2M | 17.5 ns | 17.6 ns | 0.4% |         2.9% |      1.49× |
| typedintl (simple syntax)                 | 42.8M | 23.3 ns | 24.0 ns | 0.2% |         7.0% |      1.99× |
| typedintl (namespace modules)             | 39.2M | 25.5 ns | 25.6 ns | 0.1% |        17.2% |      2.18× |
| typedintl (ICU, runtime parser)           | 37.8M | 26.5 ns | 26.9 ns | 0.1% |        12.4% |      2.26× |
| typedintl (ICU, precompiled)              | 37.5M | 26.7 ns | 27.2 ns | 0.1% |        11.9% |      2.27× |
| rosetta (baseline)                        | 18.9M | 53.0 ns | 55.2 ns | 0.3% |        10.0% |      4.52× |
| Lingui (compiled catalogs)                | 17.7M | 56.6 ns | 57.0 ns | 0.4% |         2.7% |      4.82× |
| typesafe-i18n                             | 17.4M | 57.5 ns | 60.4 ns | 0.3% |         1.5% |      4.90× |
| i18next + i18next-icu                     | 2.01M |  497 ns |  505 ns | 0.7% |         2.5% |     42.33× |
| i18next                                   | 1.72M |  580 ns |  589 ns | 0.5% |         4.5% |     49.43× |
| @formatjs/intl (runtime parse)            |  223K | 4.48 µs | 4.51 µs | 0.3% |         4.1% |    382.15× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 83.1M | 12.0 ns | 12.1 ns | 0.1% |         2.9% |      1.00× |
| Paraglide JS (compiled functions)         | 70.6M | 14.2 ns | 14.4 ns | 0.3% |        12.7% |      1.18× |
| typedintl (namespace modules)             | 41.9M | 23.9 ns | 24.2 ns | 0.1% |         3.2% |      1.98× |
| typedintl (ICU, precompiled)              | 28.1M | 35.6 ns | 36.1 ns | 0.1% |        11.2% |      2.96× |
| typedintl (ICU, runtime parser)           | 27.8M | 35.9 ns | 36.8 ns | 0.1% |        11.4% |      2.99× |
| typedintl (simple syntax)                 | 26.5M | 37.7 ns | 38.1 ns | 0.1% |        15.7% |      3.13× |
| Lingui (compiled catalogs)                | 17.2M | 58.1 ns | 58.6 ns | 0.4% |         2.0% |      4.83× |
| rosetta (baseline)                        | 13.1M | 76.4 ns | 80.4 ns | 0.4% |         4.1% |      6.35× |
| use-intl (next-intl core)                 | 10.4M | 96.6 ns | 99.4 ns | 0.3% |         2.3% |      8.03× |
| typesafe-i18n                             | 2.55M |  392 ns |  399 ns | 0.4% |         5.6% |     32.61× |
| i18next + i18next-icu                     | 1.88M |  531 ns |  536 ns | 0.4% |         5.2% |     44.09× |
| i18next                                   | 1.60M |  624 ns |  629 ns | 0.6% |         3.8% |     51.87× |
| @formatjs/intl (runtime parse)            |  221K | 4.52 µs | 4.54 µs | 0.2% |         2.6% |    375.82× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 35.9M | 27.9 ns | 28.9 ns | 0.3% |         4.0% |      1.00× |
| typedintl (namespace modules)             | 10.8M | 92.2 ns | 96.2 ns | 0.3% |        12.2% |      3.31× |
| typedintl (ICU, runtime parser)           | 10.2M | 98.1 ns |  102 ns | 0.3% |         8.8% |      3.52× |
| typedintl (ICU, precompiled)              | 9.97M |  100 ns |  105 ns | 0.4% |         7.9% |      3.60× |
| typesafe-i18n                             | 8.35M |  120 ns |  124 ns | 0.3% |         2.9% |      4.30× |
| Lingui (compiled catalogs)                | 7.08M |  141 ns |  143 ns | 0.5% |         1.7% |      5.07× |
| typedintl (simple syntax)                 | 6.77M |  148 ns |  151 ns | 0.3% |         2.9% |      5.31× |
| rosetta (baseline)                        | 3.10M |  322 ns |  326 ns | 0.3% |         4.0% |     11.56× |
| use-intl (next-intl core)                 | 2.70M |  371 ns |  376 ns | 0.3% |         2.0% |     13.31× |
| i18next + i18next-icu                     | 1.54M |  649 ns |  661 ns | 0.6% |         4.3% |     23.31× |
| i18next                                   | 1.04M |  959 ns |  971 ns | 0.6% |         4.3% |     34.43× |
| @formatjs/intl (runtime parse)            |  210K | 4.75 µs | 4.80 µs | 0.6% |         2.2% |    170.65× |
| @formatjs/intl (`formatjs compile --ast`) |  196K | 5.10 µs | 5.14 µs | 0.5% |         3.2% |    183.17× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 9.31M |  107 ns |  111 ns | 0.4% |         4.7% |      1.00× |
| typedintl (ICU, runtime parser)           | 8.91M |  112 ns |  115 ns | 0.4% |        12.0% |      1.05× |
| typedintl (simple syntax)                 | 8.37M |  119 ns |  123 ns | 0.4% |         4.8% |      1.11× |
| typedintl (ICU, precompiled)              | 8.31M |  120 ns |  124 ns | 0.3% |        10.2% |      1.12× |
| rosetta (baseline)                        | 6.34M |  158 ns |  165 ns | 0.4% |         4.6% |      1.47× |
| typesafe-i18n                             | 3.92M |  255 ns |  261 ns | 0.4% |         6.2% |      2.37× |
| Paraglide JS (compiled functions)         | 2.15M |  466 ns |  473 ns | 0.4% |         7.8% |      4.34× |
| use-intl (next-intl core)                 | 1.04M |  959 ns |  968 ns | 0.5% |         2.4% |      8.92× |
| Lingui (compiled catalogs)                |  702K | 1.42 µs | 1.44 µs | 0.4% |         5.1% |     13.27× |
| i18next                                   |  646K | 1.55 µs | 1.56 µs | 0.4% |         2.9% |     14.41× |
| i18next + i18next-icu                     |  472K | 2.12 µs | 2.15 µs | 0.6% |         2.1% |     19.72× |
| @formatjs/intl (runtime parse)            |  169K | 5.92 µs | 5.95 µs | 0.7% |         2.6% |     55.14× |
| @formatjs/intl (`formatjs compile --ast`) |  153K | 6.55 µs | 6.58 µs | 0.3% |         2.0% |     60.94× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 67.3M | 14.9 ns | 15.0 ns | 0.3% |        15.3% |      1.00× |
| rosetta (baseline)                        | 50.8M | 19.7 ns | 20.1 ns | 0.3% |         2.0% |      1.33× |
| typedintl (simple syntax)                 | 21.9M | 45.6 ns | 46.8 ns | 0.2% |        25.7% |      3.07× |
| typedintl (namespace modules)             | 14.4M | 69.4 ns | 72.4 ns | 0.4% |        12.9% |      4.67× |
| typedintl (ICU, runtime parser)           | 14.1M | 70.7 ns | 73.1 ns | 0.3% |        13.3% |      4.76× |
| typedintl (ICU, precompiled)              | 12.6M | 79.3 ns | 84.0 ns | 0.4% |         8.2% |      5.34× |
| Lingui (compiled catalogs)                | 4.35M |  230 ns |  232 ns | 0.3% |         2.9% |     15.45× |
| use-intl (next-intl core)                 | 2.73M |  366 ns |  371 ns | 0.4% |         1.9% |     24.65× |
| i18next + i18next-icu                     | 1.83M |  546 ns |  555 ns | 0.4% |         4.0% |     36.73× |
| typesafe-i18n                             | 1.64M |  609 ns |  616 ns | 0.3% |         2.1% |     40.94× |
| i18next                                   | 1.54M |  648 ns |  655 ns | 0.5% |         5.0% |     43.61× |
| @formatjs/intl (runtime parse)            |  210K | 4.75 µs | 4.77 µs | 0.5% |         3.9% |    319.70× |
| @formatjs/intl (`formatjs compile --ast`) |  193K | 5.18 µs | 5.27 µs | 0.6% |         3.0% |    348.83× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        | 1.53M |   655 ns |   667 ns | 0.5% |         3.7% |      1.00× |
| typedintl (namespace modules)             | 1.39M |   721 ns |   735 ns | 0.4% |         1.5% |      1.10× |
| typedintl (ICU, runtime parser)           | 1.38M |   726 ns |   737 ns | 0.5% |         2.6% |      1.11× |
| typedintl (ICU, precompiled)              | 1.36M |   737 ns |   746 ns | 0.5% |         2.3% |      1.13× |
| typesafe-i18n                             | 1.20M |   836 ns |   849 ns | 0.4% |         5.2% |      1.28× |
| typedintl (simple syntax)                 |  780K |  1.28 µs |  1.30 µs | 0.5% |         5.3% |      1.96× |
| Lingui (compiled catalogs)                |  770K |  1.30 µs |  1.31 µs | 0.4% |         4.8% |      1.98× |
| use-intl (next-intl core)                 |  614K |  1.63 µs |  1.65 µs | 0.6% |         6.2% |      2.49× |
| i18next + i18next-icu                     |  422K |  2.37 µs |  2.39 µs | 0.7% |         6.2% |      3.62× |
| i18next                                   |  194K |  5.15 µs |  5.18 µs | 0.6% |         3.7% |      7.87× |
| @formatjs/intl (runtime parse)            |  151K |  6.61 µs |  6.65 µs | 0.4% |         2.7% |     10.09× |
| @formatjs/intl (`formatjs compile --ast`) |  139K |  7.19 µs |  7.24 µs | 0.4% |         2.0% |     10.99× |
| Paraglide JS (compiled functions)         | 48.7K | 20.53 µs | 20.70 µs | 0.4% |         3.3% |     31.37× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 19.7M | 50.8 ns | 54.5 ns | 0.4% |         2.8% |      1.00× |
| typedintl (namespace modules)             | 12.6M | 79.2 ns | 83.3 ns | 0.4% |         7.7% |      1.56× |
| typedintl (ICU, runtime parser)           | 11.8M | 84.8 ns | 90.0 ns | 0.3% |         7.9% |      1.67× |
| typedintl (ICU, precompiled)              | 10.3M | 97.2 ns |  101 ns | 0.4% |         4.1% |      1.91× |
| typedintl (simple syntax)                 | 3.61M |  277 ns |  279 ns | 0.3% |         4.8% |      5.44× |
| use-intl (next-intl core)                 | 2.60M |  384 ns |  388 ns | 0.4% |         3.9% |      7.55× |
| @formatjs/intl (runtime parse)            |  207K | 4.83 µs | 4.86 µs | 0.4% |         2.3% |     94.95× |
| @formatjs/intl (`formatjs compile --ast`) |  195K | 5.13 µs | 5.17 µs | 0.4% |         1.2% |    100.83× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |  median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | ------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1365.3M |  0.7 ns |   0.8 ns | 0.2% |        11.1% |      1.00× |
| use-intl (next-intl core)                 |   56.5M | 17.7 ns |  18.3 ns | 0.4% |         4.4% |     24.15× |
| typedintl (namespace modules)             |   26.9M | 37.2 ns |  37.6 ns | 0.2% |         9.1% |     50.83× |
| typedintl (simple syntax)                 |   25.7M | 38.9 ns |  39.4 ns | 0.2% |        18.4% |     53.13× |
| typedintl (ICU, runtime parser)           |   22.3M | 44.9 ns |  45.7 ns | 0.2% |         6.2% |     61.35× |
| typedintl (ICU, precompiled)              |   21.6M | 46.2 ns |  47.2 ns | 0.2% |         3.9% |     63.11× |
| typesafe-i18n                             |   17.3M | 57.7 ns |  59.9 ns | 0.3% |         3.6% |     78.74× |
| Lingui (compiled catalogs)                |   16.9M | 59.2 ns |  60.0 ns | 0.4% |         2.4% |     80.83× |
| i18next + i18next-icu                     |   1.63M |  612 ns |   621 ns | 0.4% |         2.2% |    835.67× |
| i18next                                   |   1.42M |  703 ns |   711 ns | 0.7% |         2.6% |    959.42× |
| @formatjs/intl (runtime parse)            |    102K | 9.84 µs |  9.92 µs | 0.5% |         2.6% |  13428.40× |
| @formatjs/intl (`formatjs compile --ast`) |    101K | 9.93 µs | 10.00 µs | 0.8% |         2.7% |  13562.35× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 11.9M |  83.9 ns |  85.4 ns | 0.3% |         2.4% |      1.00× |
| typedintl (ICU, runtime parser)           | 10.8M |  92.6 ns |  94.1 ns | 0.3% |         2.9% |      1.10× |
| typedintl (ICU, precompiled)              | 10.7M |  93.5 ns |  96.7 ns | 0.3% |         2.1% |      1.12× |
| Paraglide JS (compiled functions)         | 10.4M |  95.9 ns |  98.6 ns | 0.3% |         6.3% |      1.14× |
| typedintl (namespace modules)             | 9.36M |   107 ns |   109 ns | 0.3% |         8.9% |      1.27× |
| rosetta (baseline)                        | 8.11M |   123 ns |   128 ns | 0.4% |         7.9% |      1.47× |
| Lingui (compiled catalogs)                | 2.30M |   435 ns |   442 ns | 0.3% |         4.3% |      5.19× |
| use-intl (next-intl core)                 | 1.29M |   776 ns |   899 ns | 8.8% |        16.3% |      9.26× |
| i18next + i18next-icu                     |  495K |  2.02 µs |  2.04 µs | 0.4% |         3.0% |     24.08× |
| @formatjs/intl (`formatjs compile --ast`) |  462K |  2.17 µs |  2.18 µs | 0.4% |         4.3% |     25.82× |
| i18next                                   |  459K |  2.18 µs |  2.19 µs | 0.5% |         4.1% |     25.99× |
| typesafe-i18n                             |  219K |  4.57 µs |  4.63 µs | 0.7% |         4.4% |     54.55× |
| @formatjs/intl (runtime parse)            | 86.9K | 11.51 µs | 11.62 µs | 0.3% |         2.5% |    137.29× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 17.4M |  57.3 ns |  60.5 ns | 0.3% |         5.9% |      1.00× |
| rosetta (baseline)                        | 2.89M |   346 ns |   349 ns | 0.3% |         1.8% |      6.04× |
| Lingui (compiled catalogs)                | 1.76M |   568 ns |   572 ns | 0.3% |         3.7% |      9.91× |
| typedintl (simple syntax)                 | 1.09M |   921 ns |   935 ns | 0.4% |         3.1% |     16.07× |
| typedintl (ICU, precompiled)              |  802K |  1.25 µs |  1.26 µs | 0.9% |         6.0% |     21.76× |
| typedintl (ICU, runtime parser)           |  567K |  1.76 µs |  1.78 µs | 0.5% |         3.3% |     30.78× |
| use-intl (next-intl core)                 |  151K |  6.62 µs |  6.72 µs | 2.3% |         5.6% |    115.44× |
| @formatjs/intl (`formatjs compile --ast`) |  103K |  9.69 µs |  9.76 µs | 0.4% |         2.8% |    169.06× |
| @formatjs/intl (runtime parse)            | 93.7K | 10.68 µs | 11.69 µs | 2.7% |         4.0% |    186.30× |
| i18next                                   | 69.1K | 14.47 µs | 14.69 µs | 0.8% |         3.0% |    252.52× |
| i18next + i18next-icu                     | 65.5K | 15.27 µs | 15.39 µs | 1.4% |         3.5% |    266.45× |
| typesafe-i18n                             | 33.6K | 29.80 µs | 30.29 µs | 0.7% |         2.8% |    519.93× |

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
| typedintl (simple syntax)                 |    2.3 MiB |              2.6 MiB |
| typedintl (ICU, runtime parser)           |    2.1 MiB |              4.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              5.2 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.9 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.7 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             17.6 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.8 MiB |             33.8 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |      Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |   71 ms |     280 ms | 210 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |   70 ms |     212 ms | 142 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |   73 ms |     216 ms | 144 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |   71 ms |     297 ms | 226 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |   75 ms |     701 ms | 626 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |   71 ms |     639 ms | 567 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |   70 ms |     298 ms | 228 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   68 ms |     146 ms |  78 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   66 ms |     174 ms | 108 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |  total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | -----: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 1.01 s | 1.25 s | 1652 MiB |      4,122,440 |             +32% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 0.77 s | 1.06 s | 1640 MiB |      4,450,488 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 4.62 s | 5.99 s | 2004 MiB |      3,008,981 |             +12% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 4.13 s | 5.45 s | 1991 MiB |      3,197,166 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         44,430 B |          13,517 B |          1 |                   175 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 4.1× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 |  4.3 ms |  4.3 ms |        4.3 µs |
|      4,000 | 17.6 ms | 18.3 ms |        4.4 µs |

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
