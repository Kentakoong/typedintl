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

Last run: 2026-12-19 · Intel(R) Xeon(R) Gold 6242 CPU @ 2.80GHz (64 cores, 123 GiB) · linux 7.0.0-48-generic (x64) · Node v24.22.2 · typedintl `614e7ba` · 5 rounds · load average [17.69,59.65,100.6] → [7.94,11.98,49.75]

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

| Library                                   |    simple |    nested |   interp. |    plural |    select | num+date |      rich |   fallback |    switch | cold start |
| ----------------------------------------- | --------: | --------: | --------: | --------: | --------: | -------: | --------: | ---------: | --------: | ---------: |
| typedintl (namespace modules)             |     8.11M |     8.52M |     2.75M |     2.69M |     3.66M |     478K |     3.37M |      5.03M |     2.46M |        n/a |
| typedintl (simple syntax)                 |     16.6M |     11.2M |     2.36M | **3.22M** |     8.32M |     281K |     1.29M |      10.1M | **4.44M** |       360K |
| typedintl (ICU, runtime parser)           |     12.9M |     10.2M |     3.26M |     2.98M |     4.51M |     513K |     3.79M |      8.24M |     3.57M |       212K |
| typedintl (ICU, precompiled)              |     13.5M |     10.7M |     3.17M |     2.91M |     4.36M |     505K |     3.44M |      8.07M |     3.64M |       260K |
| i18next                                   |      558K |      534K |      323K |      205K |      490K |    58.6K |       n/a |       448K |      148K |      26.6K |
| i18next + i18next-icu                     |      665K |      606K |      484K |      148K |      585K |     121K |       n/a |       502K |      160K |      11.9K |
| @formatjs/intl (runtime parse)            |     90.8K |     89.7K |     87.3K |     69.6K |     87.8K |    58.2K |     88.4K |      57.4K |     33.1K |      32.5K |
| @formatjs/intl (`formatjs compile --ast`) | **38.1M** | **34.4M** |     79.5K |     66.2K |     80.5K |    54.6K |     80.6K |      55.7K |      168K |      37.6K |
| use-intl (next-intl core)                 |     20.2M |     3.75M |     1.00M |      403K |     1.28M |     214K |     1.04M |      21.6M |      205K |      49.8K |
| Lingui (compiled catalogs)                |     5.61M |     5.36M |     2.47M |      191K |     1.27M |     224K |       n/a |      5.44M |     1.08M |       719K |
| Paraglide JS (compiled functions)         |     24.9M |     25.0M | **13.0M** |      758K | **24.4M** |    16.1K | **6.96M** | **608.3M** |     3.31M |  **5.58M** |
| typesafe-i18n                             |     5.71M |      799K |     2.89M |     1.39M |      521K |     388K |       n/a |      5.57M |     58.0K |      10.9K |
| rosetta (baseline)                        |     6.46M |     4.72M |      925K |     2.89M |     16.6M | **514K** |       n/a |        n/a |     2.57M |       882K |

