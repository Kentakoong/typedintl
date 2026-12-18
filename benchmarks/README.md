# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
```

It writes [`results/latest.json`](results/latest.json) (every number, the machine, Node and library versions) and regenerates the tables below. The committed results come from a local run (the machine and its load are recorded with them). The [Bench workflow](../.github/workflows/bench.yml) runs the same command on a GitHub-hosted runner on demand and uploads the results, without committing them.

## Interpreting a run

Compare libraries on the same machine and look at the spread before drawing conclusions from small differences. For an initial page load, check cold start and the bundle with messages. For repeated renders, start with the scenarios your app uses most.

Run `pnpm --filter @typedintl/benchmarks report` to regenerate both READMEs and the charts from the saved JSON. `pnpm check:benchmarks` checks for drift without timing anything. Use a full run for published comparisons. Filters and skipped stages produce partial results.

## Results

<!-- bench:results:start -->

Last run: 2026-12-18 · Apple M4 Pro (14 cores, 48 GiB) · darwin 27.3.0 (arm64) · Node v24.22.0 · typedintl `2222c4e` · 5 rounds · load average [13.39,15.46,18.47] → [13.96,14.23,16.54]

Versions: `@typedintl/core@0.3.0`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`.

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

### Runtime (operations per second, higher is better)

Best per-round median of each cell, as calls per second. **Bold** is the fastest in the column; `n/a` means the library has no such feature (reasons below); `✗` would mean the output check failed and the cell was excluded.

