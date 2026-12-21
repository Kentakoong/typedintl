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

Last run: 2026-12-21 · typedintl `e240ce7` · 5 rounds. The stages ran on 3 machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.

- runtime: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.75,0.55,0.2] → [1.51,1.18,0.64] · 459 s
- size: Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.44,0.45,0.16] → [1.4,0.46,0.16] · 3 s
- memory: Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.4,0.46,0.16] → [1.61,0.55,0.2] · 14 s
- typecheck: Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.61,0.55,0.2] → [1.4,0.59,0.22] · 26 s
- typecost: AMD EPYC 7763 64-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.86,0.56,0.19] → [2.57,1.34,0.54] · 141 s
- firstload: AMD EPYC 7763 64-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.57,1.34,0.54] → [2.57,1.34,0.54] · 1 s
- hydration: AMD EPYC 7763 64-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.57,1.34,0.54] → [2.44,1.34,0.55] · 1 s

Versions: `@typedintl/core@0.10.0`, `@typedintl/cli@0.10.0`, `i18next@27.2.12`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.4`, `use-intl@4.16.2`, `@lingui/core@6.13.0`, `@lingui/cli@6.13.0`, `@inlang/paraglide-js@3.5.1`, `@inlang/plugin-message-format@4.6.4`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.3`.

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

| Library                                   |     simple |     nested |   interp. |    plural |    select |  num+date |      rich |   fallback |    switch | cold start |
| ----------------------------------------- | ---------: | ---------: | --------: | --------: | --------: | --------: | --------: | ---------: | --------: | ---------: |
| typedintl (namespace modules)             | **127.8M** | **127.6M** |     13.2M |     11.2M |     21.9M |     1.00M | **17.3M** |     124.7M | **14.0M** |        n/a |
| typedintl (simple syntax)                 |     121.8M |     121.7M |     12.3M | **15.8M** | **68.7M** |      527K |     2.64M |     118.9M |     13.8M |       576K |
| typedintl (ICU, runtime parser)           |     121.8M |     121.8M |     13.2M |     11.4M |     21.8M | **1.01M** |     17.1M |     118.8M |     13.8M |       282K |
| typedintl (ICU, precompiled)              |     121.8M |     121.6M |     12.3M |     10.4M |     19.7M |      998K |     15.6M |     118.1M |     13.5M |       371K |
| i18next                                   |       977K |       896K |      572K |      366K |      856K |      116K |       n/a |       775K |      245K |      39.3K |
| i18next + i18next-icu                     |      1.22M |      1.10M |      890K |      264K |     1.06M |      239K |       n/a |       957K |      276K |      40.8K |
| @formatjs/intl (runtime parse)            |       160K |       160K |      151K |      116K |      153K |      103K |      149K |      98.0K |     58.6K |      60.6K |
| @formatjs/intl (`formatjs compile --ast`) |      70.4M |      66.9M |      141K |      106K |      139K |     95.8K |      141K |      95.8K |      285K |      67.9K |
| use-intl (next-intl core)                 |      43.7M |      7.86M |     1.79M |      673K |     2.09M |      400K |     1.84M |      44.4M |      981K |      86.9K |
| Lingui (compiled catalogs)                |      12.2M |      11.9M |     4.93M |      365K |     2.33M |      471K |       n/a |      11.5M |     1.73M |      1.17M |
| Paraglide JS (compiled functions)         |      50.6M |      50.8M | **25.4M** |     1.40M |     47.2M |     29.7K |     15.8M | **997.1M** |     7.00M |  **11.5M** |
| typesafe-i18n                             |      12.0M |      1.45M |     5.43M |     2.58M |      911K |      762K |       n/a |      11.9M |      122K |      21.7K |
| rosetta (baseline)                        |      12.1M |      9.18M |     1.64M |     4.70M |     35.3M |      975K |       n/a |        n/a |     4.98M |      1.61M |

<details><summary>Simple key</summary>