<details><summary>Simple key</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 38.1M |  26.2 ns |  27.3 ns | 0.3% |         8.3% |      1.00× |
| Paraglide JS (compiled functions)         | 24.9M |  40.2 ns |  42.1 ns | 1.2% |        15.1% |      1.53× |
| use-intl (next-intl core)                 | 20.2M |  49.5 ns |  52.1 ns | 1.2% |        10.4% |      1.89× |
| typedintl (simple syntax)                 | 16.6M |  60.1 ns |  61.5 ns | 0.3% |        14.9% |      2.29× |
| typedintl (ICU, precompiled)              | 13.5M |  74.3 ns |  75.6 ns | 0.3% |        13.5% |      2.84× |
| typedintl (ICU, runtime parser)           | 12.9M |  77.3 ns |  78.2 ns | 0.2% |        12.2% |      2.95× |
| typedintl (namespace modules)             | 8.11M |   123 ns |   125 ns | 0.2% |         9.7% |      4.71× |
| rosetta (baseline)                        | 6.46M |   155 ns |   161 ns | 0.8% |         8.2% |      5.91× |
| typesafe-i18n                             | 5.71M |   175 ns |   181 ns | 1.4% |        10.7% |      6.68× |
| Lingui (compiled catalogs)                | 5.61M |   178 ns |   188 ns | 1.9% |        14.6% |      6.80× |
| i18next + i18next-icu                     |  665K |  1.50 µs |  1.55 µs | 3.5% |        15.5% |     57.38× |
| i18next                                   |  558K |  1.79 µs |  1.81 µs | 3.5% |        12.2% |     68.39× |
| @formatjs/intl (runtime parse)            | 90.8K | 11.01 µs | 11.04 µs | 0.8% |         3.0% |    420.02× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 34.4M |  29.1 ns |  30.4 ns | 0.7% |         4.2% |      1.00× |
| Paraglide JS (compiled functions)         | 25.0M |  40.1 ns |  41.8 ns | 0.9% |        18.7% |      1.38× |
| typedintl (simple syntax)                 | 11.2M |  89.2 ns |  91.4 ns | 0.3% |        10.4% |      3.07× |
| typedintl (ICU, precompiled)              | 10.7M |  93.8 ns |  96.2 ns | 0.4% |         9.8% |      3.22× |
| typedintl (ICU, runtime parser)           | 10.2M |  98.5 ns |   101 ns | 0.3% |         6.1% |      3.39× |
| typedintl (namespace modules)             | 8.52M |   117 ns |   120 ns | 0.4% |         9.7% |      4.04× |
| Lingui (compiled catalogs)                | 5.36M |   187 ns |   198 ns | 1.6% |        17.1% |      6.42× |
| rosetta (baseline)                        | 4.72M |   212 ns |   216 ns | 0.7% |        18.5% |      7.28× |
| use-intl (next-intl core)                 | 3.75M |   267 ns |   275 ns | 1.2% |         7.7% |      9.17× |
| typesafe-i18n                             |  799K |  1.25 µs |  1.27 µs | 2.0% |         7.0% |     43.04× |
| i18next + i18next-icu                     |  606K |  1.65 µs |  1.66 µs | 2.3% |         7.3% |     56.75× |
| i18next                                   |  534K |  1.87 µs |  1.94 µs | 3.9% |        15.4% |     64.37× |
| @formatjs/intl (runtime parse)            | 89.7K | 11.15 µs | 11.20 µs | 0.4% |         3.5% |    383.32× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 13.0M |  76.7 ns |  80.0 ns | 1.3% |        10.1% |      1.00× |
| typedintl (ICU, runtime parser)           | 3.26M |   307 ns |   315 ns | 1.5% |         7.8% |      4.00× |
| typedintl (ICU, precompiled)              | 3.17M |   316 ns |   332 ns | 1.5% |        12.4% |      4.12× |
| typesafe-i18n                             | 2.89M |   346 ns |   359 ns | 1.7% |        27.7% |      4.51× |
| typedintl (namespace modules)             | 2.75M |   364 ns |   381 ns | 1.5% |        10.2% |      4.75× |
| Lingui (compiled catalogs)                | 2.47M |   405 ns |   417 ns | 2.9% |        22.6% |      5.28× |
| typedintl (simple syntax)                 | 2.36M |   423 ns |   433 ns | 1.3% |         4.1% |      5.52× |
| use-intl (next-intl core)                 | 1.00M |   997 ns |  1.03 µs | 1.7% |        13.9% |     13.00× |
| rosetta (baseline)                        |  925K |  1.08 µs |  1.11 µs | 1.9% |         7.9% |     14.10× |
| i18next + i18next-icu                     |  484K |  2.07 µs |  2.09 µs | 3.3% |         6.6% |     26.97× |
| i18next                                   |  323K |  3.10 µs |  3.15 µs | 2.7% |         5.2% |     40.44× |
| @formatjs/intl (runtime parse)            | 87.3K | 11.46 µs | 11.51 µs | 0.4% |         6.1% |    149.42× |
| @formatjs/intl (`formatjs compile --ast`) | 79.5K | 12.58 µs | 12.74 µs | 1.3% |         9.7% |    164.10× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 3.22M |   311 ns |   320 ns | 1.0% |         9.1% |      1.00× |
| typedintl (ICU, runtime parser)           | 2.98M |   335 ns |   349 ns | 1.5% |        13.1% |      1.08× |
| typedintl (ICU, precompiled)              | 2.91M |   344 ns |   352 ns | 1.6% |         9.9% |      1.11× |
| rosetta (baseline)                        | 2.89M |   346 ns |   360 ns | 0.8% |        22.8% |      1.12× |
| typedintl (namespace modules)             | 2.69M |   372 ns |   388 ns | 1.4% |        35.5% |      1.20× |
| typesafe-i18n                             | 1.39M |   719 ns |   737 ns | 1.8% |        20.7% |      2.32× |
| Paraglide JS (compiled functions)         |  758K |  1.32 µs |  1.36 µs | 2.2% |        16.1% |      4.25× |
| use-intl (next-intl core)                 |  403K |  2.48 µs |  2.53 µs | 2.5% |        13.0% |      8.00× |
| i18next                                   |  205K |  4.89 µs |  5.06 µs | 1.6% |        12.1% |     15.75× |
| Lingui (compiled catalogs)                |  191K |  5.24 µs |  5.29 µs | 1.5% |        10.7% |     16.86× |
| i18next + i18next-icu                     |  148K |  6.77 µs |  7.02 µs | 2.7% |        11.9% |     21.79× |
| @formatjs/intl (runtime parse)            | 69.6K | 14.36 µs | 14.57 µs | 1.4% |         7.0% |     46.24× |
| @formatjs/intl (`formatjs compile --ast`) | 66.2K | 15.09 µs | 15.48 µs | 0.8% |        28.5% |     48.61× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 24.4M |  41.0 ns |  43.6 ns | 1.2% |        23.6% |      1.00× |
| rosetta (baseline)                        | 16.6M |  60.4 ns |  62.8 ns | 0.8% |         6.7% |      1.47× |
| typedintl (simple syntax)                 | 8.32M |   120 ns |   122 ns | 0.3% |         6.0% |      2.93× |
| typedintl (ICU, runtime parser)           | 4.51M |   222 ns |   231 ns | 1.3% |         5.5% |      5.41× |
| typedintl (ICU, precompiled)              | 4.36M |   229 ns |   240 ns | 1.2% |        37.7% |      5.59× |
| typedintl (namespace modules)             | 3.66M |   273 ns |   285 ns | 1.5% |         7.9% |      6.66× |
| use-intl (next-intl core)                 | 1.28M |   784 ns |   795 ns | 1.7% |         3.2% |     19.10× |
| Lingui (compiled catalogs)                | 1.27M |   784 ns |   790 ns | 3.3% |         7.1% |     19.12× |
| i18next + i18next-icu                     |  585K |  1.71 µs |  1.74 µs | 3.5% |         7.4% |     41.66× |
| typesafe-i18n                             |  521K |  1.92 µs |  1.96 µs | 1.8% |         9.8% |     46.74× |
| i18next                                   |  490K |  2.04 µs |  2.13 µs | 3.4% |         7.1% |     49.79× |
| @formatjs/intl (runtime parse)            | 87.8K | 11.38 µs | 11.46 µs | 1.2% |         3.5% |    277.47× |
| @formatjs/intl (`formatjs compile --ast`) | 80.5K | 12.41 µs | 12.48 µs | 0.3% |         3.4% |    302.58× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        |  514K |  1.94 µs |  1.97 µs | 1.1% |        40.3% |      1.00× |
| typedintl (ICU, runtime parser)           |  513K |  1.95 µs |  2.18 µs | 3.9% |         5.4% |      1.00× |
| typedintl (ICU, precompiled)              |  505K |  1.98 µs |  2.01 µs | 1.6% |         6.4% |      1.02× |
| typedintl (namespace modules)             |  478K |  2.09 µs |  2.14 µs | 1.5% |         2.5% |      1.08× |
| typesafe-i18n                             |  388K |  2.57 µs |  2.64 µs | 2.0% |        50.3% |      1.32× |
| typedintl (simple syntax)                 |  281K |  3.56 µs |  3.68 µs | 1.2% |         9.3% |      1.83× |
| Lingui (compiled catalogs)                |  224K |  4.47 µs |  4.55 µs | 1.4% |         5.5% |      2.30× |
| use-intl (next-intl core)                 |  214K |  4.67 µs |  4.73 µs | 2.3% |         6.4% |      2.40× |
| i18next + i18next-icu                     |  121K |  8.30 µs |  8.46 µs | 2.5% |         3.4% |      4.27× |
| i18next                                   | 58.6K | 17.07 µs | 17.59 µs | 2.0% |         9.3% |      8.78× |
| @formatjs/intl (runtime parse)            | 58.2K | 17.19 µs | 17.41 µs | 1.0% |        25.7% |      8.84× |
| @formatjs/intl (`formatjs compile --ast`) | 54.6K | 18.33 µs | 18.40 µs | 0.9% |        17.9% |      9.43× |
| Paraglide JS (compiled functions)         | 16.1K | 61.93 µs | 65.18 µs | 0.5% |         9.0% |     31.85× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 6.96M |   144 ns |   160 ns | 1.8% |        10.0% |      1.00× |
| typedintl (ICU, runtime parser)           | 3.79M |   264 ns |   282 ns | 1.7% |        12.6% |      1.84× |
| typedintl (ICU, precompiled)              | 3.44M |   291 ns |   308 ns | 2.4% |         4.8% |      2.02× |
| typedintl (namespace modules)             | 3.37M |   297 ns |   314 ns | 2.4% |         9.1% |      2.07× |
| typedintl (simple syntax)                 | 1.29M |   776 ns |   794 ns | 2.0% |         7.2% |      5.40× |
| use-intl (next-intl core)                 | 1.04M |   960 ns |   978 ns | 2.0% |         8.1% |      6.68× |
| @formatjs/intl (runtime parse)            | 88.4K | 11.31 µs | 11.52 µs | 1.2% |         5.5% |     78.70× |
| @formatjs/intl (`formatjs compile --ast`) | 80.6K | 12.41 µs | 12.49 µs | 1.3% |         3.9% |     86.35× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 608.3M |   1.6 ns |   1.7 ns | 1.0% |         2.5% |      1.00× |
| use-intl (next-intl core)                 |  21.6M |  46.3 ns |  49.1 ns | 1.1% |         8.0% |     28.14× |
| typedintl (simple syntax)                 |  10.1M |  98.7 ns |   100 ns | 0.3% |         5.4% |     60.02× |
| typedintl (ICU, runtime parser)           |  8.24M |   121 ns |   124 ns | 0.4% |         9.3% |     73.84× |
| typedintl (ICU, precompiled)              |  8.07M |   124 ns |   127 ns | 0.4% |         7.5% |     75.41× |
| typesafe-i18n                             |  5.57M |   179 ns |   189 ns | 1.8% |         5.4% |    109.17× |
| Lingui (compiled catalogs)                |  5.44M |   184 ns |   197 ns | 2.0% |        10.5% |    111.78× |
| typedintl (namespace modules)             |  5.03M |   199 ns |   203 ns | 0.5% |        10.1% |    121.03× |
| i18next + i18next-icu                     |   502K |  1.99 µs |  2.01 µs | 1.5% |         5.2% |   1211.41× |
| i18next                                   |   448K |  2.23 µs |  2.26 µs | 1.6% |        13.2% |   1357.33× |
| @formatjs/intl (runtime parse)            |  57.4K | 17.43 µs | 17.80 µs | 1.5% |         7.8% |  10603.04× |
| @formatjs/intl (`formatjs compile --ast`) |  55.7K | 17.95 µs | 18.27 µs | 1.2% |         5.6% |  10919.37× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 4.44M |   225 ns |   234 ns |  1.4% |        35.0% |      1.00× |
| typedintl (ICU, precompiled)              | 3.64M |   275 ns |   283 ns |  1.5% |         9.6% |      1.22× |
| typedintl (ICU, runtime parser)           | 3.57M |   280 ns |   287 ns |  1.7% |         5.9% |      1.24× |
| Paraglide JS (compiled functions)         | 3.31M |   302 ns |   316 ns |  1.6% |        10.7% |      1.34× |
| rosetta (baseline)                        | 2.57M |   389 ns |   402 ns |  2.8% |         8.5% |      1.73× |
| typedintl (namespace modules)             | 2.46M |   407 ns |   426 ns |  0.9% |        14.3% |      1.80× |
| Lingui (compiled catalogs)                | 1.08M |   924 ns |   933 ns |  1.4% |        11.0% |      4.10× |
| use-intl (next-intl core)                 |  205K |  4.89 µs |  6.08 µs | 13.5% |         5.9% |     21.68× |
| @formatjs/intl (`formatjs compile --ast`) |  168K |  5.94 µs |  6.79 µs |  4.2% |        39.1% |     26.36× |
| i18next + i18next-icu                     |  160K |  6.25 µs |  6.43 µs |  1.5% |        28.1% |     27.74× |
| i18next                                   |  148K |  6.76 µs |  6.91 µs |  0.9% |        12.6% |     30.00× |
| typesafe-i18n                             | 58.0K | 17.23 µs | 18.25 µs |  4.4% |         7.9% |     76.42× |
| @formatjs/intl (runtime parse)            | 33.1K | 30.25 µs | 31.87 µs |  1.6% |         0.8% |    134.18× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 5.58M |   179 ns |   191 ns | 1.4% |        10.6% |      1.00× |
| rosetta (baseline)                        |  882K |  1.13 µs |  1.15 µs | 1.1% |         5.3% |      6.33× |
| Lingui (compiled catalogs)                |  719K |  1.39 µs |  1.41 µs | 2.1% |        13.2% |      7.77× |
| typedintl (simple syntax)                 |  360K |  2.78 µs |  2.85 µs | 0.9% |        24.9% |     15.50× |
| typedintl (ICU, precompiled)              |  260K |  3.85 µs |  3.93 µs | 1.1% |        22.5% |     21.49× |
| typedintl (ICU, runtime parser)           |  212K |  4.71 µs |  4.80 µs | 0.8% |        18.8% |     26.28× |
| use-intl (next-intl core)                 | 49.8K | 20.09 µs | 22.82 µs | 4.7% |        20.9% |    112.13× |
| @formatjs/intl (`formatjs compile --ast`) | 37.6K | 26.57 µs | 28.27 µs | 3.4% |        28.0% |    148.35× |
| @formatjs/intl (runtime parse)            | 32.5K | 30.79 µs | 31.62 µs | 3.8% |        22.3% |    171.88× |
| i18next                                   | 26.6K | 37.57 µs | 52.11 µs | 9.0% |        23.7% |    209.74× |
| i18next + i18next-icu                     | 11.9K | 83.73 µs | 94.18 µs | 8.1% |         4.9% |    467.40× |
| typesafe-i18n                             | 10.9K | 91.75 µs | 99.75 µs | 1.7% |         6.0% |    512.21× |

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
| typedintl (namespace modules)             |     62.6 kB |    21.4 kB | 19.2 kB |    92.9 kB |    25.8 kB | 20.8 kB |         4.4 kB |
| typedintl (simple syntax)                 |     10.8 kB |     4.7 kB |  4.3 kB |    41.3 kB |     8.3 kB |  5.9 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     47.5 kB |    15.8 kB | 14.3 kB |    78.2 kB |    19.5 kB | 15.8 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     19.6 kB |     8.0 kB |  7.4 kB |    56.2 kB |    12.1 kB |  9.2 kB |         4.1 kB |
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
| typedintl (namespace modules)             |    3.2 MiB |              6.0 MiB |
| typedintl (simple syntax)                 |    2.3 MiB |              2.6 MiB |
| typedintl (ICU, runtime parser)           |    2.2 MiB |              4.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              5.2 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.3 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.5 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             17.6 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.4 MiB |             33.4 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |       Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |  191 ms |     836 ms |  644 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |  184 ms |     579 ms |  395 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  185 ms |     644 ms |  459 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  174 ms |     867 ms |  693 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  194 ms |    2019 ms | 1825 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  184 ms |    1557 ms | 1373 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  182 ms |     778 ms |  596 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |  177 ms |     383 ms |  206 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |  173 ms |     394 ms |  221 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |   check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | ------: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          |  2.94 s |  3.31 s | 1649 MiB |      4,122,440 |             +44% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          |  2.04 s |  2.44 s | 1638 MiB |      4,450,488 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 13.58 s | 17.73 s | 2039 MiB |      3,008,981 |             +18% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 11.49 s | 15.67 s | 1954 MiB |      3,197,166 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         44,069 B |          13,328 B |          1 |                   175 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.5× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 15.5 ms | 16.5 ms |       15.5 µs |
|      4,000 | 53.7 ms | 55.8 ms |       13.4 µs |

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
