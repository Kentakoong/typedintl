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

Last run: 2026-12-20 · typedintl `5cfd083` · 5 rounds. The stages ran on 3 machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.

- runtime: INTEL(R) XEON(R) PLATINUM 8573C (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.39,0.4,0.14] → [1.63,1.44,0.81] · 511 s
- size: AMD EPYC 9V45 96-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.37,0.35,0.12] → [1.34,0.37,0.12] · 2 s
- memory: AMD EPYC 9V45 96-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.34,0.37,0.12] → [1.63,0.44,0.15] · 8 s
- typecheck: AMD EPYC 9V45 96-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.63,0.44,0.15] → [1.84,0.58,0.2] · 17 s
- typecost: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.35,0.39,0.14] → [1.83,0.87,0.34] · 94 s
- firstload: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.83,0.87,0.34] → [1.83,0.87,0.34] · 1 s
- hydration: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.83,0.87,0.34] → [1.83,0.87,0.34] · 1 s

Versions: `@typedintl/core@0.6.0`, `@typedintl/cli@0.6.0`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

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
| typedintl (namespace modules)             | **94.8M** | **94.3M** |     9.59M |     8.32M |     15.7M | **709K** |     12.5M |      91.8M |     9.45M |        n/a |
| typedintl (simple syntax)                 |     91.8M |     91.8M |     8.55M | **11.0M** | **49.8M** |     368K |     1.94M |      89.7M | **9.99M** |       381K |
| typedintl (ICU, runtime parser)           |     92.0M |     92.0M |     9.55M |     8.30M |     15.5M |     706K | **12.6M** |      89.6M |     9.88M |       204K |
| typedintl (ICU, precompiled)              |     91.8M |     91.8M |     8.97M |     7.83M |     14.0M |     703K |     11.3M |      89.6M |     9.86M |       252K |
| i18next                                   |      638K |      602K |      383K |      252K |      574K |    85.9K |       n/a |       532K |      173K |      43.3K |
| i18next + i18next-icu                     |      796K |      735K |      581K |      184K |      709K |     175K |       n/a |       636K |      191K |      30.7K |
| @formatjs/intl (runtime parse)            |      117K |      116K |      110K |     85.2K |      112K |    75.7K |      110K |      73.0K |     42.5K |      43.7K |
| @formatjs/intl (`formatjs compile --ast`) |     54.2M |     51.0M |      104K |     77.0K |      102K |    70.7K |      104K |      71.1K |      194K |      49.4K |
| use-intl (next-intl core)                 |     31.2M |     5.29M |     1.31M |      449K |     1.59M |     272K |     1.30M |      31.2M |      458K |      63.8K |
| Lingui (compiled catalogs)                |     7.86M |     7.72M |     3.11M |      268K |     1.75M |     315K |       n/a |      7.59M |     1.31M |       820K |
| Paraglide JS (compiled functions)         |     37.3M |     37.0M | **17.5M** |      962K |     37.6M |    22.1K |     11.7M | **691.9M** |     4.91M |  **8.30M** |
| typesafe-i18n                             |     9.18M |     1.01M |     3.91M |     1.84M |      620K |     524K |       n/a |      9.04M |     84.7K |      17.7K |
| rosetta (baseline)                        |     8.62M |     6.48M |     1.22M |     3.29M |     25.4M |     691K |       n/a |        n/a |     3.53M |      1.18M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 94.8M | 10.5 ns | 10.7 ns | 0.6% |         6.2% |      1.00× |
| typedintl (ICU, runtime parser)           | 92.0M | 10.9 ns | 11.0 ns | 0.5% |         6.0% |      1.03× |
| typedintl (simple syntax)                 | 91.8M | 10.9 ns | 11.3 ns | 0.7% |         5.9% |      1.03× |
| typedintl (ICU, precompiled)              | 91.8M | 10.9 ns | 11.3 ns | 0.7% |         0.5% |      1.03× |
| @formatjs/intl (`formatjs compile --ast`) | 54.2M | 18.5 ns | 18.9 ns | 0.9% |         2.2% |      1.75× |
| Paraglide JS (compiled functions)         | 37.3M | 26.8 ns | 28.9 ns | 1.4% |        12.3% |      2.54× |
| use-intl (next-intl core)                 | 31.2M | 32.0 ns | 40.2 ns | 2.2% |        16.1% |      3.04× |
| typesafe-i18n                             | 9.18M |  109 ns |  119 ns | 2.1% |         4.7% |     10.33× |
| rosetta (baseline)                        | 8.62M |  116 ns |  128 ns | 2.0% |         1.6% |     11.00× |
| Lingui (compiled catalogs)                | 7.86M |  127 ns |  132 ns | 2.7% |         3.8% |     12.06× |
| i18next + i18next-icu                     |  796K | 1.26 µs | 1.29 µs | 6.8% |         9.8% |    119.18× |
| i18next                                   |  638K | 1.57 µs | 1.75 µs | 7.2% |        12.1% |    148.65× |
| @formatjs/intl (runtime parse)            |  117K | 8.52 µs | 8.61 µs | 1.1% |         2.4% |    807.67× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 94.3M | 10.6 ns | 11.1 ns | 0.7% |         0.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 92.0M | 10.9 ns | 10.9 ns | 0.5% |         0.3% |      1.02× |
| typedintl (simple syntax)                 | 91.8M | 10.9 ns | 11.0 ns | 0.5% |         0.9% |      1.03× |
| typedintl (ICU, precompiled)              | 91.8M | 10.9 ns | 11.2 ns | 0.5% |         3.6% |      1.03× |
| @formatjs/intl (`formatjs compile --ast`) | 51.0M | 19.6 ns | 20.1 ns | 0.7% |         0.4% |      1.85× |
| Paraglide JS (compiled functions)         | 37.0M | 27.0 ns | 28.9 ns | 1.5% |        10.1% |      2.55× |
| Lingui (compiled catalogs)                | 7.72M |  130 ns |  133 ns | 2.8% |         2.1% |     12.21× |
| rosetta (baseline)                        | 6.48M |  154 ns |  168 ns | 2.7% |         3.8% |     14.53× |
| use-intl (next-intl core)                 | 5.29M |  189 ns |  226 ns | 2.7% |         6.5% |     17.83× |
| typesafe-i18n                             | 1.01M |  988 ns | 1.03 µs | 5.6% |        11.1% |     93.13× |
| i18next + i18next-icu                     |  735K | 1.36 µs | 1.44 µs | 7.8% |         7.0% |    128.16× |
| i18next                                   |  602K | 1.66 µs | 1.74 µs | 7.2% |         4.9% |    156.58× |
| @formatjs/intl (runtime parse)            |  116K | 8.61 µs | 8.66 µs | 0.3% |         1.6% |    811.09× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 17.5M | 57.0 ns | 62.5 ns | 2.2% |        11.4% |      1.00× |
| typedintl (namespace modules)             | 9.59M |  104 ns |  109 ns | 2.3% |        11.8% |      1.83× |
| typedintl (ICU, runtime parser)           | 9.55M |  105 ns |  114 ns | 1.9% |        11.1% |      1.84× |
| typedintl (ICU, precompiled)              | 8.97M |  111 ns |  124 ns | 2.4% |         9.2% |      1.95× |
| typedintl (simple syntax)                 | 8.55M |  117 ns |  138 ns | 1.9% |         8.6% |      2.05× |
| typesafe-i18n                             | 3.91M |  256 ns |  275 ns | 3.1% |         7.0% |      4.49× |
| Lingui (compiled catalogs)                | 3.11M |  321 ns |  330 ns | 4.9% |         2.5% |      5.63× |
| use-intl (next-intl core)                 | 1.31M |  761 ns |  784 ns | 5.8% |         4.2% |     13.34× |
| rosetta (baseline)                        | 1.22M |  819 ns |  834 ns | 4.2% |         1.9% |     14.35× |
| i18next + i18next-icu                     |  581K | 1.72 µs | 1.78 µs | 8.5% |         6.3% |     30.18× |
| i18next                                   |  383K | 2.61 µs | 2.85 µs | 7.4% |         8.7% |     45.73× |
| @formatjs/intl (runtime parse)            |  110K | 9.05 µs | 9.13 µs | 0.6% |         1.4% |    158.68× |
| @formatjs/intl (`formatjs compile --ast`) |  104K | 9.57 µs | 9.64 µs | 0.5% |         1.8% |    167.81× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 11.0M |  90.8 ns |  93.6 ns | 1.3% |         6.8% |      1.00× |
| typedintl (namespace modules)             | 8.32M |   120 ns |   133 ns | 2.3% |         4.1% |      1.32× |
| typedintl (ICU, runtime parser)           | 8.30M |   121 ns |   127 ns | 2.8% |         6.1% |      1.33× |
| typedintl (ICU, precompiled)              | 7.83M |   128 ns |   136 ns | 2.1% |         4.4% |      1.41× |
| rosetta (baseline)                        | 3.29M |   304 ns |   319 ns | 3.2% |         0.6% |      3.34× |
| typesafe-i18n                             | 1.84M |   542 ns |   564 ns | 3.7% |         2.6% |      5.97× |
| Paraglide JS (compiled functions)         |  962K |  1.04 µs |  1.10 µs | 6.2% |         4.3% |     11.45× |
| use-intl (next-intl core)                 |  449K |  2.23 µs |  2.30 µs | 4.0% |         7.3% |     24.56× |
| Lingui (compiled catalogs)                |  268K |  3.73 µs |  3.94 µs | 4.9% |         7.3% |     41.11× |
| i18next                                   |  252K |  3.96 µs |  4.15 µs | 5.0% |         3.6% |     43.63× |
| i18next + i18next-icu                     |  184K |  5.42 µs |  5.55 µs | 2.8% |         3.8% |     59.70× |
| @formatjs/intl (runtime parse)            | 85.2K | 11.74 µs | 11.80 µs | 0.3% |         1.2% |    129.33× |
| @formatjs/intl (`formatjs compile --ast`) | 77.0K | 12.98 µs | 13.02 µs | 0.7% |         1.9% |    142.97× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 49.8M | 20.1 ns | 21.1 ns | 0.6% |         2.7% |      1.00× |
| Paraglide JS (compiled functions)         | 37.6M | 26.6 ns | 28.6 ns | 1.7% |        15.8% |      1.32× |
| rosetta (baseline)                        | 25.4M | 39.4 ns | 41.9 ns | 1.2% |         3.7% |      1.96× |
| typedintl (namespace modules)             | 15.7M | 63.6 ns | 67.5 ns | 2.2% |         6.4% |      3.17× |
| typedintl (ICU, runtime parser)           | 15.5M | 64.5 ns | 71.2 ns | 2.3% |         3.0% |      3.21× |
| typedintl (ICU, precompiled)              | 14.0M | 71.5 ns | 78.8 ns | 1.9% |         1.0% |      3.56× |
| Lingui (compiled catalogs)                | 1.75M |  570 ns |  592 ns | 7.4% |         3.5% |     28.38× |
| use-intl (next-intl core)                 | 1.59M |  627 ns |  656 ns | 3.6% |         1.5% |     31.21× |
| i18next + i18next-icu                     |  709K | 1.41 µs | 1.55 µs | 5.8% |         9.9% |     70.24× |
| typesafe-i18n                             |  620K | 1.61 µs | 1.69 µs | 3.8% |        11.2% |     80.21× |
| i18next                                   |  574K | 1.74 µs | 1.80 µs | 9.1% |         7.7% |     86.73× |
| @formatjs/intl (runtime parse)            |  112K | 8.95 µs | 8.98 µs | 0.3% |         0.6% |    445.36× |
| @formatjs/intl (`formatjs compile --ast`) |  102K | 9.81 µs | 9.85 µs | 1.0% |         0.8% |    488.12× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             |  709K |  1.41 µs |  1.58 µs | 4.3% |         1.5% |      1.00× |
| typedintl (ICU, runtime parser)           |  706K |  1.42 µs |  1.54 µs | 4.8% |         1.5% |      1.00× |
| typedintl (ICU, precompiled)              |  703K |  1.42 µs |  1.63 µs | 7.6% |         6.3% |      1.01× |
| rosetta (baseline)                        |  691K |  1.45 µs |  1.56 µs | 6.3% |         6.5% |      1.03× |
| typesafe-i18n                             |  524K |  1.91 µs |  2.00 µs | 4.5% |         6.3% |      1.35× |
| typedintl (simple syntax)                 |  368K |  2.72 µs |  2.75 µs | 3.5% |         2.7% |      1.93× |
| Lingui (compiled catalogs)                |  315K |  3.17 µs |  3.44 µs | 4.0% |         5.7% |      2.25× |
| use-intl (next-intl core)                 |  272K |  3.68 µs |  3.86 µs | 5.3% |         4.3% |      2.61× |
| i18next + i18next-icu                     |  175K |  5.72 µs |  5.77 µs | 4.1% |         1.5% |      4.06× |
| i18next                                   | 85.9K | 11.64 µs | 11.75 µs | 2.2% |         1.2% |      8.26× |
| @formatjs/intl (runtime parse)            | 75.7K | 13.20 µs | 13.24 µs | 0.6% |         2.6% |      9.37× |
| @formatjs/intl (`formatjs compile --ast`) | 70.7K | 14.14 µs | 14.17 µs | 0.8% |         1.4% |     10.03× |
| Paraglide JS (compiled functions)         | 22.1K | 45.18 µs | 45.35 µs | 0.4% |         0.9% |     32.05× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           | 12.6M | 79.4 ns | 89.3 ns | 2.2% |         7.7% |      1.00× |
| typedintl (namespace modules)             | 12.5M | 80.2 ns | 90.9 ns | 2.1% |         3.7% |      1.01× |
| Paraglide JS (compiled functions)         | 11.7M | 85.4 ns |  102 ns | 2.9% |         5.9% |      1.08× |
| typedintl (ICU, precompiled)              | 11.3M | 88.7 ns |  103 ns | 2.2% |        15.9% |      1.12× |
| typedintl (simple syntax)                 | 1.94M |  514 ns |  542 ns | 6.4% |         8.8% |      6.48× |
| use-intl (next-intl core)                 | 1.30M |  767 ns |  784 ns | 3.7% |         7.0% |      9.66× |
| @formatjs/intl (runtime parse)            |  110K | 9.11 µs | 9.15 µs | 0.6% |         2.8% |    114.71× |
| @formatjs/intl (`formatjs compile --ast`) |  104K | 9.64 µs | 9.68 µs | 0.8% |         2.2% |    121.39× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 691.9M |   1.4 ns |   1.5 ns | 1.1% |         4.8% |      1.00× |
| typedintl (namespace modules)             |  91.8M |  10.9 ns |  11.4 ns | 0.5% |         4.5% |      7.54× |
| typedintl (simple syntax)                 |  89.7M |  11.2 ns |  11.2 ns | 0.5% |         1.8% |      7.72× |
| typedintl (ICU, runtime parser)           |  89.6M |  11.2 ns |  11.2 ns | 0.6% |        14.5% |      7.72× |
| typedintl (ICU, precompiled)              |  89.6M |  11.2 ns |  11.2 ns | 0.5% |         0.3% |      7.72× |
| use-intl (next-intl core)                 |  31.2M |  32.1 ns |  45.9 ns | 1.9% |         4.5% |     22.19× |
| typesafe-i18n                             |  9.04M |   111 ns |   124 ns | 2.4% |        10.1% |     76.56× |
| Lingui (compiled catalogs)                |  7.59M |   132 ns |   136 ns | 2.3% |         2.9% |     91.16× |
| i18next + i18next-icu                     |   636K |  1.57 µs |  1.68 µs | 6.6% |        10.5% |   1087.42× |
| i18next                                   |   532K |  1.88 µs |  2.03 µs | 6.7% |         6.8% |   1301.36× |
| @formatjs/intl (runtime parse)            |  73.0K | 13.70 µs | 13.82 µs | 0.8% |         2.0% |   9479.54× |
| @formatjs/intl (`formatjs compile --ast`) |  71.1K | 14.07 µs | 14.18 µs | 0.6% |         0.9% |   9734.93× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 9.99M |   100 ns |   109 ns | 2.5% |         8.4% |      1.00× |
| typedintl (ICU, runtime parser)           | 9.88M |   101 ns |   110 ns | 2.4% |         7.1% |      1.01× |
| typedintl (ICU, precompiled)              | 9.86M |   101 ns |   117 ns | 2.6% |        15.1% |      1.01× |
| typedintl (namespace modules)             | 9.45M |   106 ns |   120 ns | 2.1% |        14.0% |      1.06× |
| Paraglide JS (compiled functions)         | 4.91M |   204 ns |   218 ns | 3.4% |         7.1% |      2.03× |
| rosetta (baseline)                        | 3.53M |   283 ns |   301 ns | 3.7% |         2.4% |      2.83× |
| Lingui (compiled catalogs)                | 1.31M |   762 ns |   783 ns | 3.9% |        11.7% |      7.61× |
| use-intl (next-intl core)                 |  458K |  2.18 µs |  2.34 µs | 3.2% |       143.9% |     21.80× |
| @formatjs/intl (`formatjs compile --ast`) |  194K |  5.15 µs |  5.28 µs | 1.4% |        11.0% |     51.43× |
| i18next + i18next-icu                     |  191K |  5.23 µs |  5.25 µs | 4.8% |         5.3% |     52.26× |
| i18next                                   |  173K |  5.80 µs |  5.86 µs | 4.0% |         7.9% |     57.91× |
| typesafe-i18n                             | 84.7K | 11.80 µs | 12.27 µs | 1.3% |         4.0% |    117.96× |
| @formatjs/intl (runtime parse)            | 42.5K | 23.51 µs | 23.63 µs | 0.5% |         1.7% |    234.95× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 8.30M |   120 ns |   137 ns | 2.1% |         5.6% |      1.00× |
| rosetta (baseline)                        | 1.18M |   848 ns |   893 ns | 5.6% |         1.9% |      7.04× |
| Lingui (compiled catalogs)                |  820K |  1.22 µs |  1.31 µs | 4.3% |        11.0% |     10.13× |
| typedintl (simple syntax)                 |  381K |  2.62 µs |  2.65 µs | 2.8% |        11.0% |     21.79× |
| typedintl (ICU, precompiled)              |  252K |  3.98 µs |  4.09 µs | 2.5% |         7.5% |     33.01× |
| typedintl (ICU, runtime parser)           |  204K |  4.91 µs |  4.96 µs | 2.8% |         2.0% |     40.79× |
| use-intl (next-intl core)                 | 63.8K | 15.67 µs | 18.38 µs | 4.9% |         4.7% |    130.15× |
| @formatjs/intl (`formatjs compile --ast`) | 49.4K | 20.23 µs | 20.38 µs | 1.9% |        20.0% |    167.96× |
| @formatjs/intl (runtime parse)            | 43.7K | 22.87 µs | 27.07 µs | 4.6% |        20.6% |    189.92× |
| i18next                                   | 43.3K | 23.07 µs | 23.42 µs | 8.4% |        48.1% |    191.56× |
| i18next + i18next-icu                     | 30.7K | 32.58 µs | 34.14 µs | 7.6% |        74.8% |    270.53× |
| typesafe-i18n                             | 17.7K | 56.45 µs | 65.02 µs | 5.5% |        11.7% |    468.76× |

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
| typedintl (namespace modules)             |     66.7 kB |    23.2 kB | 20.8 kB |    97.1 kB |    27.6 kB | 22.5 kB |         4.4 kB |
| typedintl (simple syntax)                 |     13.7 kB |     5.9 kB |  5.4 kB |    44.2 kB |     9.5 kB |  7.0 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     50.6 kB |    17.1 kB | 15.4 kB |    81.3 kB |    20.8 kB | 16.9 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     22.7 kB |     9.2 kB |  8.4 kB |    59.3 kB |    13.3 kB | 10.3 kB |         4.2 kB |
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
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |      Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |   86 ms |     379 ms | 293 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |   80 ms |     256 ms | 177 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |   83 ms |     289 ms | 206 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |   81 ms |     383 ms | 302 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |   89 ms |     971 ms | 883 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |   83 ms |     707 ms | 623 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |   76 ms |     380 ms | 305 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   78 ms |     183 ms | 106 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   77 ms |     267 ms | 190 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 2.70 s |  3.48 s | 1653 MiB |      4,134,976 |             +19% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 2.26 s |  3.06 s | 1640 MiB |      4,463,036 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 8.47 s | 10.88 s | 2069 MiB |      3,012,109 |             +11% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 7.62 s | 10.06 s | 1974 MiB |      3,200,297 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         32,844 B |          12,505 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.9× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 10.8 ms | 11.0 ms |       10.8 µs |
|      4,000 | 41.7 ms | 45.0 ms |       10.4 µs |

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