| Library                                   |    simple |    nested |   interp. |    plural |    select |  num+date |      rich |    fallback |    switch | cold start |
| ----------------------------------------- | --------: | --------: | --------: | --------: | --------: | --------: | --------: | ----------: | --------: | ---------: |
| typedintl (simple syntax)                 |     45.2M |     28.8M |     6.53M |     8.19M |     21.9M |      750K |     3.63M |       25.3M | **11.6M** |      1.17M |
| typedintl (ICU, runtime parser)           |     39.2M |     28.5M |     10.5M | **8.48M** |     14.8M |     1.35M |     11.0M |       21.6M |     10.9M |       574K |
| typedintl (ICU, precompiled)              |     37.8M |     29.4M |     9.94M |     8.03M |     13.4M |     1.36M |     10.7M |       21.8M |     11.0M |       857K |
| i18next                                   |     1.71M |     1.55M |      986K |      642K |     1.49M |      188K |       n/a |       1.41M |      445K |      71.4K |
| i18next + i18next-icu                     |     2.02M |     1.87M |     1.49M |      469K |     1.82M |      420K |       n/a |       1.59M |      493K |      62.9K |
| @formatjs/intl (runtime parse)            |      223K |      216K |      206K |      170K |      212K |      148K |      207K |        102K |     83.9K |      90.7K |
| @formatjs/intl (`formatjs compile --ast`) | **87.6M** | **83.5M** |      194K |      151K |      191K |      137K |      195K |       99.5K |      451K |       100K |
| use-intl (next-intl core)                 |     55.7M |     10.3M |     2.65M |     1.05M |     2.72M |      602K |     2.39M |       56.4M |     1.29M |       144K |
| Lingui (compiled catalogs)                |     17.7M |     17.2M |     7.06M |      684K |     4.29M |      776K |       n/a |       16.8M |     2.17M |      1.64M |
| Paraglide JS (compiled functions)         |     70.0M |     68.8M | **35.5M** |     2.07M | **69.1M** |     47.4K | **19.9M** | **1328.1M** |     10.4M |  **17.5M** |
| typesafe-i18n                             |     17.6M |     2.43M |     8.36M |     4.02M |     1.65M |     1.18M |       n/a |       17.2M |      215K |      32.4K |
| rosetta (baseline)                        |     17.5M |     12.9M |     3.06M |     6.25M |     50.9M | **1.50M** |       n/a |         n/a |     7.94M |      2.83M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 87.6M | 11.4 ns | 11.6 ns | 0.2% |         3.3% |      1.00× |
| Paraglide JS (compiled functions)         | 70.0M | 14.3 ns | 14.6 ns | 0.4% |        11.3% |      1.25× |
| use-intl (next-intl core)                 | 55.7M | 17.9 ns | 18.5 ns | 0.4% |         2.9% |      1.57× |
| typedintl (simple syntax)                 | 45.2M | 22.1 ns | 22.7 ns | 0.2% |        15.2% |      1.94× |
| typedintl (ICU, runtime parser)           | 39.2M | 25.5 ns | 26.3 ns | 0.2% |        42.8% |      2.23× |
| typedintl (ICU, precompiled)              | 37.8M | 26.5 ns | 27.3 ns | 0.2% |        62.9% |      2.32× |
| Lingui (compiled catalogs)                | 17.7M | 56.4 ns | 57.7 ns | 0.4% |         2.1% |      4.94× |
| typesafe-i18n                             | 17.6M | 57.0 ns | 58.8 ns | 0.3% |         7.0% |      4.99× |
| rosetta (baseline)                        | 17.5M | 57.2 ns | 59.0 ns | 0.3% |        26.7% |      5.01× |
| i18next + i18next-icu                     | 2.02M |  495 ns |  500 ns | 0.8% |         8.2% |     43.38× |
| i18next                                   | 1.71M |  586 ns |  601 ns | 0.8% |         4.7% |     51.33× |
| @formatjs/intl (runtime parse)            |  223K | 4.48 µs | 4.53 µs | 0.8% |        10.3% |    392.35× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 83.5M | 12.0 ns | 12.3 ns | 0.2% |         4.2% |      1.00× |
| Paraglide JS (compiled functions)         | 68.8M | 14.5 ns | 15.0 ns | 0.4% |         8.6% |      1.21× |
| typedintl (ICU, precompiled)              | 29.4M | 34.0 ns | 34.8 ns | 1.1% |        14.3% |      2.84× |
| typedintl (simple syntax)                 | 28.8M | 34.8 ns | 35.5 ns | 0.2% |        14.0% |      2.90× |
| typedintl (ICU, runtime parser)           | 28.5M | 35.1 ns | 36.1 ns | 0.2% |        10.1% |      2.93× |
| Lingui (compiled catalogs)                | 17.2M | 58.2 ns | 60.1 ns | 0.5% |         2.2% |      4.85× |
| rosetta (baseline)                        | 12.9M | 77.3 ns | 80.9 ns | 0.4% |         8.4% |      6.45× |
| use-intl (next-intl core)                 | 10.3M | 97.2 ns | 99.7 ns | 0.3% |         5.3% |      8.12× |
| typesafe-i18n                             | 2.43M |  411 ns |  419 ns | 0.5% |         4.3% |     34.28× |
| i18next + i18next-icu                     | 1.87M |  536 ns |  543 ns | 0.7% |         4.3% |     44.74× |
| i18next                                   | 1.55M |  643 ns |  660 ns | 0.9% |         3.8% |     53.70× |
| @formatjs/intl (runtime parse)            |  216K | 4.63 µs | 4.71 µs | 0.6% |         4.2% |    386.25× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 35.5M | 28.2 ns | 29.2 ns | 0.4% |         8.5% |      1.00× |
| typedintl (ICU, runtime parser)           | 10.5M | 95.7 ns | 98.2 ns | 0.3% |         7.4% |      3.39× |
| typedintl (ICU, precompiled)              | 9.94M |  101 ns |  104 ns | 0.3% |        12.1% |      3.57× |
| typesafe-i18n                             | 8.36M |  120 ns |  123 ns | 0.4% |         4.0% |      4.24× |
| Lingui (compiled catalogs)                | 7.06M |  142 ns |  146 ns | 0.5% |         1.8% |      5.03× |
| typedintl (simple syntax)                 | 6.53M |  153 ns |  158 ns | 0.4% |         3.6% |      5.43× |
| rosetta (baseline)                        | 3.06M |  327 ns |  337 ns | 0.4% |         4.0% |     11.61× |
| use-intl (next-intl core)                 | 2.65M |  377 ns |  385 ns | 0.4% |         5.6% |     13.38× |
| i18next + i18next-icu                     | 1.49M |  673 ns |  692 ns | 0.7% |         4.3% |     23.87× |
| i18next                                   |  986K | 1.01 µs | 1.03 µs | 0.5% |         3.2% |     36.01× |
| @formatjs/intl (runtime parse)            |  206K | 4.86 µs | 4.93 µs | 2.0% |         2.5% |    172.30× |
| @formatjs/intl (`formatjs compile --ast`) |  194K | 5.14 µs | 5.18 µs | 0.5% |         7.4% |    182.50× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           | 8.48M |  118 ns |  122 ns | 0.5% |        17.1% |      1.00× |
| typedintl (simple syntax)                 | 8.19M |  122 ns |  125 ns | 0.4% |         3.5% |      1.03× |
| typedintl (ICU, precompiled)              | 8.03M |  124 ns |  129 ns | 0.4% |         7.2% |      1.05× |
| rosetta (baseline)                        | 6.25M |  160 ns |  163 ns | 0.4% |         4.0% |      1.36× |
| typesafe-i18n                             | 4.02M |  249 ns |  257 ns | 0.5% |        14.8% |      2.11× |
| Paraglide JS (compiled functions)         | 2.07M |  482 ns |  492 ns | 0.5% |         6.8% |      4.09× |
| use-intl (next-intl core)                 | 1.05M |  948 ns |  956 ns | 0.5% |         5.3% |      8.04× |
| Lingui (compiled catalogs)                |  684K | 1.46 µs | 1.48 µs | 1.3% |         3.8% |     12.40× |
| i18next                                   |  642K | 1.56 µs | 1.59 µs | 0.8% |         5.9% |     13.21× |
| i18next + i18next-icu                     |  469K | 2.13 µs | 2.15 µs | 0.8% |         4.5% |     18.08× |
| @formatjs/intl (runtime parse)            |  170K | 5.88 µs | 5.93 µs | 0.4% |         4.5% |     49.87× |
| @formatjs/intl (`formatjs compile --ast`) |  151K | 6.63 µs | 6.75 µs | 0.5% |         1.9% |     56.20× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 69.1M | 14.5 ns | 14.9 ns | 0.3% |        12.9% |      1.00× |
| rosetta (baseline)                        | 50.9M | 19.6 ns | 19.8 ns | 0.2% |        41.8% |      1.36× |
| typedintl (simple syntax)                 | 21.9M | 45.7 ns | 46.6 ns | 0.2% |        18.7% |      3.16× |
| typedintl (ICU, runtime parser)           | 14.8M | 67.5 ns | 68.7 ns | 0.3% |        24.2% |      4.67× |
| typedintl (ICU, precompiled)              | 13.4M | 74.5 ns | 77.4 ns | 0.3% |        17.7% |      5.15× |
| Lingui (compiled catalogs)                | 4.29M |  233 ns |  238 ns | 0.3% |         2.3% |     16.11× |
| use-intl (next-intl core)                 | 2.72M |  368 ns |  375 ns | 0.5% |         4.0% |     25.43× |
| i18next + i18next-icu                     | 1.82M |  550 ns |  565 ns | 1.0% |         6.9% |     38.00× |
| typesafe-i18n                             | 1.65M |  607 ns |  620 ns | 0.4% |         4.8% |     41.95× |
| i18next                                   | 1.49M |  673 ns |  683 ns | 0.7% |         6.6% |     46.52× |
| @formatjs/intl (runtime parse)            |  212K | 4.73 µs | 4.75 µs | 0.7% |         6.5% |    326.69× |
| @formatjs/intl (`formatjs compile --ast`) |  191K | 5.22 µs | 5.26 µs | 0.9% |         3.2% |    361.09× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        | 1.50M |   667 ns |   679 ns | 0.5% |         4.8% |      1.00× |
| typedintl (ICU, precompiled)              | 1.36M |   733 ns |   742 ns | 0.4% |         7.0% |      1.10× |
| typedintl (ICU, runtime parser)           | 1.35M |   742 ns |   758 ns | 0.5% |         4.9% |      1.11× |
| typesafe-i18n                             | 1.18M |   850 ns |   865 ns | 0.5% |         3.3% |      1.28× |
| Lingui (compiled catalogs)                |  776K |  1.29 µs |  1.31 µs | 0.6% |         6.7% |      1.93× |
| typedintl (simple syntax)                 |  750K |  1.33 µs |  1.37 µs | 0.7% |         5.2% |      2.00× |
| use-intl (next-intl core)                 |  602K |  1.66 µs |  1.69 µs | 1.0% |         3.6% |      2.49× |
| i18next + i18next-icu                     |  420K |  2.38 µs |  2.41 µs | 0.9% |         4.3% |      3.57× |
| i18next                                   |  188K |  5.32 µs |  5.38 µs | 0.6% |         4.9% |      7.98× |
| @formatjs/intl (runtime parse)            |  148K |  6.74 µs |  6.78 µs | 0.4% |         1.7% |     10.11× |
| @formatjs/intl (`formatjs compile --ast`) |  137K |  7.31 µs |  7.40 µs | 0.5% |         1.6% |     10.95× |
| Paraglide JS (compiled functions)         | 47.4K | 21.11 µs | 21.38 µs | 1.0% |         3.6% |     31.65× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 19.9M | 50.1 ns | 54.8 ns | 0.5% |         7.5% |      1.00× |
| typedintl (ICU, runtime parser)           | 11.0M | 91.0 ns | 96.5 ns | 1.2% |         7.3% |      1.81× |
| typedintl (ICU, precompiled)              | 10.7M | 93.8 ns | 98.4 ns | 0.4% |         9.2% |      1.87× |
| typedintl (simple syntax)                 | 3.63M |  275 ns |  280 ns | 0.4% |         6.9% |      5.49× |
| use-intl (next-intl core)                 | 2.39M |  418 ns |  432 ns | 0.7% |         3.1% |      8.34× |
| @formatjs/intl (runtime parse)            |  207K | 4.84 µs | 4.88 µs | 0.7% |         3.8% |     96.48× |
| @formatjs/intl (`formatjs compile --ast`) |  195K | 5.12 µs | 5.13 µs | 0.4% |         4.4% |    102.18× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1328.1M |   0.8 ns |   0.8 ns | 0.3% |         4.1% |      1.00× |
| use-intl (next-intl core)                 |   56.4M |  17.7 ns |  18.5 ns | 0.4% |         5.7% |     23.54× |
| typedintl (simple syntax)                 |   25.3M |  39.5 ns |  40.5 ns | 0.2% |        12.2% |     52.41× |
| typedintl (ICU, precompiled)              |   21.8M |  45.8 ns |  47.0 ns | 1.5% |        42.4% |     60.89× |
| typedintl (ICU, runtime parser)           |   21.6M |  46.3 ns |  47.7 ns | 0.3% |         2.7% |     61.47× |
| typesafe-i18n                             |   17.2M |  58.1 ns |  60.2 ns | 0.3% |         6.7% |     77.20× |
| Lingui (compiled catalogs)                |   16.8M |  59.4 ns |  60.5 ns | 0.4% |         7.1% |     78.96× |
| i18next + i18next-icu                     |   1.59M |   631 ns |   642 ns | 0.4% |         5.3% |    837.74× |
| i18next                                   |   1.41M |   711 ns |   722 ns | 0.7% |         4.8% |    944.32× |
| @formatjs/intl (runtime parse)            |    102K |  9.84 µs |  9.90 µs | 0.5% |         4.3% |  13071.81× |
| @formatjs/intl (`formatjs compile --ast`) |   99.5K | 10.05 µs | 10.13 µs | 0.6% |         3.7% |  13345.01× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 11.6M |  86.3 ns |  89.6 ns | 0.4% |        21.2% |      1.00× |
| typedintl (ICU, precompiled)              | 11.0M |  91.0 ns |  94.4 ns | 0.4% |         9.1% |      1.06× |
| typedintl (ICU, runtime parser)           | 10.9M |  91.4 ns |  93.7 ns | 0.3% |        21.6% |      1.06× |
| Paraglide JS (compiled functions)         | 10.4M |  96.3 ns |   101 ns | 1.5% |         4.4% |      1.12× |
| rosetta (baseline)                        | 7.94M |   126 ns |   130 ns | 0.4% |         6.8% |      1.46× |
| Lingui (compiled catalogs)                | 2.17M |   461 ns |   468 ns | 0.4% |         7.2% |      5.35× |
| use-intl (next-intl core)                 | 1.29M |   776 ns |   792 ns | 0.9% |        28.6% |      8.99× |
| i18next + i18next-icu                     |  493K |  2.03 µs |  2.05 µs | 1.0% |        12.8% |     23.52× |
| @formatjs/intl (`formatjs compile --ast`) |  451K |  2.22 µs |  2.24 µs | 0.5% |        38.3% |     25.70× |
| i18next                                   |  445K |  2.25 µs |  2.27 µs | 1.0% |         9.7% |     26.05× |
| typesafe-i18n                             |  215K |  4.65 µs |  4.75 µs | 0.9% |       131.7% |     53.90× |
| @formatjs/intl (runtime parse)            | 83.9K | 11.92 µs | 11.99 µs | 0.4% |       227.3% |    138.13× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 17.5M |  57.2 ns |  60.3 ns |  0.3% |        21.6% |      1.00× |
| rosetta (baseline)                        | 2.83M |   354 ns |   363 ns |  0.6% |         1.6% |      6.18× |
| Lingui (compiled catalogs)                | 1.64M |   608 ns |   629 ns |  0.6% |       131.9% |     10.63× |
| typedintl (simple syntax)                 | 1.17M |   856 ns |   878 ns |  7.4% |         5.1% |     14.96× |
| typedintl (ICU, precompiled)              |  857K |  1.17 µs |  1.19 µs |  1.0% |       206.6% |     20.37× |
| typedintl (ICU, runtime parser)           |  574K |  1.74 µs |  1.76 µs |  0.7% |       101.0% |     30.45× |
| use-intl (next-intl core)                 |  144K |  6.96 µs |  7.13 µs |  2.4% |       148.6% |    121.62× |
| @formatjs/intl (`formatjs compile --ast`) |  100K |  9.99 µs | 10.11 µs |  2.2% |         9.8% |    174.50× |
| @formatjs/intl (runtime parse)            | 90.7K | 11.03 µs | 11.17 µs |  2.2% |         3.2% |    192.70× |
| i18next                                   | 71.4K | 14.00 µs | 16.63 µs | 18.8% |        40.8% |    244.58× |
| i18next + i18next-icu                     | 62.9K | 15.89 µs | 16.11 µs |  2.1% |         2.4% |    277.53× |
| typesafe-i18n                             | 32.4K | 30.89 µs | 31.26 µs |  0.5% |         3.4% |    539.69× |

