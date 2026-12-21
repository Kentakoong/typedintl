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

Last run: 2026-12-21 · typedintl `d14e335` · 5 rounds. The stages ran on 3 machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.

- runtime: Intel(R) Xeon(R) 6973P-C (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.72,0.47,0.16] → [1.33,1.22,0.68] · 464 s
- size: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.51,0.5,0.18] → [1.51,0.5,0.18] · 3 s
- memory: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.51,0.5,0.18] → [1.62,0.57,0.21] · 12 s
- typecheck: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.62,0.57,0.21] → [1.63,0.65,0.24] · 24 s
- typecost: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [1.43,0.48,0.19] → [2.89,1.34,0.54] · 110 s
- firstload: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.89,1.34,0.54] → [2.89,1.34,0.54] · 1 s
- hydration: AMD EPYC 9V74 80-Core Processor (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.89,1.34,0.54] → [2.73,1.33,0.54] · 1 s

Versions: `@typedintl/core@0.7.0`, `@typedintl/cli@0.7.0`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.1`.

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

| Library                                   |     simple |     nested |   interp. |    plural |    select |  num+date |      rich |    fallback |    switch | cold start |
| ----------------------------------------- | ---------: | ---------: | --------: | --------: | --------: | --------: | --------: | ----------: | --------: | ---------: |
| typedintl (namespace modules)             | **136.4M** | **136.8M** |     14.2M |     11.7M |     23.7M |     1.05M | **18.4M** |      133.4M |     14.6M |        n/a |
| typedintl (simple syntax)                 |     130.3M |     126.7M |     13.3M | **16.8M** | **71.2M** |      542K |     2.81M |      126.9M |     13.9M |       614K |
| typedintl (ICU, runtime parser)           |     130.9M |     130.8M |     14.2M |     11.9M |     23.2M |     1.04M |     18.1M |      127.9M |     14.7M |       298K |
| typedintl (ICU, precompiled)              |     130.7M |     130.7M |     13.2M |     11.6M |     21.0M | **1.05M** |     16.6M |      127.8M | **14.9M** |       377K |
| i18next                                   |      1.05M |       974K |      614K |      389K |      901K |      120K |       n/a |        835K |      265K |      55.1K |
| i18next + i18next-icu                     |      1.30M |      1.18M |      954K |      273K |     1.11M |      253K |       n/a |       1.03M |      305K |      40.6K |
| @formatjs/intl (runtime parse)            |       171K |       171K |      156K |      121K |      155K |      110K |      158K |        104K |     62.4K |      61.8K |
| @formatjs/intl (`formatjs compile --ast`) |      75.2M |      71.6M |      148K |      110K |      144K |      102K |      149K |        102K |      305K |      69.3K |
| use-intl (next-intl core)                 |      44.0M |      8.01M |     1.92M |      685K |     2.21M |      394K |     1.92M |       43.8M |      511K |      84.7K |
| Lingui (compiled catalogs)                |      12.9M |      12.5M |     4.75M |      387K |     2.65M |      490K |       n/a |       12.2M |     1.86M |      1.21M |
| Paraglide JS (compiled functions)         |      54.6M |      52.8M | **25.5M** |     1.44M |     52.9M |     30.0K |     15.3M | **1072.0M** |     7.34M |  **12.1M** |
| typesafe-i18n                             |      13.2M |      1.55M |     5.78M |     2.65M |      958K |      809K |       n/a |       12.9M |      126K |      20.6K |
| rosetta (baseline)                        |      13.0M |      9.69M |     1.72M |     4.92M |     37.1M |     1.04M |       n/a |         n/a |     5.18M |      1.73M |

<details><summary>Simple key</summary>

| Library                                   |  ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 136.4M |  7.3 ns |  7.4 ns | 0.4% |         2.6% |      1.00× |
| typedintl (ICU, runtime parser)           | 130.9M |  7.6 ns |  7.8 ns | 0.5% |        16.9% |      1.04× |
| typedintl (ICU, precompiled)              | 130.7M |  7.7 ns |  7.9 ns | 0.5% |        16.5% |      1.04× |
| typedintl (simple syntax)                 | 130.3M |  7.7 ns |  7.9 ns | 0.3% |        14.4% |      1.05× |
| @formatjs/intl (`formatjs compile --ast`) |  75.2M | 13.3 ns | 14.7 ns | 0.7% |         3.0% |      1.81× |
| Paraglide JS (compiled functions)         |  54.6M | 18.3 ns | 19.0 ns | 1.0% |        26.0% |      2.50× |
| use-intl (next-intl core)                 |  44.0M | 22.7 ns | 25.9 ns | 1.4% |        16.9% |      3.10× |
| typesafe-i18n                             |  13.2M | 76.0 ns | 84.4 ns | 1.9% |        21.3% |     10.36× |
| rosetta (baseline)                        |  13.0M | 76.9 ns | 80.3 ns | 1.3% |        16.9% |     10.48× |
| Lingui (compiled catalogs)                |  12.9M | 77.8 ns | 81.3 ns | 1.9% |        14.7% |     10.61× |
| i18next + i18next-icu                     |  1.30M |  772 ns |  790 ns | 5.6% |         9.0% |    105.29× |
| i18next                                   |  1.05M |  953 ns |  968 ns | 3.1% |         4.0% |    129.96× |
| @formatjs/intl (runtime parse)            |   171K | 5.85 µs | 5.90 µs | 1.4% |        21.0% |    798.48× |

</details>

<details><summary>Nested key</summary>

| Library                                   |  ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 136.8M |  7.3 ns |  7.5 ns | 0.4% |        17.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 130.8M |  7.6 ns |  7.8 ns | 0.4% |        16.8% |      1.05× |
| typedintl (ICU, precompiled)              | 130.7M |  7.7 ns |  7.8 ns | 0.4% |        16.9% |      1.05× |
| typedintl (simple syntax)                 | 126.7M |  7.9 ns |  8.1 ns | 0.6% |        13.1% |      1.08× |
| @formatjs/intl (`formatjs compile --ast`) |  71.6M | 14.0 ns | 14.3 ns | 0.7% |        17.1% |      1.91× |
| Paraglide JS (compiled functions)         |  52.8M | 18.9 ns | 20.0 ns | 1.0% |        22.2% |      2.59× |
| Lingui (compiled catalogs)                |  12.5M | 80.0 ns | 83.2 ns | 2.1% |        15.9% |     10.95× |
| rosetta (baseline)                        |  9.69M |  103 ns |  111 ns | 1.4% |        17.1% |     14.13× |
| use-intl (next-intl core)                 |  8.01M |  125 ns |  130 ns | 1.7% |        13.4% |     17.08× |
| typesafe-i18n                             |  1.55M |  647 ns |  664 ns | 2.8% |        23.2% |     88.57× |
| i18next + i18next-icu                     |  1.18M |  851 ns |  866 ns | 4.2% |        15.0% |    116.45× |
| i18next                                   |   974K | 1.03 µs | 1.05 µs | 4.4% |        18.1% |    140.50× |
| @formatjs/intl (runtime parse)            |   171K | 5.84 µs | 5.94 µs | 1.5% |        19.4% |    799.07× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 25.5M | 39.2 ns | 42.3 ns | 1.3% |        16.9% |      1.00× |
| typedintl (ICU, runtime parser)           | 14.2M | 70.3 ns | 74.3 ns | 1.6% |        19.0% |      1.79× |
| typedintl (namespace modules)             | 14.2M | 70.5 ns | 73.8 ns | 2.1% |        21.8% |      1.80× |
| typedintl (simple syntax)                 | 13.3M | 75.2 ns | 78.1 ns | 2.0% |        22.6% |      1.92× |
| typedintl (ICU, precompiled)              | 13.2M | 76.0 ns | 80.2 ns | 1.2% |        15.7% |      1.94× |
| typesafe-i18n                             | 5.78M |  173 ns |  189 ns | 2.4% |         8.0% |      4.41× |
| Lingui (compiled catalogs)                | 4.75M |  210 ns |  214 ns | 2.5% |        14.7% |      5.36× |
| use-intl (next-intl core)                 | 1.92M |  522 ns |  541 ns | 3.0% |        17.1% |     13.30× |
| rosetta (baseline)                        | 1.72M |  580 ns |  588 ns | 3.5% |        14.1% |     14.78× |
| i18next + i18next-icu                     |  954K | 1.05 µs | 1.09 µs | 4.3% |        15.7% |     26.72× |
| i18next                                   |  614K | 1.63 µs | 1.70 µs | 4.2% |        17.5% |     41.50× |
| @formatjs/intl (runtime parse)            |  156K | 6.41 µs | 6.46 µs | 0.9% |        18.5% |    163.24× |
| @formatjs/intl (`formatjs compile --ast`) |  148K | 6.76 µs | 6.89 µs | 1.6% |        18.9% |    172.11× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 16.8M | 59.5 ns | 61.4 ns | 1.7% |        14.7% |      1.00× |
| typedintl (ICU, runtime parser)           | 11.9M | 84.4 ns | 87.9 ns | 1.9% |        17.3% |      1.42× |
| typedintl (namespace modules)             | 11.7M | 85.6 ns | 88.4 ns | 1.6% |        11.6% |      1.44× |
| typedintl (ICU, precompiled)              | 11.6M | 85.9 ns | 89.5 ns | 1.4% |        19.8% |      1.44× |
| rosetta (baseline)                        | 4.92M |  203 ns |  209 ns | 1.7% |        15.0% |      3.42× |
| typesafe-i18n                             | 2.65M |  377 ns |  396 ns | 3.1% |        15.7% |      6.33× |
| Paraglide JS (compiled functions)         | 1.44M |  694 ns |  706 ns | 4.2% |        17.7% |     11.67× |
| use-intl (next-intl core)                 |  685K | 1.46 µs | 1.62 µs | 3.6% |        23.1% |     24.55× |
| i18next                                   |  389K | 2.57 µs | 2.78 µs | 7.6% |         4.4% |     43.26× |
| Lingui (compiled catalogs)                |  387K | 2.59 µs | 2.61 µs | 6.4% |        14.4% |     43.50× |
| i18next + i18next-icu                     |  273K | 3.67 µs | 3.87 µs | 6.6% |        15.4% |     61.64× |
| @formatjs/intl (runtime parse)            |  121K | 8.27 µs | 8.32 µs | 1.0% |        14.2% |    139.02× |
| @formatjs/intl (`formatjs compile --ast`) |  110K | 9.13 µs | 9.15 µs | 0.2% |        14.4% |    153.49× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 71.2M | 14.0 ns | 14.1 ns | 0.5% |        16.3% |      1.00× |
| Paraglide JS (compiled functions)         | 52.9M | 18.9 ns | 19.8 ns | 1.3% |        32.2% |      1.35× |
| rosetta (baseline)                        | 37.1M | 27.0 ns | 29.0 ns | 1.4% |        14.4% |      1.92× |
| typedintl (namespace modules)             | 23.7M | 42.2 ns | 45.4 ns | 1.3% |         4.5% |      3.01× |
| typedintl (ICU, runtime parser)           | 23.2M | 43.1 ns | 46.1 ns | 1.8% |        19.8% |      3.07× |
| typedintl (ICU, precompiled)              | 21.0M | 47.6 ns | 52.3 ns | 1.6% |        23.6% |      3.39× |
| Lingui (compiled catalogs)                | 2.65M |  377 ns |  383 ns | 3.5% |        14.8% |     26.87× |
| use-intl (next-intl core)                 | 2.21M |  453 ns |  463 ns | 3.5% |         4.0% |     32.24× |
| i18next + i18next-icu                     | 1.11M |  901 ns |  917 ns | 5.5% |        18.9% |     64.17× |
| typesafe-i18n                             |  958K | 1.04 µs | 1.08 µs | 2.4% |         2.6% |     74.30× |
| i18next                                   |  901K | 1.11 µs | 1.14 µs | 6.1% |        14.4% |     79.03× |
| @formatjs/intl (runtime parse)            |  155K | 6.43 µs | 6.57 µs | 1.5% |        16.5% |    457.89× |
| @formatjs/intl (`formatjs compile --ast`) |  144K | 6.97 µs | 7.18 µs | 1.3% |        16.3% |    496.04× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (ICU, precompiled)              | 1.05M |   950 ns |   999 ns | 3.2% |        19.4% |      1.00× |
| typedintl (namespace modules)             | 1.05M |   951 ns |  1.01 µs | 2.8% |        15.6% |      1.00× |
| rosetta (baseline)                        | 1.04M |   960 ns |   973 ns | 2.4% |        17.6% |      1.01× |
| typedintl (ICU, runtime parser)           | 1.04M |   964 ns |  1.06 µs | 2.2% |         6.9% |      1.01× |
| typesafe-i18n                             |  809K |  1.24 µs |  1.26 µs | 2.3% |        16.3% |      1.30× |
| typedintl (simple syntax)                 |  542K |  1.85 µs |  1.99 µs | 3.3% |        14.6% |      1.94× |
| Lingui (compiled catalogs)                |  490K |  2.04 µs |  2.10 µs | 7.4% |        21.9% |      2.15× |
| use-intl (next-intl core)                 |  394K |  2.54 µs |  2.63 µs | 8.3% |        15.0% |      2.67× |
| i18next + i18next-icu                     |  253K |  3.96 µs |  4.03 µs | 3.6% |         3.4% |      4.16× |
| i18next                                   |  120K |  8.34 µs |  8.42 µs | 2.3% |        15.1% |      8.78× |
| @formatjs/intl (runtime parse)            |  110K |  9.10 µs |  9.13 µs | 0.3% |         2.9% |      9.57× |
| @formatjs/intl (`formatjs compile --ast`) |  102K |  9.77 µs |  9.84 µs | 0.3% |        17.2% |     10.28× |
| Paraglide JS (compiled functions)         | 30.0K | 33.33 µs | 33.74 µs | 0.7% |        14.2% |     35.08× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 18.4M | 54.4 ns | 57.8 ns | 1.2% |        17.0% |      1.00× |
| typedintl (ICU, runtime parser)           | 18.1M | 55.4 ns | 59.4 ns | 1.1% |         2.6% |      1.02× |
| typedintl (ICU, precompiled)              | 16.6M | 60.3 ns | 63.7 ns | 1.7% |        16.7% |      1.11× |
| Paraglide JS (compiled functions)         | 15.3M | 65.5 ns | 77.2 ns | 2.5% |        48.3% |      1.20× |
| typedintl (simple syntax)                 | 2.81M |  356 ns |  362 ns | 2.6% |         3.1% |      6.54× |
| use-intl (next-intl core)                 | 1.92M |  521 ns |  528 ns | 1.9% |        15.5% |      9.58× |
| @formatjs/intl (runtime parse)            |  158K | 6.33 µs | 6.57 µs | 3.4% |        14.7% |    116.23× |
| @formatjs/intl (`formatjs compile --ast`) |  149K | 6.69 µs | 6.81 µs | 1.2% |        14.9% |    123.02× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1072.0M |  0.9 ns |  0.9 ns | 0.8% |         2.5% |      1.00× |
| typedintl (namespace modules)             |  133.4M |  7.5 ns |  7.6 ns | 0.4% |         4.4% |      8.04× |
| typedintl (ICU, runtime parser)           |  127.9M |  7.8 ns |  8.0 ns | 0.4% |         3.2% |      8.38× |
| typedintl (ICU, precompiled)              |  127.8M |  7.8 ns |  8.0 ns | 0.4% |         3.2% |      8.39× |
| typedintl (simple syntax)                 |  126.9M |  7.9 ns |  8.1 ns | 0.3% |         6.4% |      8.45× |
| use-intl (next-intl core)                 |   43.8M | 22.9 ns | 24.4 ns | 1.4% |        11.5% |     24.50× |
| typesafe-i18n                             |   12.9M | 77.6 ns | 87.8 ns | 1.5% |         4.7% |     83.23× |
| Lingui (compiled catalogs)                |   12.2M | 81.8 ns | 86.8 ns | 2.4% |         3.9% |     87.66× |
| i18next + i18next-icu                     |   1.03M |  972 ns |  986 ns | 4.3% |         7.9% |   1041.60× |
| i18next                                   |    835K | 1.20 µs | 1.23 µs | 4.2% |         3.6% |   1284.39× |
| @formatjs/intl (runtime parse)            |    104K | 9.58 µs | 9.65 µs | 0.4% |         3.2% |  10269.37× |
| @formatjs/intl (`formatjs compile --ast`) |    102K | 9.77 µs | 9.86 µs | 1.1% |         8.1% |  10477.27× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (ICU, precompiled)              | 14.9M |  67.3 ns |  72.3 ns | 2.2% |         8.0% |      1.00× |
| typedintl (ICU, runtime parser)           | 14.7M |  68.1 ns |  72.3 ns | 1.5% |        12.4% |      1.01× |
| typedintl (namespace modules)             | 14.6M |  68.5 ns |  73.1 ns | 1.2% |        13.6% |      1.02× |
| typedintl (simple syntax)                 | 13.9M |  72.0 ns |  82.3 ns | 2.4% |         5.7% |      1.07× |
| Paraglide JS (compiled functions)         | 7.34M |   136 ns |   149 ns | 2.0% |         4.1% |      2.02× |
| rosetta (baseline)                        | 5.18M |   193 ns |   206 ns | 1.8% |         4.3% |      2.87× |
| Lingui (compiled catalogs)                | 1.86M |   538 ns |   552 ns | 2.6% |        13.4% |      8.00× |
| use-intl (next-intl core)                 |  511K |  1.96 µs |  2.05 µs | 4.1% |       134.6% |     29.09× |
| i18next + i18next-icu                     |  305K |  3.28 µs |  3.28 µs | 5.1% |         5.9% |     48.65× |
| @formatjs/intl (`formatjs compile --ast`) |  305K |  3.28 µs |  3.30 µs | 3.2% |         4.0% |     48.70× |
| i18next                                   |  265K |  3.77 µs |  3.78 µs | 5.5% |         4.5% |     56.00× |
| typesafe-i18n                             |  126K |  7.94 µs |  8.22 µs | 1.4% |        18.5% |    117.94× |
| @formatjs/intl (runtime parse)            | 62.4K | 16.02 µs | 16.11 µs | 0.4% |        13.4% |    237.94× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 12.1M |  82.3 ns |  94.3 ns | 1.9% |        11.4% |      1.00× |
| rosetta (baseline)                        | 1.73M |   579 ns |   588 ns | 2.8% |        18.6% |      7.03× |
| Lingui (compiled catalogs)                | 1.21M |   828 ns |   837 ns | 3.5% |         2.5% |     10.05× |
| typedintl (simple syntax)                 |  614K |  1.63 µs |  1.71 µs | 6.6% |        16.4% |     19.79× |
| typedintl (ICU, precompiled)              |  377K |  2.65 µs |  2.74 µs | 6.4% |        30.0% |     32.23× |
| typedintl (ICU, runtime parser)           |  298K |  3.36 µs |  3.39 µs | 3.6% |        17.2% |     40.82× |
| use-intl (next-intl core)                 | 84.7K | 11.80 µs | 14.17 µs | 5.1% |        10.8% |    143.38× |
| @formatjs/intl (`formatjs compile --ast`) | 69.3K | 14.44 µs | 14.73 µs | 1.7% |        26.4% |    175.35× |
| @formatjs/intl (runtime parse)            | 61.8K | 16.17 µs | 16.28 µs | 0.6% |        14.9% |    196.41× |
| i18next                                   | 55.1K | 18.14 µs | 18.60 µs | 9.4% |        49.5% |    220.38× |
| i18next + i18next-icu                     | 40.6K | 24.66 µs | 26.30 µs | 9.7% |        11.7% |    299.51× |
| typesafe-i18n                             | 20.6K | 48.48 µs | 49.91 µs | 1.4% |        10.2% |    588.88× |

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
| typesafe-i18n                             |    2.5 MiB |              4.1 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |       Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (namespace modules)           |  115 ms |     580 ms |  465 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |  104 ms |     384 ms |  280 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  109 ms |     427 ms |  317 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  110 ms |     589 ms |  479 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  116 ms |    1454 ms | 1338 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  112 ms |    1032 ms |  920 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  100 ms |     584 ms |  485 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |  101 ms |     259 ms |  158 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   98 ms |     403 ms |  305 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 3.17 s |  3.96 s | 1653 MiB |      4,134,976 |             +25% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 2.53 s |  3.44 s | 1641 MiB |      4,463,036 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 9.65 s | 12.64 s | 2043 MiB |      3,012,109 |             +12% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 8.65 s | 11.62 s | 1973 MiB |      3,200,297 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         32,844 B |          12,505 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.8× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 12.9 ms | 14.8 ms |       12.9 µs |
|      4,000 | 48.7 ms | 49.7 ms |       12.2 µs |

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
