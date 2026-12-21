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

Last run: 2026-12-21 · typedintl `80149d1` · 5 rounds. The stages ran on 3 machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.

- runtime: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.17,0.39,0.18] → [1.41,1.35,0.81] · 532 s
- size: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.44,0.79,0.28] → [2.33,0.8,0.29] · 3 s
- memory: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.33,0.8,0.29] → [2.2,0.82,0.3] · 12 s
- typecheck: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.2,0.82,0.3] → [2.77,1.08,0.4] · 23 s
- typecost: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [0.8,0.25,0.13] → [2.09,0.91,0.38] · 93 s
- firstload: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [2.09,0.91,0.38] → [2.09,0.91,0.38] · 1 s
- hydration: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [2.09,0.91,0.38] → [2.09,0.91,0.38] · 1 s

Versions: `@typedintl/core@0.9.1`, `@typedintl/cli@0.9.1`, `i18next@27.2.12`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.4`, `use-intl@4.16.2`, `@lingui/core@6.13.0`, `@lingui/cli@6.13.0`, `@inlang/paraglide-js@3.5.1`, `@inlang/plugin-message-format@4.6.4`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.3`.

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
| typedintl (namespace modules)             | **72.8M** | **72.7M** |     8.79M |     7.72M |     13.4M | **568K** | **10.9M** |      70.6M |     8.66M |        n/a |
| typedintl (simple syntax)                 |     71.9M |     72.0M |     8.59M | **9.47M** | **36.6M** |     293K |     1.80M |      70.1M |     8.60M |       343K |
| typedintl (ICU, runtime parser)           |     71.8M |     71.9M |     8.47M |     7.68M |     13.5M |     565K |     10.9M |      70.1M | **8.92M** |       183K |
| typedintl (ICU, precompiled)              |     72.0M |     72.1M |     7.99M |     7.04M |     12.0M |     558K |     9.89M |      70.0M |     8.86M |       226K |
| i18next                                   |      531K |      502K |      314K |      216K |      470K |    76.6K |       n/a |       447K |      143K |      39.4K |
| i18next + i18next-icu                     |      627K |      597K |      466K |      164K |      549K |     158K |       n/a |       528K |      161K |      26.4K |
| @formatjs/intl (runtime parse)            |      111K |      111K |      104K |     80.1K |      106K |    71.9K |      104K |      69.3K |     40.3K |      41.5K |
| @formatjs/intl (`formatjs compile --ast`) |     44.6M |     43.2M |     98.1K |     73.7K |     97.9K |    66.7K |     98.4K |      68.0K |      154K |      47.6K |
| use-intl (next-intl core)                 |     30.3M |     5.47M |     1.17M |      400K |     1.56M |     251K |     1.15M |      30.3M |      687K |      67.5K |
| Lingui (compiled catalogs)                |     9.55M |     9.19M |     3.76M |      230K |     1.75M |     267K |       n/a |      8.83M |     1.18M |       750K |
| Paraglide JS (compiled functions)         |     34.0M |     34.1M | **17.6M** |      795K |     33.2M |    18.2K |     10.3M | **711.2M** |     4.97M |  **8.45M** |
| typesafe-i18n                             |     8.29M |      842K |     3.98M |     1.39M |      557K |     419K |       n/a |      8.32M |     79.5K |      14.3K |
| rosetta (baseline)                        |     8.19M |     6.49M |     1.12M |     3.07M |     22.6M |     559K |       n/a |        n/a |     3.49M |      1.10M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 72.8M | 13.7 ns | 13.9 ns | 0.5% |         1.3% |      1.00× |
| typedintl (ICU, precompiled)              | 72.0M | 13.9 ns | 14.0 ns | 0.7% |         0.4% |      1.01× |
| typedintl (simple syntax)                 | 71.9M | 13.9 ns | 14.0 ns | 0.7% |         3.9% |      1.01× |
| typedintl (ICU, runtime parser)           | 71.8M | 13.9 ns | 14.0 ns | 0.6% |         1.8% |      1.01× |
| @formatjs/intl (`formatjs compile --ast`) | 44.6M | 22.4 ns | 22.4 ns | 0.9% |         1.9% |      1.63× |
| Paraglide JS (compiled functions)         | 34.0M | 29.4 ns | 31.0 ns | 1.4% |        11.7% |      2.14× |
| use-intl (next-intl core)                 | 30.3M | 33.0 ns | 34.4 ns | 1.4% |         1.2% |      2.41× |
| Lingui (compiled catalogs)                | 9.55M |  105 ns |  108 ns | 2.6% |         3.7% |      7.62× |
| typesafe-i18n                             | 8.29M |  121 ns |  135 ns | 3.1% |        15.3% |      8.78× |
| rosetta (baseline)                        | 8.19M |  122 ns |  135 ns | 2.1% |         4.1% |      8.88× |
| i18next + i18next-icu                     |  627K | 1.59 µs | 1.64 µs | 7.6% |         4.3% |    116.07× |
| i18next                                   |  531K | 1.88 µs | 1.94 µs | 7.9% |         4.2% |    136.96× |
| @formatjs/intl (runtime parse)            |  111K | 9.02 µs | 9.06 µs | 0.3% |         1.0% |    656.45× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 72.7M | 13.8 ns | 13.9 ns | 0.7% |         0.2% |      1.00× |
| typedintl (ICU, precompiled)              | 72.1M | 13.9 ns | 13.9 ns | 0.4% |         2.0% |      1.01× |
| typedintl (simple syntax)                 | 72.0M | 13.9 ns | 14.0 ns | 0.8% |         2.2% |      1.01× |
| typedintl (ICU, runtime parser)           | 71.9M | 13.9 ns | 14.1 ns | 0.6% |         1.2% |      1.01× |
| @formatjs/intl (`formatjs compile --ast`) | 43.2M | 23.1 ns | 23.2 ns | 1.2% |         0.1% |      1.68× |
| Paraglide JS (compiled functions)         | 34.1M | 29.3 ns | 31.8 ns | 1.4% |        12.0% |      2.13× |
| Lingui (compiled catalogs)                | 9.19M |  109 ns |  112 ns | 2.7% |         2.7% |      7.91× |
| rosetta (baseline)                        | 6.49M |  154 ns |  157 ns | 2.7% |         6.9% |     11.20× |
| use-intl (next-intl core)                 | 5.47M |  183 ns |  187 ns | 3.3% |        10.1% |     13.29× |
| typesafe-i18n                             |  842K | 1.19 µs | 1.22 µs | 4.0% |         6.2% |     86.26× |
| i18next + i18next-icu                     |  597K | 1.67 µs | 1.73 µs | 5.2% |         3.0% |    121.65× |
| i18next                                   |  502K | 1.99 µs | 2.05 µs | 7.5% |         4.3% |    144.66× |
| @formatjs/intl (runtime parse)            |  111K | 9.00 µs | 9.05 µs | 1.7% |         1.0% |    653.74× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 17.6M |  56.9 ns |  61.7 ns | 2.2% |         7.5% |      1.00× |
| typedintl (namespace modules)             | 8.79M |   114 ns |   116 ns | 2.8% |         5.5% |      2.00× |
| typedintl (simple syntax)                 | 8.59M |   116 ns |   119 ns | 2.6% |         4.0% |      2.05× |
| typedintl (ICU, runtime parser)           | 8.47M |   118 ns |   121 ns | 2.2% |         5.2% |      2.08× |
| typedintl (ICU, precompiled)              | 7.99M |   125 ns |   140 ns | 3.6% |         2.8% |      2.20× |
| typesafe-i18n                             | 3.98M |   251 ns |   276 ns | 4.1% |        10.3% |      4.41× |
| Lingui (compiled catalogs)                | 3.76M |   266 ns |   269 ns | 3.8% |         2.1% |      4.68× |
| use-intl (next-intl core)                 | 1.17M |   854 ns |   878 ns | 7.1% |         6.1% |     15.01× |
| rosetta (baseline)                        | 1.12M |   892 ns |   918 ns | 4.1% |         2.1% |     15.67× |
| i18next + i18next-icu                     |  466K |  2.14 µs |  2.19 µs | 6.6% |         2.5% |     37.68× |
| i18next                                   |  314K |  3.18 µs |  3.27 µs | 3.9% |         2.7% |     55.96× |
| @formatjs/intl (runtime parse)            |  104K |  9.58 µs |  9.61 µs | 2.2% |         1.6% |    168.37× |
| @formatjs/intl (`formatjs compile --ast`) | 98.1K | 10.19 µs | 10.21 µs | 0.9% |         0.6% |    179.13× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 9.47M |   106 ns |   115 ns | 1.9% |         4.7% |      1.00× |
| typedintl (namespace modules)             | 7.72M |   130 ns |   132 ns | 2.3% |        19.4% |      1.23× |
| typedintl (ICU, runtime parser)           | 7.68M |   130 ns |   133 ns | 2.4% |         7.0% |      1.23× |
| typedintl (ICU, precompiled)              | 7.04M |   142 ns |   145 ns | 3.5% |         5.9% |      1.34× |
| rosetta (baseline)                        | 3.07M |   326 ns |   335 ns | 3.6% |         4.0% |      3.09× |
| typesafe-i18n                             | 1.39M |   720 ns |   744 ns | 4.0% |         3.4% |      6.82× |
| Paraglide JS (compiled functions)         |  795K |  1.26 µs |  1.32 µs | 4.7% |         2.4% |     11.91× |
| use-intl (next-intl core)                 |  400K |  2.50 µs |  2.58 µs | 6.1% |         2.2% |     23.68× |
| Lingui (compiled catalogs)                |  230K |  4.35 µs |  4.54 µs | 3.6% |         9.4% |     41.23× |
| i18next                                   |  216K |  4.62 µs |  4.66 µs | 4.2% |         3.7% |     43.76× |
| i18next + i18next-icu                     |  164K |  6.11 µs |  6.14 µs | 2.1% |         1.3% |     57.83× |
| @formatjs/intl (runtime parse)            | 80.1K | 12.48 µs | 12.54 µs | 0.5% |         1.8% |    118.18× |
| @formatjs/intl (`formatjs compile --ast`) | 73.7K | 13.56 µs | 13.58 µs | 0.4% |         1.2% |    128.42× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 36.6M |  27.3 ns |  27.6 ns |  0.7% |         0.9% |      1.00× |
| Paraglide JS (compiled functions)         | 33.2M |  30.1 ns |  32.7 ns |  1.5% |        14.9% |      1.10× |
| rosetta (baseline)                        | 22.6M |  44.3 ns |  46.6 ns |  1.7% |         1.5% |      1.62× |
| typedintl (ICU, runtime parser)           | 13.5M |  74.3 ns |  77.0 ns |  1.3% |         5.1% |      2.72× |
| typedintl (namespace modules)             | 13.4M |  74.4 ns |  79.2 ns |  2.1% |         3.2% |      2.72× |
| typedintl (ICU, precompiled)              | 12.0M |  83.6 ns |  86.1 ns |  1.8% |         1.8% |      3.06× |
| Lingui (compiled catalogs)                | 1.75M |   572 ns |   591 ns |  6.8% |         2.9% |     20.93× |
| use-intl (next-intl core)                 | 1.56M |   639 ns |   647 ns |  5.0% |         4.7% |     23.39× |
| typesafe-i18n                             |  557K |  1.80 µs |  1.84 µs |  5.6% |         1.5% |     65.72× |
| i18next + i18next-icu                     |  549K |  1.82 µs |  1.88 µs |  7.9% |         2.4% |     66.58× |
| i18next                                   |  470K |  2.13 µs |  2.28 µs | 10.7% |         1.5% |     77.85× |
| @formatjs/intl (runtime parse)            |  106K |  9.47 µs |  9.50 µs |  0.2% |         1.3% |    346.30× |
| @formatjs/intl (`formatjs compile --ast`) | 97.9K | 10.22 µs | 10.26 µs |  1.9% |         3.9% |    373.78× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             |  568K |  1.76 µs |  1.96 µs | 5.8% |         2.7% |      1.00× |
| typedintl (ICU, runtime parser)           |  565K |  1.77 µs |  1.94 µs | 2.9% |         4.2% |      1.01× |
| rosetta (baseline)                        |  559K |  1.79 µs |  1.88 µs | 3.2% |         0.5% |      1.01× |
| typedintl (ICU, precompiled)              |  558K |  1.79 µs |  1.93 µs | 3.6% |         2.1% |      1.02× |
| typesafe-i18n                             |  419K |  2.39 µs |  2.42 µs | 7.3% |         1.7% |      1.36× |
| typedintl (simple syntax)                 |  293K |  3.41 µs |  3.46 µs | 2.4% |         3.3% |      1.93× |
| Lingui (compiled catalogs)                |  267K |  3.74 µs |  3.81 µs | 3.4% |         2.4% |      2.12× |
| use-intl (next-intl core)                 |  251K |  3.99 µs |  4.03 µs | 4.9% |         3.1% |      2.26× |
| i18next + i18next-icu                     |  158K |  6.33 µs |  6.38 µs | 1.4% |         2.2% |      3.59× |
| i18next                                   | 76.6K | 13.06 µs | 13.15 µs | 1.2% |         1.9% |      7.41× |
| @formatjs/intl (runtime parse)            | 71.9K | 13.91 µs | 13.94 µs | 0.3% |         0.9% |      7.90× |
| @formatjs/intl (`formatjs compile --ast`) | 66.7K | 15.00 µs | 15.06 µs | 0.5% |         1.1% |      8.52× |
| Paraglide JS (compiled functions)         | 18.2K | 55.02 µs | 55.70 µs | 0.7% |         2.1% |     31.23× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 10.9M |  91.4 ns |  99.1 ns | 2.5% |         2.2% |      1.00× |
| typedintl (ICU, runtime parser)           | 10.9M |  91.8 ns |  96.2 ns | 2.4% |         1.5% |      1.00× |
| Paraglide JS (compiled functions)         | 10.3M |  96.7 ns |   109 ns | 2.7% |        11.5% |      1.06× |
| typedintl (ICU, precompiled)              | 9.89M |   101 ns |   105 ns | 2.5% |         5.6% |      1.11× |
| typedintl (simple syntax)                 | 1.80M |   557 ns |   566 ns | 4.7% |         2.4% |      6.09× |
| use-intl (next-intl core)                 | 1.15M |   869 ns |   893 ns | 5.5% |         3.8% |      9.51× |
| @formatjs/intl (runtime parse)            |  104K |  9.66 µs |  9.72 µs | 0.4% |         0.9% |    105.65× |
| @formatjs/intl (`formatjs compile --ast`) | 98.4K | 10.16 µs | 10.30 µs | 4.8% |         1.0% |    111.19× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 711.2M |   1.4 ns |   1.4 ns | 0.8% |         0.0% |      1.00× |
| typedintl (namespace modules)             |  70.6M |  14.2 ns |  14.2 ns | 0.4% |         1.2% |     10.08× |
| typedintl (simple syntax)                 |  70.1M |  14.3 ns |  14.4 ns | 0.6% |         1.1% |     10.14× |
| typedintl (ICU, runtime parser)           |  70.1M |  14.3 ns |  14.4 ns | 0.5% |         1.7% |     10.15× |
| typedintl (ICU, precompiled)              |  70.0M |  14.3 ns |  14.4 ns | 0.6% |         1.0% |     10.16× |
| use-intl (next-intl core)                 |  30.3M |  33.1 ns |  34.0 ns | 1.5% |         2.1% |     23.51× |
| Lingui (compiled catalogs)                |  8.83M |   113 ns |   116 ns | 3.1% |         1.3% |     80.56× |
| typesafe-i18n                             |  8.32M |   120 ns |   136 ns | 2.8% |        11.7% |     85.53× |
| i18next + i18next-icu                     |   528K |  1.89 µs |  1.93 µs | 7.6% |         4.3% |   1346.07× |
| i18next                                   |   447K |  2.24 µs |  2.30 µs | 7.4% |         3.2% |   1590.80× |
| @formatjs/intl (runtime parse)            |  69.3K | 14.42 µs | 14.52 µs | 1.6% |         1.5% |  10256.49× |
| @formatjs/intl (`formatjs compile --ast`) |  68.0K | 14.72 µs | 14.81 µs | 1.0% |         2.2% |  10466.67× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           | 8.92M |   112 ns |   126 ns |  3.0% |         4.5% |      1.00× |
| typedintl (ICU, precompiled)              | 8.86M |   113 ns |   120 ns |  2.6% |         6.6% |      1.01× |
| typedintl (namespace modules)             | 8.66M |   115 ns |   117 ns |  2.1% |         8.9% |      1.03× |
| typedintl (simple syntax)                 | 8.60M |   116 ns |   121 ns |  2.4% |         1.0% |      1.04× |
| Paraglide JS (compiled functions)         | 4.97M |   201 ns |   214 ns |  3.6% |         5.1% |      1.79× |
| rosetta (baseline)                        | 3.49M |   287 ns |   303 ns |  3.2% |         4.8% |      2.56× |
| Lingui (compiled catalogs)                | 1.18M |   847 ns |   894 ns |  5.2% |         5.9% |      7.55× |
| use-intl (next-intl core)                 |  687K |  1.46 µs |  2.11 µs | 35.9% |        47.1% |     12.99× |
| i18next + i18next-icu                     |  161K |  6.22 µs |  6.28 µs |  1.6% |         3.5% |     55.51× |
| @formatjs/intl (`formatjs compile --ast`) |  154K |  6.50 µs |  6.63 µs |  1.0% |         4.2% |     57.95× |
| i18next                                   |  143K |  6.99 µs |  7.10 µs |  2.4% |         2.8% |     62.34× |
| typesafe-i18n                             | 79.5K | 12.58 µs | 12.76 µs |  1.5% |         4.5% |    112.22× |
| @formatjs/intl (runtime parse)            | 40.3K | 24.81 µs | 24.90 µs |  0.5% |         2.4% |    221.23× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 8.45M |   118 ns |   132 ns |  2.6% |         8.4% |      1.00× |
| rosetta (baseline)                        | 1.10M |   910 ns |   934 ns |  4.0% |         9.4% |      7.69× |
| Lingui (compiled catalogs)                |  750K |  1.33 µs |  1.36 µs |  3.6% |         6.4% |     11.26× |
| typedintl (simple syntax)                 |  343K |  2.92 µs |  3.00 µs |  3.8% |         7.9% |     24.62× |
| typedintl (ICU, precompiled)              |  226K |  4.42 µs |  4.51 µs |  4.2% |         8.9% |     37.32× |
| typedintl (ICU, runtime parser)           |  183K |  5.45 µs |  5.50 µs |  1.5% |         5.2% |     46.03× |
| use-intl (next-intl core)                 | 67.5K | 14.81 µs | 17.81 µs |  8.7% |        12.2% |    125.10× |
| @formatjs/intl (`formatjs compile --ast`) | 47.6K | 21.02 µs | 21.20 µs |  2.9% |        25.1% |    177.56× |
| @formatjs/intl (runtime parse)            | 41.5K | 24.07 µs | 29.10 µs |  5.5% |        23.6% |    203.29× |
| i18next                                   | 39.4K | 25.40 µs | 36.97 µs | 10.4% |       108.6% |    214.50× |
| i18next + i18next-icu                     | 26.4K | 37.88 µs | 38.56 µs |  4.6% |       102.8% |    319.95× |
| typesafe-i18n                             | 14.3K | 69.96 µs | 86.02 µs |  5.3% |         3.3% |    590.88× |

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
| i18next                                   |     52.2 kB |    16.9 kB | 15.3 kB |    83.7 kB |    20.7 kB | 17.0 kB |         3.8 kB |
| i18next + i18next-icu                     |     94.6 kB |    29.7 kB | 26.4 kB |   125.3 kB |    33.3 kB | 28.0 kB |         3.5 kB |
| @formatjs/intl (runtime parse)            |     46.3 kB |    13.4 kB | 12.0 kB |    77.0 kB |    17.1 kB | 13.6 kB |         3.6 kB |
| @formatjs/intl (`formatjs compile --ast`) |     20.0 kB |     6.1 kB |  5.5 kB |    67.7 kB |     9.9 kB |  7.3 kB |         3.8 kB |
| use-intl (next-intl core)                 |     46.8 kB |    14.7 kB | 13.0 kB |    77.5 kB |    18.3 kB | 14.7 kB |         3.7 kB |
| Lingui (compiled catalogs)                |      6.3 kB |     2.6 kB |  2.3 kB |    40.3 kB |     6.2 kB |  4.0 kB |         3.6 kB |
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
| typedintl (namespace modules)           |  110 ms |     558 ms |  449 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |  103 ms |     368 ms |  265 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  107 ms |     419 ms |  312 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  108 ms |     580 ms |  473 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  116 ms |    1463 ms | 1347 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  111 ms |    1008 ms |  897 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  102 ms |     562 ms |  460 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   95 ms |     249 ms |  154 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   98 ms |     354 ms |  256 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 2.65 s |  3.44 s | 1655 MiB |      4,161,536 |             +18% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 2.26 s |  3.05 s | 1643 MiB |      4,489,596 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 8.43 s | 10.73 s | 2070 MiB |      3,038,207 |             +12% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 7.55 s |  9.93 s | 1983 MiB |      3,226,395 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         32,883 B |          12,516 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.3× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 11.1 ms | 11.5 ms |       11.1 µs |
|      4,000 | 37.1 ms | 39.2 ms |        9.3 µs |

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