| Library                                   |  ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 127.8M |  7.8 ns |  8.0 ns | 0.3% |         1.0% |      1.00× |
| typedintl (ICU, runtime parser)           | 121.8M |  8.2 ns |  8.4 ns | 0.5% |         0.8% |      1.05× |
| typedintl (simple syntax)                 | 121.8M |  8.2 ns |  8.4 ns | 0.4% |         1.9% |      1.05× |
| typedintl (ICU, precompiled)              | 121.8M |  8.2 ns |  8.4 ns | 0.4% |         0.9% |      1.05× |
| @formatjs/intl (`formatjs compile --ast`) |  70.4M | 14.2 ns | 14.5 ns | 0.4% |         1.1% |      1.82× |
| Paraglide JS (compiled functions)         |  50.6M | 19.7 ns | 21.5 ns | 1.3% |         9.5% |      2.52× |
| use-intl (next-intl core)                 |  43.7M | 22.9 ns | 24.4 ns | 0.9% |         7.0% |      2.93× |
| Lingui (compiled catalogs)                |  12.2M | 82.2 ns | 87.0 ns | 2.1% |         2.8% |     10.50× |
| rosetta (baseline)                        |  12.1M | 82.5 ns | 84.6 ns | 1.3% |         2.8% |     10.54× |
| typesafe-i18n                             |  12.0M | 83.1 ns | 94.4 ns | 1.7% |         4.2% |     10.62× |
| i18next + i18next-icu                     |  1.22M |  821 ns |  842 ns | 3.9% |         5.8% |    104.91× |
| i18next                                   |   977K | 1.02 µs | 1.04 µs | 4.4% |         2.1% |    130.78× |
| @formatjs/intl (runtime parse)            |   160K | 6.24 µs | 6.26 µs | 1.1% |         2.6% |    796.77× |

</details>

<details><summary>Nested key</summary>