</details>

How each library does a scenario, where it is not a plain call:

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
| typedintl (simple syntax)                 |      9.7 kB |     4.3 kB |  4.0 kB |    40.2 kB |     7.9 kB |  5.6 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     46.4 kB |    15.4 kB | 13.8 kB |    77.1 kB |    19.1 kB | 15.4 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     18.5 kB |     7.6 kB |  7.0 kB |    55.1 kB |    11.7 kB |  8.8 kB |         4.1 kB |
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
| typedintl (simple syntax)                 |    2.3 MiB |              2.6 MiB |
| typedintl (ICU, runtime parser)           |    2.2 MiB |              4.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              5.1 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.9 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.7 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             17.6 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.7 MiB |             33.7 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |      Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (simple syntax)               |   72 ms |     214 ms | 142 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |   72 ms |     225 ms | 154 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |   73 ms |     305 ms | 232 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |   76 ms |     719 ms | 643 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |   75 ms |     659 ms | 584 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |   70 ms |     309 ms | 239 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   71 ms |     150 ms |  79 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   68 ms |     168 ms |  99 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

<!-- bench:results:end -->

## How to read this

- **Runtime numbers are calls per second for one message**, measured after warm-up, so they show the steady-state cost of a lookup. Most apps format a few hundred messages per render, so differences below a few million ops/s rarely matter; a 2× gap at 10M ops/s is 50 ns per call.
- **Cold start** is "create the instance and format the first message" inside an already-loaded process, with every cache the library scopes to an instance fresh. It does not include downloading, parsing or evaluating the library's JavaScript; the bundle-size table is the proxy for that.
- **Bundle size** of the "runtime" entry is close to the cost of the library alone; the "+200×2" column shows how the catalog format grows. Compiled approaches (Paraglide, Lingui, precompiled typedintl and formatjs) trade parser bytes for larger catalogs.
- **Memory** "after load" is what an app pays to hold 10,000 messages; "after formatting all" adds what the library caches once every message has been shown.
- **Type-checking** only matters for the libraries that type keys and params; a few hundred milliseconds on 2,000 keys is the editor latency you feel on each change.

