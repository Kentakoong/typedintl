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

Last run: 2026-12-20 · AMD EPYC 9V45 96-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · typedintl `a01bdf8` · 5 rounds · load average [1.5,0.37,0.12] → [2.44,1.81,1]

Versions: `@typedintl/core@0.5.0`, `@typedintl/cli@0.5.0`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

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
| typedintl (namespace modules)             |     28.5M |     30.2M |     7.56M |     6.57M |     10.2M |     719K |     9.38M |      20.2M |     7.04M |        n/a |
| typedintl (simple syntax)                 |     29.2M |     21.3M |     5.29M | **6.76M** |     15.6M |     412K |     2.55M |      18.2M | **8.85M** |       569K |
| typedintl (ICU, runtime parser)           |     26.4M |     20.6M |     7.36M |     6.61M |     9.77M |     734K |     8.79M |      16.3M |     8.25M |       300K |
| typedintl (ICU, precompiled)              |     28.7M |     20.2M |     6.96M |     6.25M |     8.81M |     718K |     7.98M |      15.6M |     7.78M |       402K |
| i18next                                   |      796K |      752K |      432K |      294K |      643K |     112K |       n/a |       654K |      216K |      56.4K |
| i18next + i18next-icu                     |      906K |      845K |      685K |      232K |      761K |     226K |       n/a |       782K |      233K |      41.1K |
| @formatjs/intl (runtime parse)            |      161K |      165K |      152K |      114K |      149K |     104K |      151K |       101K |     57.6K |      58.1K |
| @formatjs/intl (`formatjs compile --ast`) | **67.7M** | **66.2M** |      143K |      105K |      139K |    98.2K |      144K |      99.9K |      236K |      65.3K |
| use-intl (next-intl core)                 |     43.5M |     8.27M |     1.59M |      544K |     2.14M |     337K |     1.54M |      44.7M |      273K |      76.2K |
| Lingui (compiled catalogs)                |     15.2M |     13.8M |     5.32M |      325K |     2.74M |     380K |       n/a |      13.4M |     1.91M |       973K |
| Paraglide JS (compiled functions)         |     51.4M |     53.0M | **26.2M** |     1.06M | **49.6M** |    27.6K | **16.5M** | **995.1M** |     7.59M |  **12.5M** |
| typesafe-i18n                             |     13.2M |     1.11M |     5.83M |     1.82M |      764K |     594K |       n/a |      13.5M |      110K |      19.0K |
| rosetta (baseline)                        |     12.5M |     9.83M |     1.49M |     4.12M |     34.9M | **752K** |       n/a |        n/a |     5.43M |      1.38M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 67.7M | 14.8 ns | 14.9 ns | 0.7% |         4.1% |      1.00× |
| Paraglide JS (compiled functions)         | 51.4M | 19.5 ns | 20.0 ns | 1.2% |        10.0% |      1.32× |
| use-intl (next-intl core)                 | 43.5M | 23.0 ns | 23.5 ns | 1.4% |         3.7% |      1.56× |
| typedintl (simple syntax)                 | 29.2M | 34.3 ns | 34.7 ns | 0.6% |        11.5% |      2.32× |
| typedintl (ICU, precompiled)              | 28.7M | 34.9 ns | 35.5 ns | 0.6% |        19.1% |      2.36× |
| typedintl (namespace modules)             | 28.5M | 35.1 ns | 35.9 ns | 1.0% |        14.1% |      2.38× |
| typedintl (ICU, runtime parser)           | 26.4M | 37.9 ns | 38.8 ns | 0.9% |         7.2% |      2.57× |
| Lingui (compiled catalogs)                | 15.2M | 65.8 ns | 67.6 ns | 1.8% |        11.7% |      4.46× |
| typesafe-i18n                             | 13.2M | 75.7 ns | 82.7 ns | 2.4% |         6.8% |      5.13× |
| rosetta (baseline)                        | 12.5M | 80.1 ns | 82.7 ns | 1.4% |         2.8% |      5.43× |
| i18next + i18next-icu                     |  906K | 1.10 µs | 1.13 µs | 4.5% |         8.5% |     74.74× |
| i18next                                   |  796K | 1.26 µs | 1.28 µs | 5.9% |        14.1% |     85.09× |
| @formatjs/intl (runtime parse)            |  161K | 6.20 µs | 6.22 µs | 0.2% |         4.1% |    420.12× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 66.2M | 15.1 ns | 15.2 ns | 0.7% |         7.5% |      1.00× |
| Paraglide JS (compiled functions)         | 53.0M | 18.9 ns | 19.3 ns | 1.3% |        11.9% |      1.25× |
| typedintl (namespace modules)             | 30.2M | 33.1 ns | 33.8 ns | 0.7% |        14.8% |      2.19× |
| typedintl (simple syntax)                 | 21.3M | 47.0 ns | 48.1 ns | 0.7% |         9.3% |      3.11× |
| typedintl (ICU, runtime parser)           | 20.6M | 48.6 ns | 49.6 ns | 0.9% |        10.1% |      3.22× |
| typedintl (ICU, precompiled)              | 20.2M | 49.6 ns | 50.7 ns | 1.1% |         7.5% |      3.29× |
| Lingui (compiled catalogs)                | 13.8M | 72.3 ns | 74.5 ns | 2.2% |         3.3% |      4.79× |
| rosetta (baseline)                        | 9.83M |  102 ns |  105 ns | 1.8% |         4.6% |      6.74× |
| use-intl (next-intl core)                 | 8.27M |  121 ns |  131 ns | 2.9% |         8.1% |      8.01× |
| typesafe-i18n                             | 1.11M |  905 ns |  921 ns | 3.9% |         2.2% |     59.94× |
| i18next + i18next-icu                     |  845K | 1.18 µs | 1.21 µs | 5.3% |        10.7% |     78.39× |
| i18next                                   |  752K | 1.33 µs | 1.38 µs | 5.6% |        10.9% |     88.10× |
| @formatjs/intl (runtime parse)            |  165K | 6.04 µs | 6.08 µs | 1.0% |         7.9% |    400.44× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 26.2M | 38.1 ns | 39.8 ns | 1.3% |         8.1% |      1.00× |
| typedintl (namespace modules)             | 7.56M |  132 ns |  141 ns | 3.1% |        16.4% |      3.47× |
| typedintl (ICU, runtime parser)           | 7.36M |  136 ns |  143 ns | 2.2% |         3.7% |      3.57× |
| typedintl (ICU, precompiled)              | 6.96M |  144 ns |  153 ns | 2.7% |         7.0% |      3.77× |
| typesafe-i18n                             | 5.83M |  171 ns |  181 ns | 2.9% |        11.7% |      4.50× |
| Lingui (compiled catalogs)                | 5.32M |  188 ns |  191 ns | 3.3% |         7.4% |      4.93× |
| typedintl (simple syntax)                 | 5.29M |  189 ns |  196 ns | 2.2% |         6.9% |      4.96× |
| use-intl (next-intl core)                 | 1.59M |  631 ns |  650 ns | 3.9% |         7.3% |     16.56× |
| rosetta (baseline)                        | 1.49M |  673 ns |  684 ns | 3.2% |         8.2% |     17.66× |
| i18next + i18next-icu                     |  685K | 1.46 µs | 1.48 µs | 5.6% |        10.5% |     38.31× |
| i18next                                   |  432K | 2.31 µs | 2.40 µs | 6.9% |         8.7% |     60.72× |
| @formatjs/intl (runtime parse)            |  152K | 6.59 µs | 6.67 µs | 0.6% |         5.9% |    172.99× |
| @formatjs/intl (`formatjs compile --ast`) |  143K | 6.98 µs | 6.99 µs | 0.3% |         6.4% |    183.16× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 6.76M |  148 ns |  150 ns | 1.7% |         8.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 6.61M |  151 ns |  158 ns | 2.1% |        17.0% |      1.02× |
| typedintl (namespace modules)             | 6.57M |  152 ns |  163 ns | 3.7% |        13.8% |      1.03× |
| typedintl (ICU, precompiled)              | 6.25M |  160 ns |  169 ns | 4.1% |         7.2% |      1.08× |
| rosetta (baseline)                        | 4.12M |  243 ns |  248 ns | 2.7% |         7.9% |      1.64× |
| typesafe-i18n                             | 1.82M |  550 ns |  563 ns | 3.4% |        12.9% |      3.72× |
| Paraglide JS (compiled functions)         | 1.06M |  943 ns |  955 ns | 4.3% |        11.7% |      6.37× |
| use-intl (next-intl core)                 |  544K | 1.84 µs | 1.88 µs | 3.2% |         9.5% |     12.41× |
| Lingui (compiled catalogs)                |  325K | 3.07 µs | 3.20 µs | 2.5% |         7.2% |     20.77× |
| i18next                                   |  294K | 3.40 µs | 3.45 µs | 6.5% |         6.8% |     22.99× |
| i18next + i18next-icu                     |  232K | 4.31 µs | 4.36 µs | 2.7% |         5.7% |     29.15× |
| @formatjs/intl (runtime parse)            |  114K | 8.74 µs | 8.82 µs | 0.7% |         6.2% |     59.07× |
| @formatjs/intl (`formatjs compile --ast`) |  105K | 9.53 µs | 9.57 µs | 0.9% |         4.7% |     64.39× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 49.6M | 20.2 ns | 20.5 ns | 1.2% |        12.6% |      1.00× |
| rosetta (baseline)                        | 34.9M | 28.6 ns | 29.6 ns | 0.8% |        12.9% |      1.42× |
| typedintl (simple syntax)                 | 15.6M | 64.2 ns | 66.1 ns | 1.3% |         8.1% |      3.18× |
| typedintl (namespace modules)             | 10.2M | 97.9 ns |  102 ns | 2.1% |         6.4% |      4.85× |
| typedintl (ICU, runtime parser)           | 9.77M |  102 ns |  109 ns | 2.2% |         8.8% |      5.07× |
| typedintl (ICU, precompiled)              | 8.81M |  113 ns |  120 ns | 2.4% |         3.3% |      5.62× |
| Lingui (compiled catalogs)                | 2.74M |  366 ns |  373 ns | 4.4% |         6.2% |     18.12× |
| use-intl (next-intl core)                 | 2.14M |  467 ns |  490 ns | 4.1% |         5.5% |     23.15× |
| typesafe-i18n                             |  764K | 1.31 µs | 1.42 µs | 5.0% |         5.3% |     64.91× |
| i18next + i18next-icu                     |  761K | 1.31 µs | 1.32 µs | 6.6% |         4.2% |     65.17× |
| i18next                                   |  643K | 1.56 µs | 1.58 µs | 4.6% |         1.3% |     77.14× |
| @formatjs/intl (runtime parse)            |  149K | 6.71 µs | 6.79 µs | 1.1% |         3.0% |    332.53× |
| @formatjs/intl (`formatjs compile --ast`) |  139K | 7.20 µs | 7.23 µs | 0.4% |         3.8% |    356.74× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        |  752K |  1.33 µs |  1.38 µs | 3.3% |         9.3% |      1.00× |
| typedintl (ICU, runtime parser)           |  734K |  1.36 µs |  1.38 µs | 4.9% |        13.0% |      1.02× |
| typedintl (namespace modules)             |  719K |  1.39 µs |  1.42 µs | 5.3% |         7.7% |      1.05× |
| typedintl (ICU, precompiled)              |  718K |  1.39 µs |  1.44 µs | 3.6% |        10.5% |      1.05× |
| typesafe-i18n                             |  594K |  1.68 µs |  1.73 µs | 6.3% |         8.4% |      1.27× |
| typedintl (simple syntax)                 |  412K |  2.42 µs |  2.62 µs | 3.4% |        11.1% |      1.82× |
| Lingui (compiled catalogs)                |  380K |  2.63 µs |  2.68 µs | 7.9% |        13.2% |      1.98× |
| use-intl (next-intl core)                 |  337K |  2.97 µs |  2.99 µs | 3.2% |         6.3% |      2.23× |
| i18next + i18next-icu                     |  226K |  4.42 µs |  4.45 µs | 3.6% |         8.3% |      3.32× |
| i18next                                   |  112K |  8.91 µs |  9.00 µs | 1.3% |         9.6% |      6.70× |
| @formatjs/intl (runtime parse)            |  104K |  9.59 µs |  9.64 µs | 1.4% |         7.7% |      7.21× |
| @formatjs/intl (`formatjs compile --ast`) | 98.2K | 10.18 µs | 10.29 µs | 1.6% |         9.0% |      7.65× |
| Paraglide JS (compiled functions)         | 27.6K | 36.24 µs | 36.58 µs | 0.6% |         7.4% |     27.25× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 16.5M | 60.7 ns | 65.2 ns | 2.4% |         6.3% |      1.00× |
| typedintl (namespace modules)             | 9.38M |  107 ns |  116 ns | 3.1% |        14.9% |      1.76× |
| typedintl (ICU, runtime parser)           | 8.79M |  114 ns |  122 ns | 2.3% |         8.1% |      1.87× |
| typedintl (ICU, precompiled)              | 7.98M |  125 ns |  134 ns | 3.3% |        17.4% |      2.06× |
| typedintl (simple syntax)                 | 2.55M |  392 ns |  403 ns | 3.0% |        22.3% |      6.46× |
| use-intl (next-intl core)                 | 1.54M |  650 ns |  661 ns | 3.3% |         9.8% |     10.71× |
| @formatjs/intl (runtime parse)            |  151K | 6.62 µs | 6.74 µs | 1.2% |         5.2% |    109.06× |
| @formatjs/intl (`formatjs compile --ast`) |  144K | 6.96 µs | 7.03 µs | 1.1% |         5.6% |    114.59× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 995.1M |   1.0 ns |   1.0 ns | 0.5% |         8.5% |      1.00× |
| use-intl (next-intl core)                 |  44.7M |  22.4 ns |  23.8 ns | 1.2% |         8.0% |     22.26× |
| typedintl (namespace modules)             |  20.2M |  49.5 ns |  50.8 ns | 1.3% |         6.4% |     49.29× |
| typedintl (simple syntax)                 |  18.2M |  55.0 ns |  56.0 ns | 0.9% |        11.2% |     54.70× |
| typedintl (ICU, runtime parser)           |  16.3M |  61.3 ns |  62.7 ns | 1.1% |         9.6% |     60.96× |
| typedintl (ICU, precompiled)              |  15.6M |  64.3 ns |  65.8 ns | 1.3% |         2.6% |     63.99× |
| typesafe-i18n                             |  13.5M |  74.2 ns |  79.7 ns | 1.8% |        28.3% |     73.87× |
| Lingui (compiled catalogs)                |  13.4M |  74.5 ns |  77.5 ns | 2.8% |         7.5% |     74.17× |
| i18next + i18next-icu                     |   782K |  1.28 µs |  1.31 µs | 4.7% |         9.8% |   1272.21× |
| i18next                                   |   654K |  1.53 µs |  1.56 µs | 6.9% |         4.9% |   1521.95× |
| @formatjs/intl (runtime parse)            |   101K |  9.88 µs |  9.96 µs | 0.6% |         8.7% |   9829.43× |
| @formatjs/intl (`formatjs compile --ast`) |  99.9K | 10.01 µs | 10.19 µs | 0.6% |         9.6% |   9959.65× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 8.85M |   113 ns |   117 ns |  2.0% |        12.8% |      1.00× |
| typedintl (ICU, runtime parser)           | 8.25M |   121 ns |   124 ns |  2.4% |        14.1% |      1.07× |
| typedintl (ICU, precompiled)              | 7.78M |   128 ns |   133 ns |  2.8% |         6.8% |      1.14× |
| Paraglide JS (compiled functions)         | 7.59M |   132 ns |   137 ns |  3.0% |         9.9% |      1.17× |
| typedintl (namespace modules)             | 7.04M |   142 ns |   144 ns |  2.9% |        16.4% |      1.26× |
| rosetta (baseline)                        | 5.43M |   184 ns |   192 ns |  2.3% |        20.0% |      1.63× |
| Lingui (compiled catalogs)                | 1.91M |   523 ns |   531 ns |  3.5% |         9.8% |      4.63× |
| use-intl (next-intl core)                 |  273K |  3.66 µs |  5.08 µs | 21.1% |        23.7% |     32.37× |
| @formatjs/intl (`formatjs compile --ast`) |  236K |  4.24 µs |  4.26 µs |  1.6% |         8.3% |     37.47× |
| i18next + i18next-icu                     |  233K |  4.29 µs |  4.33 µs |  3.8% |         8.1% |     37.96× |
| i18next                                   |  216K |  4.64 µs |  4.66 µs |  3.1% |        10.4% |     41.04× |
| typesafe-i18n                             |  110K |  9.10 µs |  9.54 µs |  1.9% |        15.3% |     80.46× |
| @formatjs/intl (runtime parse)            | 57.6K | 17.35 µs | 17.50 µs |  0.8% |         8.5% |    153.48× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 12.5M |  79.7 ns |  86.9 ns |  2.2% |         4.8% |      1.00× |
| rosetta (baseline)                        | 1.38M |   723 ns |   780 ns |  5.5% |         8.3% |      9.07× |
| Lingui (compiled catalogs)                |  973K |  1.03 µs |  1.06 µs |  3.3% |         6.1% |     12.89× |
| typedintl (simple syntax)                 |  569K |  1.76 µs |  1.78 µs |  6.1% |         9.9% |     22.05× |
| typedintl (ICU, precompiled)              |  402K |  2.49 µs |  2.52 µs |  5.4% |         8.8% |     31.22× |
| typedintl (ICU, runtime parser)           |  300K |  3.33 µs |  3.36 µs |  1.9% |         9.3% |     41.80× |
| use-intl (next-intl core)                 | 76.2K | 13.12 µs | 15.84 µs |  6.1% |         9.0% |    164.56× |
| @formatjs/intl (`formatjs compile --ast`) | 65.3K | 15.32 µs | 15.40 µs |  2.6% |        30.7% |    192.15× |
| @formatjs/intl (runtime parse)            | 58.1K | 17.21 µs | 17.33 µs |  0.9% |        30.6% |    215.76× |
| i18next                                   | 56.4K | 17.72 µs | 27.99 µs | 12.7% |        76.5% |    222.26× |
| i18next + i18next-icu                     | 41.1K | 24.32 µs | 39.44 µs | 12.1% |        66.0% |    304.94× |
| typesafe-i18n                             | 19.0K | 52.76 µs | 54.11 µs |  1.0% |         1.6% |    661.62× |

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
| typedintl (namespace modules)             |     63.0 kB |    21.6 kB | 19.4 kB |    93.4 kB |    26.0 kB | 21.1 kB |         4.4 kB |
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
| typedintl (namespace modules)             |    3.2 MiB |              6.6 MiB |
| typedintl (simple syntax)                 |    2.3 MiB |              2.6 MiB |
| typedintl (ICU, runtime parser)           |    2.1 MiB |              4.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              5.1 MiB |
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
| typedintl (namespace modules)           |  116 ms |     536 ms |  421 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |  114 ms |     363 ms |  249 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  114 ms |     387 ms |  273 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  117 ms |     549 ms |  432 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  121 ms |    1391 ms | 1270 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  118 ms |    1019 ms |  901 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  109 ms |     539 ms |  429 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |  105 ms |     259 ms |  154 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |  107 ms |     382 ms |  274 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |   check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | ------: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          |  3.40 s |  4.26 s | 1650 MiB |      4,122,440 |             +25% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          |  2.72 s |  3.65 s | 1637 MiB |      4,450,488 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 10.00 s | 13.06 s | 2003 MiB |      3,008,981 |              +8% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        |  9.26 s | 12.14 s | 1985 MiB |      3,197,166 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         29,180 B |          11,122 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.7× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 11.7 ms | 12.7 ms |       11.7 µs |
|      4,000 | 43.2 ms | 45.2 ms |       10.8 µs |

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