| Library                                   |  ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 127.6M |  7.8 ns |  8.0 ns | 0.3% |         7.4% |      1.00× |
| typedintl (ICU, runtime parser)           | 121.8M |  8.2 ns |  8.4 ns | 0.6% |         1.0% |      1.05× |
| typedintl (simple syntax)                 | 121.7M |  8.2 ns |  8.4 ns | 0.3% |         1.4% |      1.05× |
| typedintl (ICU, precompiled)              | 121.6M |  8.2 ns |  8.4 ns | 0.4% |         5.7% |      1.05× |
| @formatjs/intl (`formatjs compile --ast`) |  66.9M | 14.9 ns | 15.3 ns | 0.3% |         1.3% |      1.91× |
| Paraglide JS (compiled functions)         |  50.8M | 19.7 ns | 20.6 ns | 1.0% |        12.6% |      2.51× |
| Lingui (compiled catalogs)                |  11.9M | 84.1 ns | 88.6 ns | 1.6% |         2.2% |     10.73× |
| rosetta (baseline)                        |  9.18M |  109 ns |  111 ns | 1.3% |         2.5% |     13.90× |
| use-intl (next-intl core)                 |  7.86M |  127 ns |  130 ns | 1.1% |         2.2% |     16.25× |
| typesafe-i18n                             |  1.45M |  692 ns |  698 ns | 2.0% |         3.9% |     88.30× |
| i18next + i18next-icu                     |  1.10M |  906 ns |  930 ns | 4.8% |         8.9% |    115.62× |
| i18next                                   |   896K | 1.12 µs | 1.13 µs | 4.0% |         7.7% |    142.38× |
| @formatjs/intl (runtime parse)            |   160K | 6.24 µs | 6.28 µs | 0.7% |         3.1% |    796.27× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 25.4M | 39.3 ns | 42.7 ns | 1.2% |         8.2% |      1.00× |
| typedintl (namespace modules)             | 13.2M | 75.5 ns | 78.5 ns | 1.5% |         7.7% |      1.92× |
| typedintl (ICU, runtime parser)           | 13.2M | 75.6 ns | 78.2 ns | 1.2% |         7.9% |      1.92× |
| typedintl (simple syntax)                 | 12.3M | 81.2 ns | 84.1 ns | 1.3% |         8.0% |      2.06× |
| typedintl (ICU, precompiled)              | 12.3M | 81.5 ns | 84.2 ns | 1.8% |         4.5% |      2.07× |
| typesafe-i18n                             | 5.43M |  184 ns |  198 ns | 1.8% |         1.5% |      4.68× |
| Lingui (compiled catalogs)                | 4.93M |  203 ns |  216 ns | 1.8% |         3.5% |      5.15× |
| use-intl (next-intl core)                 | 1.79M |  558 ns |  566 ns | 2.6% |         1.2% |     14.19× |
| rosetta (baseline)                        | 1.64M |  611 ns |  617 ns | 2.5% |         0.4% |     15.53× |
| i18next + i18next-icu                     |  890K | 1.12 µs | 1.15 µs | 4.6% |         4.4% |     28.56× |
| i18next                                   |  572K | 1.75 µs | 1.78 µs | 4.0% |        14.4% |     44.47× |
| @formatjs/intl (runtime parse)            |  151K | 6.60 µs | 6.63 µs | 0.4% |         3.2% |    167.85× |
| @formatjs/intl (`formatjs compile --ast`) |  141K | 7.07 µs | 7.11 µs | 0.4% |         3.2% |    179.67× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 15.8M | 63.4 ns | 65.1 ns | 1.5% |         8.4% |      1.00× |
| typedintl (ICU, runtime parser)           | 11.4M | 87.5 ns | 89.6 ns | 1.2% |         5.5% |      1.38× |
| typedintl (namespace modules)             | 11.2M | 89.3 ns | 93.3 ns | 1.6% |         3.4% |      1.41× |
| typedintl (ICU, precompiled)              | 10.4M | 95.7 ns | 99.4 ns | 1.3% |         1.5% |      1.51× |
| rosetta (baseline)                        | 4.70M |  213 ns |  216 ns | 1.9% |         2.7% |      3.35× |
| typesafe-i18n                             | 2.58M |  387 ns |  404 ns | 2.4% |         2.4% |      6.11× |
| Paraglide JS (compiled functions)         | 1.40M |  712 ns |  720 ns | 2.8% |         4.8% |     11.24× |
| use-intl (next-intl core)                 |  673K | 1.49 µs | 1.51 µs | 3.1% |         3.0% |     23.44× |
| i18next                                   |  366K | 2.73 µs | 2.83 µs | 6.2% |         1.6% |     43.07× |
| Lingui (compiled catalogs)                |  365K | 2.74 µs | 2.78 µs | 3.1% |         2.2% |     43.21× |
| i18next + i18next-icu                     |  264K | 3.79 µs | 3.81 µs | 2.3% |         1.0% |     59.86× |
| @formatjs/intl (runtime parse)            |  116K | 8.64 µs | 8.66 µs | 0.7% |         0.6% |    136.36× |
| @formatjs/intl (`formatjs compile --ast`) |  106K | 9.46 µs | 9.48 µs | 0.2% |         1.0% |    149.25× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 68.7M | 14.5 ns | 15.1 ns | 0.6% |         4.8% |      1.00× |
| Paraglide JS (compiled functions)         | 47.2M | 21.2 ns | 21.9 ns | 0.9% |        10.4% |      1.46× |
| rosetta (baseline)                        | 35.3M | 28.4 ns | 30.4 ns | 1.2% |         3.8% |      1.95× |
| typedintl (namespace modules)             | 21.9M | 45.6 ns | 49.0 ns | 1.8% |         5.4% |      3.14× |
| typedintl (ICU, runtime parser)           | 21.8M | 45.9 ns | 49.1 ns | 1.3% |         1.8% |      3.15× |
| typedintl (ICU, precompiled)              | 19.7M | 50.6 ns | 53.6 ns | 1.3% |         6.8% |      3.48× |
| Lingui (compiled catalogs)                | 2.33M |  430 ns |  438 ns | 4.0% |         2.0% |     29.53× |
| use-intl (next-intl core)                 | 2.09M |  479 ns |  489 ns | 1.7% |         2.3% |     32.89× |
| i18next + i18next-icu                     | 1.06M |  945 ns |  958 ns | 3.9% |         5.4% |     64.94× |
| typesafe-i18n                             |  911K | 1.10 µs | 1.12 µs | 3.5% |         2.4% |     75.47× |
| i18next                                   |  856K | 1.17 µs | 1.18 µs | 3.1% |         1.0% |     80.32× |
| @formatjs/intl (runtime parse)            |  153K | 6.55 µs | 6.57 µs | 0.4% |         4.2% |    449.85× |
| @formatjs/intl (`formatjs compile --ast`) |  139K | 7.19 µs | 7.20 µs | 0.9% |         4.0% |    493.89× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           | 1.01M |   993 ns |  1.02 µs | 3.4% |         2.3% |      1.00× |
| typedintl (namespace modules)             | 1.00M |   998 ns |  1.02 µs | 2.3% |         1.7% |      1.00× |
| typedintl (ICU, precompiled)              |  998K |  1.00 µs |  1.03 µs | 3.9% |         2.9% |      1.01× |
| rosetta (baseline)                        |  975K |  1.03 µs |  1.04 µs | 1.4% |         0.8% |      1.03× |
| typesafe-i18n                             |  762K |  1.31 µs |  1.33 µs | 3.5% |         3.9% |      1.32× |
| typedintl (simple syntax)                 |  527K |  1.90 µs |  1.98 µs | 3.6% |         3.7% |      1.91× |
| Lingui (compiled catalogs)                |  471K |  2.12 µs |  2.15 µs | 4.3% |         2.9% |      2.14× |
| use-intl (next-intl core)                 |  400K |  2.50 µs |  2.56 µs | 2.2% |         5.0% |      2.52× |
| i18next + i18next-icu                     |  239K |  4.19 µs |  4.21 µs | 3.6% |         1.7% |      4.22× |
| i18next                                   |  116K |  8.65 µs |  8.72 µs | 1.0% |         3.7% |      8.71× |
| @formatjs/intl (runtime parse)            |  103K |  9.67 µs |  9.70 µs | 0.2% |         1.5% |      9.74× |
| @formatjs/intl (`formatjs compile --ast`) | 95.8K | 10.44 µs | 10.46 µs | 0.5% |         5.2% |     10.52× |
| Paraglide JS (compiled functions)         | 29.7K | 33.72 µs | 34.11 µs | 0.5% |         1.8% |     33.96× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 17.3M | 57.8 ns | 60.9 ns | 1.1% |         3.8% |      1.00× |
| typedintl (ICU, runtime parser)           | 17.1M | 58.4 ns | 61.8 ns | 1.2% |         2.5% |      1.01× |
| Paraglide JS (compiled functions)         | 15.8M | 63.3 ns | 75.2 ns | 1.8% |         4.4% |      1.10× |
| typedintl (ICU, precompiled)              | 15.6M | 64.0 ns | 67.7 ns | 1.5% |         5.4% |      1.11× |
| typedintl (simple syntax)                 | 2.64M |  379 ns |  385 ns | 1.7% |         0.9% |      6.57× |
| use-intl (next-intl core)                 | 1.84M |  544 ns |  552 ns | 2.1% |        10.4% |      9.42× |
| @formatjs/intl (runtime parse)            |  149K | 6.73 µs | 6.75 µs | 1.1% |         1.6% |    116.49× |
| @formatjs/intl (`formatjs compile --ast`) |  141K | 7.08 µs | 7.09 µs | 0.2% |         1.1% |    122.57× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 997.1M |   1.0 ns |   1.0 ns | 0.5% |         0.0% |      1.00× |
| typedintl (namespace modules)             | 124.7M |   8.0 ns |   8.2 ns | 0.6% |         4.4% |      7.99× |
| typedintl (simple syntax)                 | 118.9M |   8.4 ns |   8.7 ns | 0.6% |         1.4% |      8.39× |
| typedintl (ICU, runtime parser)           | 118.8M |   8.4 ns |   8.7 ns | 0.3% |         1.4% |      8.39× |
| typedintl (ICU, precompiled)              | 118.1M |   8.5 ns |   8.7 ns | 0.3% |         0.1% |      8.44× |
| use-intl (next-intl core)                 |  44.4M |  22.5 ns |  24.3 ns | 1.1% |        10.5% |     22.47× |
| typesafe-i18n                             |  11.9M |  83.8 ns |  88.2 ns | 1.5% |         4.4% |     83.55× |
| Lingui (compiled catalogs)                |  11.5M |  87.0 ns |  91.1 ns | 1.7% |         4.5% |     86.72× |
| i18next + i18next-icu                     |   957K |  1.04 µs |  1.06 µs | 4.2% |         6.3% |   1041.67× |
| i18next                                   |   775K |  1.29 µs |  1.32 µs | 5.2% |         0.9% |   1286.75× |
| @formatjs/intl (runtime parse)            |  98.0K | 10.20 µs | 10.23 µs | 0.6% |         0.7% |  10174.80× |
| @formatjs/intl (`formatjs compile --ast`) |  95.8K | 10.44 µs | 10.46 µs | 0.6% |         1.1% |  10412.28× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 14.0M |  71.6 ns |  76.5 ns | 1.3% |        12.1% |      1.00× |
| typedintl (simple syntax)                 | 13.8M |  72.2 ns |  75.5 ns | 1.4% |         6.1% |      1.01× |
| typedintl (ICU, runtime parser)           | 13.8M |  72.6 ns |  75.4 ns | 1.6% |         6.2% |      1.01× |
| typedintl (ICU, precompiled)              | 13.5M |  74.1 ns |  77.5 ns | 1.7% |         5.2% |      1.03× |
| Paraglide JS (compiled functions)         | 7.00M |   143 ns |   157 ns | 2.5% |         5.7% |      1.99× |
| rosetta (baseline)                        | 4.98M |   201 ns |   214 ns | 1.6% |         3.3% |      2.80× |
| Lingui (compiled catalogs)                | 1.73M |   577 ns |   586 ns | 2.0% |         2.0% |      8.05× |
| use-intl (next-intl core)                 |  981K |  1.02 µs |  1.08 µs | 2.7% |        17.3% |     14.24× |
| @formatjs/intl (`formatjs compile --ast`) |  285K |  3.51 µs |  3.54 µs | 3.5% |         1.0% |     48.98× |
| i18next + i18next-icu                     |  276K |  3.63 µs |  3.67 µs | 1.7% |         2.9% |     50.66× |
| i18next                                   |  245K |  4.08 µs |  4.13 µs | 2.9% |         2.5% |     56.92× |
| typesafe-i18n                             |  122K |  8.22 µs |  8.37 µs | 1.2% |         4.2% |    114.82× |
| @formatjs/intl (runtime parse)            | 58.6K | 17.07 µs | 17.12 µs | 0.2% |         1.4% |    238.41× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 11.5M |  87.3 ns |  98.8 ns | 1.6% |         6.3% |      1.00× |
| rosetta (baseline)                        | 1.61M |   621 ns |   629 ns | 3.0% |         3.0% |      7.11× |
| Lingui (compiled catalogs)                | 1.17M |   854 ns |   862 ns | 2.8% |         2.8% |      9.79× |
| typedintl (simple syntax)                 |  576K |  1.74 µs |  1.75 µs | 3.2% |         4.8% |     19.89× |
| typedintl (ICU, precompiled)              |  371K |  2.70 µs |  2.72 µs | 3.9% |         9.2% |     30.90× |
| typedintl (ICU, runtime parser)           |  282K |  3.55 µs |  3.56 µs | 2.7% |         2.3% |     40.70× |
| use-intl (next-intl core)                 | 86.9K | 11.50 µs | 12.58 µs | 6.2% |         5.9% |    131.86× |
| @formatjs/intl (`formatjs compile --ast`) | 67.9K | 14.72 µs | 14.76 µs | 1.8% |        20.9% |    168.71× |
| @formatjs/intl (runtime parse)            | 60.6K | 16.51 µs | 16.61 µs | 0.6% |        23.5% |    189.24× |
| i18next + i18next-icu                     | 40.8K | 24.53 µs | 34.71 µs | 8.7% |        44.4% |    281.17× |
| i18next                                   | 39.3K | 25.42 µs | 26.19 µs | 7.3% |         2.5% |    291.32× |
| typesafe-i18n                             | 21.7K | 46.05 µs | 46.43 µs | 1.0% |         4.2% |    527.79× |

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
| typedintl (namespace modules)           |  119 ms |     637 ms |  518 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |  107 ms |     418 ms |  311 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  113 ms |     471 ms |  358 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  111 ms |     647 ms |  536 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  121 ms |    1654 ms | 1534 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  115 ms |    1165 ms | 1050 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  105 ms |     595 ms |  490 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |  100 ms |     277 ms |  177 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |  103 ms |     411 ms |  308 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |   check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | ------: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          |  3.95 s |  5.13 s | 1656 MiB |      4,161,536 |             +16% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          |  3.40 s |  4.65 s | 1643 MiB |      4,489,596 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 12.10 s | 16.02 s | 2008 MiB |      3,038,207 |             +10% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 11.04 s | 14.95 s | 1988 MiB |      3,226,395 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         32,883 B |          12,518 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.4× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 16.4 ms | 17.0 ms |       16.4 µs |
|      4,000 | 55.3 ms | 58.6 ms |       13.8 µs |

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