## Methodology

- **Same messages everywhere.** One semantic message set in en and de ([`src/messages.ts`](src/messages.ts)), written once per syntax family (ICU, typedintl simple, i18next, typesafe-i18n, Paraglide's inlang message format, rosetta). `onlyEn` is deliberately missing from de for the fallback scenario.
- **Each library as its docs recommend for a client app**, at the version pinned in [`package.json`](package.json): typedintl `createIntl` (simple syntax; ICU with the runtime parser; and ICU precompiled exactly as the build plugin emits it, `packCompiled` + `registerCompiled` with `@typedintl/core/syntax/icu/precompiled`), i18next with synchronous init and bundled resources (and i18next-icu), `@formatjs/intl` `createIntl` with a shared `createIntlCache` (runtime parse, and `formatjs compile --ast` with the parser aliased to its `no-parser` build), use-intl `createTranslator`, Lingui `setupI18n` with catalogs from its compile API, Paraglide JS message functions from its compiler, typesafe-i18n `i18nObject`, and rosetta. How each library does each scenario is listed under the results.
- **Correctness before timing.** Every library must produce exactly the same string for every scenario (expected values for numbers and dates come from the platform `Intl`). The check runs twice per case so state left by a case (locale switches) is caught. A failing cell is excluded, never timed; bundle-size entries are executed once and their output checked too, and every type-checking project must reject an unknown key.
- **Isolation.** Each library is bundled into its own worker (the harness bundled, every npm package external so Node loads the published production builds), and every runtime cell runs in a fresh process.
- **Timer.** [mitata](https://github.com/evanwashere/mitata) `measure` after an explicit warm-up (≥ 1,000 calls and ≥ 150 ms), at least 300 ms of samples, the result passed through `do_not_optimize`. Reported: median and p75 of the samples, and the relative margin of error of the mean (95%).
- **Drift.** Five rounds by default. Each round alternates the scenario order and rotates the library order, so a busy machine does not favour whoever runs first. The table reports the best round's median; the details report the spread between the fastest and slowest round.
- **Fair caching.** Library-provided caches are used as normal usage (formatjs `createIntlCache`, i18next-icu memoization, typedintl's template cache, Lingui's formatter cache, and Paraglide's, which it skips for dates without a `timeZone`). The cold-start scenario gives every library fresh instance-scoped caches. Locale switching uses each library's own mechanism: `setLocale`/`changeLanguage`/`activate`/`locale()` where the instance is mutable, and a new `createIntl`/`createTranslator`/`i18nObject` where it is immutable (as their React providers do on a locale change).
- **Bundles.** esbuild with identical settings for every entry: ESM, browser platform, ES2022 target, minify, tree-shaking, `process.env.NODE_ENV = "production"`, no legal comments. gzip level 9 and brotli quality 11.
- **Memory.** `node --expose-gc`; the library is warmed first so its lazy internals are in the baseline; retained heap is measured after three forced GCs. Median of 3 processes.
- **Type-checking.** TypeScript (the version in `package.json`), `strict`, `skipLibCheck`; wall clock of `tsc -p`, median of 3 runs.

## Caveats

- Microbenchmarks on one machine. Absolute numbers vary by CPU, Node version and load; compare rows within a table, and re-run on your hardware before deciding.
- Some features are app code, not the library: the simple syntax and rosetta have no plural or select, so the cell uses `t.match` or a function value; Paraglide returns rich text as parts that frameworks render. These are footnoted, and they flatter the library because there is no message parsing at all.
- Fallback differs by design: typedintl, i18next and formatjs fall back at lookup time; Lingui and Paraglide fill missing messages at compile time; use-intl and typesafe-i18n merge dictionaries at load time (as their docs suggest), so their fallback cell is an ordinary lookup.
- Paraglide's runtime uses the `globalVariable` strategy in the timed runs, because the default `cookie` strategy needs `document`; its bundle uses the default strategy.
- Lingui has no ICU number skeletons, so its payment message uses a named `eur` format passed at the call site.
- typesafe-i18n's generator needs the TypeScript compiler API, which TypeScript 7 no longer ships, so its type-checking row uses `typesafeI18nObject` instead of generated types.
- use-intl's precompiled mode (`icu-minify`, enabled by the next-intl plugin) is not benchmarked; the row is the default runtime-parse `createTranslator`.
