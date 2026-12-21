# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. Three more stages measure typedintl's namespace modules on their own: the type cost of a large namespaced app, an app's bundle and first load, and namespace hydration. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
BENCH_ONLY=typecost,firstload,hydration pnpm bench:compare   # only typedintl's namespace stages
```

Stages: `runtime`, `size`, `memory`, `typecheck` (the library comparison), `typecost`, `firstload`, `hydration` (typedintl's namespace modules). `BENCH_ONLY` takes library ids and stage names; `BENCH_SKIP` takes stage names.

It writes [`results/latest.json`](results/latest.json) (every number, each stage's machine and load, Node and library versions) and regenerates the tables below.

The committed results come from the [Version workflow](../.github/workflows/version.yml), on the version pull request before each release. It splits the run across GitHub-hosted runners ([`bench-run.yml`](../.github/workflows/bench-run.yml)): each runner runs a group of whole stages, so every library of a stage is measured on the same machine, and a last job merges the partial results and records which machine ran each stage. The [Bench workflow](../.github/workflows/bench.yml) runs the same split on demand and uploads the merged results, without committing them. To split a run yourself, give each machine its stages and a file for its results, then merge the files:

```sh
BENCH_STAGES=runtime BENCH_OUT=/tmp/parts/a/latest.json pnpm bench:compare
BENCH_STAGES=size,memory,typecheck,typecost,firstload,hydration BENCH_OUT=/tmp/parts/b/latest.json pnpm bench:compare
pnpm --filter @typedintl/benchmarks report --merge /tmp/parts
```

## Interpreting a run

Compare libraries within one table, which always comes from one machine, and look at the spread before drawing conclusions from small differences. For an initial page load, check cold start and the bundle with messages. For repeated renders, start with the scenarios your app uses most.

Run `pnpm --filter @typedintl/benchmarks report` to regenerate both READMEs and the charts from the saved JSON. `pnpm check:benchmarks` checks for drift without timing anything. Use a full run for published comparisons. Filters and skipped stages produce partial results.

## Results

<!-- bench:results:start -->

Last run: 2026-12-21 · typedintl `5b641cc` · 5 rounds. The stages ran on 3 machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.

- runtime: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.13,0.62,0.21] → [1.66,1.4,0.79] · 481 s
- size: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.6,0.49,0.18] → [1.63,0.52,0.19] · 3 s
- memory: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.63,0.52,0.19] → [1.89,0.63,0.23] · 14 s
- typecheck: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.89,0.63,0.23] → [1.63,0.65,0.25] · 25 s
- typecost: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.22,0.53,0.18] → [2.36,1.27,0.5] · 115 s
- firstload: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.36,1.27,0.5] → [2.33,1.28,0.51] · 1 s
- hydration: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.33,1.28,0.51] → [2.33,1.28,0.51] · 1 s

Versions: `@typedintl/core@0.9.0`, `@typedintl/cli@0.9.0`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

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
| typedintl (namespace modules)             | **93.8M** | **93.5M** |     11.0M |     10.1M |     17.4M |     738K | **14.4M** |      90.7M |     11.3M |        n/a |
| typedintl (simple syntax)                 |     92.5M |     92.6M |     11.3M | **12.5M** | **47.0M** |     383K |     2.39M |      90.3M |     11.5M |       453K |
| typedintl (ICU, runtime parser)           |     92.6M |     92.7M |     11.4M |     9.94M |     17.4M | **743K** |     14.3M |      90.3M |     11.2M |       236K |
| typedintl (ICU, precompiled)              |     92.5M |     92.8M |     10.3M |     9.14M |     15.6M |     737K |     12.9M |      90.3M | **11.5M** |       290K |
| i18next                                   |      694K |      660K |      415K |      282K |      620K |     100K |       n/a |       584K |      194K |      52.1K |
| i18next + i18next-icu                     |      817K |      772K |      619K |      213K |      724K |     207K |       n/a |       682K |      214K |      29.7K |
| @formatjs/intl (runtime parse)            |      144K |      144K |      136K |      104K |      137K |    93.8K |      135K |      90.8K |     53.5K |      54.5K |
| @formatjs/intl (`formatjs compile --ast`) |     57.5M |     55.6M |      128K |     95.7K |      126K |    87.1K |      128K |      88.1K |      221K |      61.5K |
| use-intl (next-intl core)                 |     36.0M |     7.24M |     1.50M |      517K |     2.02M |     320K |     1.52M |      36.0M |      601K |      76.6K |
| Lingui (compiled catalogs)                |     12.3M |     11.9M |     4.48M |      306K |     2.47M |     343K |       n/a |      11.5M |     1.62M |       932K |
| Paraglide JS (compiled functions)         |     44.1M |     44.0M | **22.7M** |     1.03M |     42.8M |    23.4K |     13.8M | **914.9M** |     6.46M |  **10.9M** |
| typesafe-i18n                             |     10.8M |     1.09M |     5.20M |     1.80M |      724K |     546K |       n/a |      10.7M |      109K |      18.0K |
| rosetta (baseline)                        |     10.6M |     8.28M |     1.48M |     3.99M |     29.1M |     727K |       n/a |        n/a |     4.47M |      1.45M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 93.8M | 10.7 ns | 10.7 ns | 0.7% |         8.7% |      1.00× |
| typedintl (ICU, runtime parser)           | 92.6M | 10.8 ns | 10.8 ns | 0.4% |         1.7% |      1.01× |
| typedintl (simple syntax)                 | 92.5M | 10.8 ns | 10.9 ns | 0.4% |         0.8% |      1.01× |
| typedintl (ICU, precompiled)              | 92.5M | 10.8 ns | 10.9 ns | 0.5% |        10.8% |      1.01× |
| @formatjs/intl (`formatjs compile --ast`) | 57.5M | 17.4 ns | 17.4 ns | 0.7% |         0.1% |      1.63× |
| Paraglide JS (compiled functions)         | 44.1M | 22.7 ns | 22.9 ns | 1.2% |        11.7% |      2.13× |
| use-intl (next-intl core)                 | 36.0M | 27.8 ns | 29.7 ns | 1.4% |        23.8% |      2.61× |
| Lingui (compiled catalogs)                | 12.3M | 81.2 ns | 83.2 ns | 2.3% |         2.4% |      7.62× |
| typesafe-i18n                             | 10.8M | 92.8 ns |  103 ns | 2.3% |        10.1% |      8.71× |
| rosetta (baseline)                        | 10.6M | 94.8 ns | 97.2 ns | 1.1% |         1.3% |      8.89× |
| i18next + i18next-icu                     |  817K | 1.22 µs | 1.24 µs | 3.2% |         2.5% |    114.81× |
| i18next                                   |  694K | 1.44 µs | 1.47 µs | 5.4% |         2.2% |    135.21× |
| @formatjs/intl (runtime parse)            |  144K | 6.93 µs | 6.95 µs | 0.8% |         1.0% |    650.41× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 93.5M | 10.7 ns | 10.8 ns | 0.6% |         3.3% |      1.00× |
| typedintl (ICU, precompiled)              | 92.8M | 10.8 ns | 10.9 ns | 0.4% |         1.9% |      1.01× |
| typedintl (ICU, runtime parser)           | 92.7M | 10.8 ns | 10.9 ns | 0.6% |         2.9% |      1.01× |
| typedintl (simple syntax)                 | 92.6M | 10.8 ns | 10.9 ns | 0.4% |         6.2% |      1.01× |
| @formatjs/intl (`formatjs compile --ast`) | 55.6M | 18.0 ns | 18.0 ns | 0.8% |         9.1% |      1.68× |
| Paraglide JS (compiled functions)         | 44.0M | 22.7 ns | 23.2 ns | 1.4% |        11.7% |      2.12× |
| Lingui (compiled catalogs)                | 11.9M | 84.3 ns | 85.7 ns | 2.1% |         2.2% |      7.88× |
| rosetta (baseline)                        | 8.28M |  121 ns |  124 ns | 2.3% |         5.9% |     11.30× |
| use-intl (next-intl core)                 | 7.24M |  138 ns |  141 ns | 2.1% |         3.6% |     12.92× |
| typesafe-i18n                             | 1.09M |  916 ns |  931 ns | 3.5% |         2.2% |     85.70× |
| i18next + i18next-icu                     |  772K | 1.30 µs | 1.31 µs | 4.8% |         1.6% |    121.21× |
| i18next                                   |  660K | 1.51 µs | 1.53 µs | 4.5% |         2.5% |    141.69× |
| @formatjs/intl (runtime parse)            |  144K | 6.95 µs | 6.96 µs | 0.2% |         4.5% |    650.33× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 22.7M | 44.0 ns | 55.6 ns | 2.2% |         7.0% |      1.00× |
| typedintl (ICU, runtime parser)           | 11.4M | 87.4 ns | 89.5 ns | 1.3% |         5.4% |      1.99× |
| typedintl (simple syntax)                 | 11.3M | 88.8 ns | 90.5 ns | 1.6% |         4.5% |      2.02× |
| typedintl (namespace modules)             | 11.0M | 90.9 ns | 92.2 ns | 1.4% |         1.4% |      2.06× |
| typedintl (ICU, precompiled)              | 10.3M | 97.1 ns | 98.7 ns | 2.2% |         1.4% |      2.21× |
| typesafe-i18n                             | 5.20M |  192 ns |  206 ns | 2.2% |        17.5% |      4.37× |
| Lingui (compiled catalogs)                | 4.48M |  223 ns |  226 ns | 3.2% |         4.8% |      5.07× |
| use-intl (next-intl core)                 | 1.50M |  665 ns |  678 ns | 2.6% |        11.1% |     15.10× |
| rosetta (baseline)                        | 1.48M |  674 ns |  686 ns | 4.2% |         1.4% |     15.31× |
| i18next + i18next-icu                     |  619K | 1.62 µs | 1.64 µs | 6.4% |         3.2% |     36.71× |
| i18next                                   |  415K | 2.41 µs | 2.44 µs | 3.5% |         3.2% |     54.78× |
| @formatjs/intl (runtime parse)            |  136K | 7.36 µs | 7.39 µs | 2.1% |         1.3% |    167.24× |
| @formatjs/intl (`formatjs compile --ast`) |  128K | 7.82 µs | 7.85 µs | 0.7% |         1.2% |    177.70× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 12.5M |  79.8 ns |  81.6 ns | 1.5% |         7.5% |      1.00× |
| typedintl (namespace modules)             | 10.1M |  99.0 ns |   106 ns | 2.0% |         2.2% |      1.24× |
| typedintl (ICU, runtime parser)           | 9.94M |   101 ns |   102 ns | 1.3% |         2.0% |      1.26× |
| typedintl (ICU, precompiled)              | 9.14M |   109 ns |   111 ns | 2.3% |         2.5% |      1.37× |
| rosetta (baseline)                        | 3.99M |   251 ns |   264 ns | 2.7% |         4.4% |      3.14× |
| typesafe-i18n                             | 1.80M |   556 ns |   571 ns | 3.7% |         2.4% |      6.97× |
| Paraglide JS (compiled functions)         | 1.03M |   974 ns |   983 ns | 4.3% |         4.2% |     12.20× |
| use-intl (next-intl core)                 |  517K |  1.93 µs |  1.96 µs | 6.8% |         3.0% |     24.21× |
| Lingui (compiled catalogs)                |  306K |  3.26 µs |  3.28 µs | 2.8% |         1.3% |     40.87× |
| i18next                                   |  282K |  3.55 µs |  3.59 µs | 3.4% |         1.8% |     44.47× |
| i18next + i18next-icu                     |  213K |  4.69 µs |  5.39 µs | 5.5% |         1.2% |     58.79× |
| @formatjs/intl (runtime parse)            |  104K |  9.61 µs |  9.68 µs | 0.6% |         1.1% |    120.36× |
| @formatjs/intl (`formatjs compile --ast`) | 95.7K | 10.45 µs | 10.49 µs | 0.2% |         0.9% |    130.84× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 47.0M | 21.3 ns | 21.4 ns | 0.5% |         3.7% |      1.00× |
| Paraglide JS (compiled functions)         | 42.8M | 23.3 ns | 23.8 ns | 1.2% |         2.6% |      1.10× |
| rosetta (baseline)                        | 29.1M | 34.4 ns | 36.2 ns | 1.3% |         0.5% |      1.62× |
| typedintl (ICU, runtime parser)           | 17.4M | 57.4 ns | 59.4 ns | 1.5% |         4.5% |      2.70× |
| typedintl (namespace modules)             | 17.4M | 57.4 ns | 59.8 ns | 1.6% |         0.7% |      2.70× |
| typedintl (ICU, precompiled)              | 15.6M | 64.2 ns | 66.3 ns | 1.5% |         0.4% |      3.02× |
| Lingui (compiled catalogs)                | 2.47M |  404 ns |  406 ns | 5.4% |        19.3% |     19.02× |
| use-intl (next-intl core)                 | 2.02M |  494 ns |  510 ns | 3.5% |         6.0% |     23.25× |
| typesafe-i18n                             |  724K | 1.38 µs | 1.40 µs | 4.6% |         1.3% |     64.93× |
| i18next + i18next-icu                     |  724K | 1.38 µs | 1.40 µs | 4.1% |         4.0% |     64.96× |
| i18next                                   |  620K | 1.61 µs | 1.64 µs | 4.3% |         2.3% |     75.85× |
| @formatjs/intl (runtime parse)            |  137K | 7.32 µs | 7.39 µs | 1.7% |         1.6% |    344.08× |
| @formatjs/intl (`formatjs compile --ast`) |  126K | 7.93 µs | 7.96 µs | 1.0% |         1.6% |    372.88× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           |  743K |  1.35 µs |  1.44 µs | 2.3% |         1.7% |      1.00× |
| typedintl (namespace modules)             |  738K |  1.36 µs |  1.48 µs | 3.1% |         1.2% |      1.01× |
| typedintl (ICU, precompiled)              |  737K |  1.36 µs |  1.40 µs | 2.2% |         2.5% |      1.01× |
| rosetta (baseline)                        |  727K |  1.38 µs |  1.40 µs | 3.9% |         1.9% |      1.02× |
| typesafe-i18n                             |  546K |  1.83 µs |  1.86 µs | 3.2% |         1.4% |      1.36× |
| typedintl (simple syntax)                 |  383K |  2.61 µs |  2.71 µs | 4.2% |         3.6% |      1.94× |
| Lingui (compiled catalogs)                |  343K |  2.92 µs |  2.97 µs | 3.7% |         1.3% |      2.17× |
| use-intl (next-intl core)                 |  320K |  3.12 µs |  3.14 µs | 4.4% |         1.4% |      2.32× |
| i18next + i18next-icu                     |  207K |  4.82 µs |  4.87 µs | 3.2% |         2.0% |      3.58× |
| i18next                                   |  100K | 10.00 µs | 10.07 µs | 1.4% |         0.8% |      7.43× |
| @formatjs/intl (runtime parse)            | 93.8K | 10.66 µs | 10.71 µs | 0.6% |         5.1% |      7.93× |
| @formatjs/intl (`formatjs compile --ast`) | 87.1K | 11.48 µs | 11.53 µs | 1.2% |         0.5% |      8.53× |
| Paraglide JS (compiled functions)         | 23.4K | 42.77 µs | 43.13 µs | 0.5% |         1.3% |     31.79× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 14.4M | 69.5 ns | 71.8 ns | 1.7% |         2.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 14.3M | 69.9 ns | 72.8 ns | 1.5% |         1.4% |      1.01× |
| Paraglide JS (compiled functions)         | 13.8M | 72.2 ns | 82.1 ns | 2.3% |         5.0% |      1.04× |
| typedintl (ICU, precompiled)              | 12.9M | 77.5 ns | 80.0 ns | 1.9% |        24.9% |      1.11× |
| typedintl (simple syntax)                 | 2.39M |  419 ns |  423 ns | 5.0% |         6.7% |      6.02× |
| use-intl (next-intl core)                 | 1.52M |  657 ns |  670 ns | 4.0% |         5.0% |      9.45× |
| @formatjs/intl (runtime parse)            |  135K | 7.42 µs | 7.45 µs | 0.9% |         1.2% |    106.65× |
| @formatjs/intl (`formatjs compile --ast`) |  128K | 7.79 µs | 7.80 µs | 0.1% |         1.2% |    112.00× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 914.9M |   1.1 ns |   1.1 ns | 0.9% |         0.0% |      1.00× |
| typedintl (namespace modules)             |  90.7M |  11.0 ns |  11.1 ns | 0.4% |         0.4% |     10.09× |
| typedintl (ICU, precompiled)              |  90.3M |  11.1 ns |  11.2 ns | 0.6% |         0.6% |     10.13× |
| typedintl (simple syntax)                 |  90.3M |  11.1 ns |  11.2 ns | 0.6% |         1.1% |     10.13× |
| typedintl (ICU, runtime parser)           |  90.3M |  11.1 ns |  11.2 ns | 0.6% |         0.6% |     10.14× |
| use-intl (next-intl core)                 |  36.0M |  27.8 ns |  29.7 ns | 1.5% |         0.3% |     25.39× |
| Lingui (compiled catalogs)                |  11.5M |  87.2 ns |  89.3 ns | 3.2% |         1.5% |     79.78× |
| typesafe-i18n                             |  10.7M |  93.6 ns |   104 ns | 4.9% |         7.9% |     85.63× |
| i18next + i18next-icu                     |   682K |  1.47 µs |  1.50 µs | 5.2% |         3.2% |   1340.52× |
| i18next                                   |   584K |  1.71 µs |  1.74 µs | 5.6% |         1.5% |   1567.63× |
| @formatjs/intl (runtime parse)            |  90.8K | 11.01 µs | 11.05 µs | 0.6% |         3.3% |  10077.49× |
| @formatjs/intl (`formatjs compile --ast`) |  88.1K | 11.35 µs | 11.47 µs | 1.3% |         0.9% |  10382.20× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (ICU, precompiled)              | 11.5M |  86.6 ns |  89.6 ns |  2.6% |         4.6% |      1.00× |
| typedintl (simple syntax)                 | 11.5M |  86.7 ns |  90.2 ns |  2.0% |         5.3% |      1.00× |
| typedintl (namespace modules)             | 11.3M |  88.7 ns |  90.4 ns |  1.6% |         9.8% |      1.02× |
| typedintl (ICU, runtime parser)           | 11.2M |  89.6 ns |  91.6 ns |  2.2% |         0.5% |      1.03× |
| Paraglide JS (compiled functions)         | 6.46M |   155 ns |   165 ns |  2.8% |         2.3% |      1.79× |
| rosetta (baseline)                        | 4.47M |   224 ns |   235 ns |  2.0% |         3.8% |      2.59× |
| Lingui (compiled catalogs)                | 1.62M |   617 ns |   651 ns |  4.5% |         6.3% |      7.12× |
| use-intl (next-intl core)                 |  601K |  1.66 µs |  4.94 µs | 30.5% |       152.8% |     19.20× |
| @formatjs/intl (`formatjs compile --ast`) |  221K |  4.53 µs |  4.55 µs |  3.9% |         1.3% |     52.34× |
| i18next + i18next-icu                     |  214K |  4.67 µs |  4.70 µs |  1.4% |         2.9% |     53.96× |
| i18next                                   |  194K |  5.15 µs |  5.29 µs |  2.6% |         2.4% |     59.50× |
| typesafe-i18n                             |  109K |  9.18 µs |  9.30 µs |  1.1% |         1.5% |    105.99× |
| @formatjs/intl (runtime parse)            | 53.5K | 18.70 µs | 18.72 µs |  0.3% |         0.8% |    215.98× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 10.9M |  92.1 ns |   102 ns |  1.9% |         6.1% |      1.00× |
| rosetta (baseline)                        | 1.45M |   689 ns |   704 ns |  3.2% |         6.8% |      7.48× |
| Lingui (compiled catalogs)                |  932K |  1.07 µs |  1.11 µs |  4.9% |         1.9% |     11.65× |
| typedintl (simple syntax)                 |  453K |  2.21 µs |  2.27 µs |  2.6% |         1.3% |     23.97× |
| typedintl (ICU, precompiled)              |  290K |  3.45 µs |  3.55 µs |  8.1% |         3.6% |     37.41× |
| typedintl (ICU, runtime parser)           |  236K |  4.24 µs |  4.34 µs |  4.1% |         1.3% |     45.99× |
| use-intl (next-intl core)                 | 76.6K | 13.06 µs | 15.53 µs |  5.6% |         7.0% |    141.82× |
| @formatjs/intl (`formatjs compile --ast`) | 61.5K | 16.26 µs | 16.34 µs |  2.4% |        25.4% |    176.52× |
| @formatjs/intl (runtime parse)            | 54.5K | 18.34 µs | 18.47 µs |  0.8% |        24.3% |    199.15× |
| i18next                                   | 52.1K | 19.20 µs | 29.39 µs | 10.2% |         1.9% |    208.49× |
| i18next + i18next-icu                     | 29.7K | 33.69 µs | 59.52 µs | 12.6% |        21.1% |    365.81× |
| typesafe-i18n                             | 18.0K | 55.44 µs | 56.98 µs |  0.9% |         1.4% |    602.03× |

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
| typedintl (namespace modules)             |     66.8 kB |    23.2 kB | 20.9 kB |    97.2 kB |    27.7 kB | 22.5 kB |         4.4 kB |
| typedintl (simple syntax)                 |     13.7 kB |     5.9 kB |  5.4 kB |    44.2 kB |     9.5 kB |  7.0 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     50.6 kB |    17.1 kB | 15.3 kB |    81.3 kB |    20.8 kB | 16.9 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     22.7 kB |     9.2 kB |  8.5 kB |    59.3 kB |    13.3 kB | 10.3 kB |         4.2 kB |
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
| typedintl (namespace modules)             |    3.2 MiB |              7.1 MiB |
| typedintl (simple syntax)                 |    2.3 MiB |              4.5 MiB |
| typedintl (ICU, runtime parser)           |    2.2 MiB |              5.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              6.1 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.3 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.5 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             17.6 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.4 MiB |             33.4 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.1 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |       Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |  120 ms |     588 ms |  468 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |  107 ms |     388 ms |  281 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  110 ms |     424 ms |  314 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  106 ms |     602 ms |  496 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  115 ms |    1485 ms | 1370 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  111 ms |    1063 ms |  952 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  105 ms |     613 ms |  508 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   96 ms |     256 ms |  160 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   98 ms |     388 ms |  290 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 3.41 s |  4.26 s | 1656 MiB |      4,161,536 |             +22% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 2.81 s |  3.62 s | 1643 MiB |      4,489,596 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 9.94 s | 13.10 s | 2039 MiB |      3,038,207 |             +12% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 8.90 s | 11.90 s | 1979 MiB |      3,226,395 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         32,887 B |          12,519 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.7× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 12.7 ms | 14.0 ms |       12.7 µs |
|      4,000 | 47.0 ms | 49.2 ms |       11.7 µs |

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

- Microbenchmarks. Each table comes from one machine, but different tables may come from different machines (the release runs stage groups on separate runners, listed above the tables). Absolute numbers vary by CPU, Node version and load; compare rows within a table, and re-run on your hardware before deciding.
- Some features are app code, not the library: the simple syntax and rosetta have no plural or select, so the cell uses `t.match` or a function value; Paraglide returns rich text as parts that frameworks render. These are footnoted, and they flatter the library because there is no message parsing at all.
- Fallback differs by design: typedintl, i18next and formatjs fall back at lookup time; Lingui and Paraglide fill missing messages at compile time; use-intl and typesafe-i18n merge dictionaries at load time (as their docs suggest), so their fallback cell is an ordinary lookup.
- Paraglide's runtime uses the `globalVariable` strategy in the timed runs, because the default `cookie` strategy needs `document`; its bundle uses the default strategy.
- Lingui has no ICU number skeletons, so its payment message uses a named `eur` format passed at the call site.
- typesafe-i18n's generator needs the TypeScript compiler API, which TypeScript 7 no longer ships, so its type-checking row uses `typesafeI18nObject` instead of generated types.
- The namespace stages have no typedintl 0.3 row: the workspace installs only npm versions at least 7 days old (`minimumReleaseAge`), and 0.2 and 0.3 were less than 7 days old at this run, while 0.1.0 predates split namespaces. For reference, `vite-size.scale.test.ts` records the same app written for 0.3.1's split runtime and built from its tag: a 13,429-byte root entry (gzip) and 1 root file on Vite 8.
- The namespace runtime row has no cold start: a fresh instance loads its namespaces asynchronously, so its first format follows an `await`. Its locale switch uses `forLocale`, because `setLocale` waits for the new locale's namespaces.
- use-intl's precompiled mode (`icu-minify`, enabled by the next-intl plugin) is not benchmarked; the row is the default runtime-parse `createTranslator`.
