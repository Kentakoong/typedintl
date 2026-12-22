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

Last run: 2026-12-22 · typedintl `2dc1459` · 5 rounds. The stages ran on 3 machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.

- runtime: Intel(R) Xeon(R) 6973P-C (4 cores, 16 GiB) · linux 7.0.0-1024-azure (x64) · Node v24.24.0 · load average [2.23,0.62,0.21] → [1.93,1.47,0.79] · 461 s
- size: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.33,0.45,0.16] → [1.33,0.45,0.16] · 3 s
- memory: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.33,0.45,0.16] → [1.66,0.55,0.2] · 10 s
- typecheck: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [1.66,0.55,0.2] → [1.47,0.58,0.21] · 19 s
- typecost: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [2.04,0.76,0.28] → [2.79,1.34,0.53] · 93 s
- firstload: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [2.79,1.34,0.53] → [2.79,1.34,0.53] · 1 s
- hydration: Intel(R) Xeon(R) 6975P-C (4 cores, 15 GiB) · linux 7.0.0-1021-aws (x64) · Node v24.24.0 · load average [2.79,1.34,0.53] → [2.65,1.34,0.53] · 1 s

Versions: `@typedintl/core@0.11.0`, `@typedintl/cli@0.11.0`, `i18next@27.2.12`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.4`, `use-intl@4.16.2`, `@lingui/core@6.13.0`, `@lingui/cli@6.13.0`, `@inlang/paraglide-js@3.5.1`, `@inlang/plugin-message-format@4.6.4`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`, `typescript-5.9@5.9.3`, `vite@8.4.3`.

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
| typedintl (namespace modules)             | **136.2M** | **136.8M** |     14.6M |     12.4M |     23.7M | **1.08M** | **18.6M** |      133.7M |     15.0M |        n/a |
| typedintl (simple syntax)                 |     130.8M |     130.8M |     13.5M | **16.9M** | **71.3M** |      565K |     2.84M |      127.8M | **15.0M** |       621K |
| typedintl (ICU, runtime parser)           |     130.9M |     131.9M |     14.5M |     12.0M |     23.5M |     1.06M |     18.3M |      127.9M |     14.5M |       308K |
| typedintl (ICU, precompiled)              |     130.7M |     130.9M |     13.1M |     11.5M |     21.2M |     1.05M |     16.5M |      125.8M |     14.6M |       393K |
| i18next                                   |      1.05M |       964K |      603K |      385K |      917K |      123K |       n/a |        828K |      265K |      39.7K |
| i18next + i18next-icu                     |      1.29M |      1.16M |      956K |      282K |     1.13M |      254K |       n/a |       1.03M |      293K |      40.4K |
| @formatjs/intl (runtime parse)            |       172K |       172K |      162K |      124K |      163K |      111K |      158K |        105K |     62.9K |      61.5K |
| @formatjs/intl (`formatjs compile --ast`) |      75.5M |      71.9M |      150K |      113K |      149K |      102K |      151K |        103K |      305K |      68.7K |
| use-intl (next-intl core)                 |      47.4M |      8.52M |     1.93M |      713K |     2.20M |      416K |     1.94M |       47.3M |      621K |      85.5K |
| Lingui (compiled catalogs)                |      12.9M |      12.6M |     5.33M |      391K |     2.50M |      502K |       n/a |       12.1M |     1.87M |      1.22M |
| Paraglide JS (compiled functions)         |      54.4M |      54.5M | **26.1M** |     1.49M |     52.3M |     29.6K |     16.8M | **1072.0M** |     7.45M |  **12.4M** |
| typesafe-i18n                             |      13.4M |      1.54M |     5.82M |     2.75M |      964K |      788K |       n/a |       13.3M |      127K |      22.0K |
| rosetta (baseline)                        |      13.0M |      9.88M |     1.76M |     5.06M |     37.6M |     1.04M |       n/a |         n/a |     5.29M |      1.74M |

<details><summary>Simple key</summary>

| Library                                   |  ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 136.2M |  7.3 ns |  7.5 ns | 0.4% |        16.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 130.9M |  7.6 ns |  7.8 ns | 0.6% |        16.7% |      1.04× |
| typedintl (simple syntax)                 | 130.8M |  7.6 ns |  7.8 ns | 0.4% |        15.7% |      1.04× |
| typedintl (ICU, precompiled)              | 130.7M |  7.7 ns |  7.9 ns | 0.5% |        17.4% |      1.04× |
| @formatjs/intl (`formatjs compile --ast`) |  75.5M | 13.3 ns | 13.5 ns | 0.5% |         2.9% |      1.80× |
| Paraglide JS (compiled functions)         |  54.4M | 18.4 ns | 19.1 ns | 1.3% |        24.0% |      2.50× |
| use-intl (next-intl core)                 |  47.4M | 21.1 ns | 22.3 ns | 1.1% |        18.3% |      2.87× |
| typesafe-i18n                             |  13.4M | 74.7 ns | 80.3 ns | 1.6% |         7.3% |     10.18× |
| rosetta (baseline)                        |  13.0M | 76.9 ns | 85.0 ns | 1.6% |        19.8% |     10.47× |
| Lingui (compiled catalogs)                |  12.9M | 77.3 ns | 81.7 ns | 1.8% |        15.4% |     10.53× |
| i18next + i18next-icu                     |  1.29M |  778 ns |  805 ns | 4.2% |         4.9% |    105.89× |
| i18next                                   |  1.05M |  950 ns |  966 ns | 3.3% |         4.8% |    129.36× |
| @formatjs/intl (runtime parse)            |   172K | 5.82 µs | 5.91 µs | 2.1% |         7.3% |    792.95× |

</details>

<details><summary>Nested key</summary>

| Library                                   |  ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 136.8M |  7.3 ns |  7.4 ns | 0.2% |        16.4% |      1.00× |
| typedintl (ICU, runtime parser)           | 131.9M |  7.6 ns |  7.7 ns | 0.4% |        16.8% |      1.04× |
| typedintl (ICU, precompiled)              | 130.9M |  7.6 ns |  7.7 ns | 0.3% |        18.3% |      1.05× |
| typedintl (simple syntax)                 | 130.8M |  7.6 ns |  7.8 ns | 0.3% |         3.2% |      1.05× |
| @formatjs/intl (`formatjs compile --ast`) |  71.9M | 13.9 ns | 14.1 ns | 0.6% |        16.2% |      1.90× |
| Paraglide JS (compiled functions)         |  54.5M | 18.4 ns | 19.4 ns | 1.3% |        14.6% |      2.51× |
| Lingui (compiled catalogs)                |  12.6M | 79.5 ns | 82.7 ns | 1.9% |        13.2% |     10.88× |
| rosetta (baseline)                        |  9.88M |  101 ns |  107 ns | 1.8% |         4.1% |     13.84× |
| use-intl (next-intl core)                 |  8.52M |  117 ns |  126 ns | 1.3% |         7.8% |     16.06× |
| typesafe-i18n                             |  1.54M |  649 ns |  656 ns | 3.6% |        19.4% |     88.73× |
| i18next + i18next-icu                     |  1.16M |  861 ns |  875 ns | 4.1% |        15.7% |    117.71× |
| i18next                                   |   964K | 1.04 µs | 1.06 µs | 4.2% |        16.0% |    141.86× |
| @formatjs/intl (runtime parse)            |   172K | 5.82 µs | 5.88 µs | 0.4% |        16.6% |    795.93× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 26.1M | 38.4 ns | 41.3 ns | 1.1% |        15.7% |      1.00× |
| typedintl (namespace modules)             | 14.6M | 68.5 ns | 72.1 ns | 1.4% |        20.0% |      1.79× |
| typedintl (ICU, runtime parser)           | 14.5M | 68.9 ns | 72.2 ns | 1.5% |        18.5% |      1.80× |
| typedintl (simple syntax)                 | 13.5M | 74.3 ns | 82.5 ns | 1.4% |         7.6% |      1.94× |
| typedintl (ICU, precompiled)              | 13.1M | 76.5 ns | 79.6 ns | 1.3% |        10.3% |      1.99× |
| typesafe-i18n                             | 5.82M |  172 ns |  186 ns | 2.5% |         2.9% |      4.48× |
| Lingui (compiled catalogs)                | 5.33M |  187 ns |  195 ns | 2.3% |        15.5% |      4.89× |
| use-intl (next-intl core)                 | 1.93M |  517 ns |  531 ns | 4.6% |         3.3% |     13.49× |
| rosetta (baseline)                        | 1.76M |  567 ns |  574 ns | 2.2% |        17.3% |     14.79× |
| i18next + i18next-icu                     |  956K | 1.05 µs | 1.07 µs | 5.4% |         2.3% |     27.27× |
| i18next                                   |  603K | 1.66 µs | 1.69 µs | 4.0% |        16.1% |     43.26× |
| @formatjs/intl (runtime parse)            |  162K | 6.17 µs | 6.30 µs | 1.0% |         7.2% |    160.89× |
| @formatjs/intl (`formatjs compile --ast`) |  150K | 6.65 µs | 6.70 µs | 0.8% |        13.9% |    173.35× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 16.9M | 59.1 ns | 60.7 ns | 1.3% |         6.1% |      1.00× |
| typedintl (namespace modules)             | 12.4M | 80.5 ns | 91.3 ns | 2.1% |         5.4% |      1.36× |
| typedintl (ICU, runtime parser)           | 12.0M | 83.3 ns | 85.9 ns | 1.3% |        19.6% |      1.41× |
| typedintl (ICU, precompiled)              | 11.5M | 87.3 ns | 90.3 ns | 1.2% |        18.3% |      1.48× |
| rosetta (baseline)                        | 5.06M |  198 ns |  203 ns | 1.6% |        17.9% |      3.34× |
| typesafe-i18n                             | 2.75M |  363 ns |  382 ns | 2.8% |        21.4% |      6.14× |
| Paraglide JS (compiled functions)         | 1.49M |  673 ns |  683 ns | 2.6% |         3.7% |     11.39× |
| use-intl (next-intl core)                 |  713K | 1.40 µs | 1.44 µs | 5.2% |        15.8% |     23.72× |
| Lingui (compiled catalogs)                |  391K | 2.55 µs | 2.60 µs | 7.9% |         6.1% |     43.20× |
| i18next                                   |  385K | 2.60 µs | 2.68 µs | 3.5% |        15.7% |     43.97× |
| i18next + i18next-icu                     |  282K | 3.55 µs | 3.63 µs | 3.4% |        16.9% |     60.00× |
| @formatjs/intl (runtime parse)            |  124K | 8.07 µs | 8.08 µs | 0.2% |         2.8% |    136.41× |
| @formatjs/intl (`formatjs compile --ast`) |  113K | 8.88 µs | 8.91 µs | 0.3% |         2.8% |    150.10× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 71.3M | 14.0 ns | 14.1 ns | 0.3% |        16.7% |      1.00× |
| Paraglide JS (compiled functions)         | 52.3M | 19.1 ns | 22.2 ns | 1.4% |        29.0% |      1.36× |
| rosetta (baseline)                        | 37.6M | 26.6 ns | 28.6 ns | 1.3% |        18.7% |      1.89× |
| typedintl (namespace modules)             | 23.7M | 42.3 ns | 45.0 ns | 1.8% |        19.2% |      3.01× |
| typedintl (ICU, runtime parser)           | 23.5M | 42.6 ns | 45.3 ns | 1.3% |        15.0% |      3.03× |
| typedintl (ICU, precompiled)              | 21.2M | 47.1 ns | 50.1 ns | 1.4% |         9.0% |      3.36× |
| Lingui (compiled catalogs)                | 2.50M |  400 ns |  407 ns | 3.3% |        17.6% |     28.54× |
| use-intl (next-intl core)                 | 2.20M |  454 ns |  463 ns | 2.2% |        18.4% |     32.32× |
| i18next + i18next-icu                     | 1.13M |  888 ns |  906 ns | 3.2% |         3.6% |     63.28× |
| typesafe-i18n                             |  964K | 1.04 µs | 1.06 µs | 2.9% |        16.6% |     73.89× |
| i18next                                   |  917K | 1.09 µs | 1.13 µs | 3.6% |         3.7% |     77.72× |
| @formatjs/intl (runtime parse)            |  163K | 6.12 µs | 6.21 µs | 1.1% |        13.4% |    436.27× |
| @formatjs/intl (`formatjs compile --ast`) |  149K | 6.71 µs | 6.75 µs | 0.9% |        16.7% |    477.96× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 1.08M |   928 ns |   953 ns | 4.5% |        17.5% |      1.00× |
| typedintl (ICU, runtime parser)           | 1.06M |   946 ns |   976 ns | 3.6% |         3.4% |      1.02× |
| typedintl (ICU, precompiled)              | 1.05M |   949 ns |   988 ns | 2.5% |        19.6% |      1.02× |
| rosetta (baseline)                        | 1.04M |   958 ns |   974 ns | 2.3% |        17.6% |      1.03× |
| typesafe-i18n                             |  788K |  1.27 µs |  1.28 µs | 2.6% |        19.1% |      1.37× |
| typedintl (simple syntax)                 |  565K |  1.77 µs |  1.84 µs | 3.8% |        18.8% |      1.91× |
| Lingui (compiled catalogs)                |  502K |  1.99 µs |  2.05 µs | 3.7% |        11.5% |      2.14× |
| use-intl (next-intl core)                 |  416K |  2.40 µs |  2.54 µs | 4.9% |         7.6% |      2.59× |
| i18next + i18next-icu                     |  254K |  3.94 µs |  3.99 µs | 3.1% |        15.6% |      4.24× |
| i18next                                   |  123K |  8.13 µs |  8.22 µs | 2.0% |        15.6% |      8.76× |
| @formatjs/intl (runtime parse)            |  111K |  9.02 µs |  9.10 µs | 1.2% |        16.1% |      9.72× |
| @formatjs/intl (`formatjs compile --ast`) |  102K |  9.80 µs |  9.88 µs | 1.2% |        16.6% |     10.55× |
| Paraglide JS (compiled functions)         | 29.6K | 33.84 µs | 34.14 µs | 0.5% |         9.0% |     36.44× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| typedintl (namespace modules)             | 18.6M | 53.8 ns | 57.1 ns | 1.3% |         6.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 18.3M | 54.6 ns | 58.2 ns | 1.2% |        15.9% |      1.02× |
| Paraglide JS (compiled functions)         | 16.8M | 59.7 ns | 71.0 ns | 2.0% |        10.3% |      1.11× |
| typedintl (ICU, precompiled)              | 16.5M | 60.5 ns | 65.2 ns | 1.6% |         4.8% |      1.13× |
| typedintl (simple syntax)                 | 2.84M |  353 ns |  358 ns | 2.8% |        18.8% |      6.56× |
| use-intl (next-intl core)                 | 1.94M |  515 ns |  522 ns | 3.4% |         2.8% |      9.57× |
| @formatjs/intl (runtime parse)            |  158K | 6.32 µs | 6.37 µs | 0.4% |        15.3% |    117.46× |
| @formatjs/intl (`formatjs compile --ast`) |  151K | 6.62 µs | 6.69 µs | 0.9% |         3.9% |    123.19× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1072.0M |  0.9 ns |  0.9 ns | 0.6% |        16.5% |      1.00× |
| typedintl (namespace modules)             |  133.7M |  7.5 ns |  7.6 ns | 0.5% |         3.1% |      8.02× |
| typedintl (ICU, runtime parser)           |  127.9M |  7.8 ns |  8.0 ns | 0.6% |         2.8% |      8.38× |
| typedintl (simple syntax)                 |  127.8M |  7.8 ns |  8.1 ns | 0.6% |        17.6% |      8.39× |
| typedintl (ICU, precompiled)              |  125.8M |  8.0 ns |  8.1 ns | 0.3% |        15.0% |      8.52× |
| use-intl (next-intl core)                 |   47.3M | 21.1 ns | 22.3 ns | 1.1% |         4.6% |     22.64× |
| typesafe-i18n                             |   13.3M | 75.2 ns | 87.1 ns | 1.9% |        14.9% |     80.60× |
| Lingui (compiled catalogs)                |   12.1M | 82.8 ns | 86.3 ns | 1.8% |        12.7% |     88.78× |
| i18next + i18next-icu                     |   1.03M |  973 ns | 1.06 µs | 6.4% |         8.6% |   1043.02× |
| i18next                                   |    828K | 1.21 µs | 1.31 µs | 2.9% |         2.5% |   1294.35× |
| @formatjs/intl (runtime parse)            |    105K | 9.53 µs | 9.55 µs | 0.6% |        17.4% |  10210.87× |
| @formatjs/intl (`formatjs compile --ast`) |    103K | 9.73 µs | 9.75 µs | 0.4% |         9.7% |  10425.36× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 15.0M |  66.5 ns |  70.4 ns |  1.3% |        15.1% |      1.00× |
| typedintl (namespace modules)             | 15.0M |  66.7 ns |  68.8 ns |  1.3% |        23.2% |      1.00× |
| typedintl (ICU, precompiled)              | 14.6M |  68.3 ns |  72.2 ns |  1.6% |        19.2% |      1.03× |
| typedintl (ICU, runtime parser)           | 14.5M |  69.0 ns |  74.0 ns |  2.0% |        21.4% |      1.04× |
| Paraglide JS (compiled functions)         | 7.45M |   134 ns |   146 ns |  2.2% |         6.7% |      2.02× |
| rosetta (baseline)                        | 5.29M |   189 ns |   202 ns |  1.7% |         3.9% |      2.84× |
| Lingui (compiled catalogs)                | 1.87M |   535 ns |   574 ns |  5.2% |        15.3% |      8.05× |
| use-intl (next-intl core)                 |  621K |  1.61 µs |  1.77 µs | 12.6% |        29.3% |     24.23× |
| @formatjs/intl (`formatjs compile --ast`) |  305K |  3.28 µs |  3.30 µs |  3.8% |        17.1% |     49.28× |
| i18next + i18next-icu                     |  293K |  3.41 µs |  3.50 µs |  3.4% |        15.3% |     51.25× |
| i18next                                   |  265K |  3.78 µs |  3.86 µs |  3.6% |        19.4% |     56.82× |
| typesafe-i18n                             |  127K |  7.88 µs |  8.35 µs |  3.0% |         7.2% |    118.51× |
| @formatjs/intl (runtime parse)            | 62.9K | 15.89 µs | 15.95 µs |  0.4% |        15.0% |    238.84× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 12.4M |  80.8 ns |  91.2 ns | 1.7% |        18.7% |      1.00× |
| rosetta (baseline)                        | 1.74M |   576 ns |   587 ns | 2.8% |        16.7% |      7.13× |
| Lingui (compiled catalogs)                | 1.22M |   823 ns |   945 ns | 3.7% |        13.7% |     10.18× |
| typedintl (simple syntax)                 |  621K |  1.61 µs |  1.80 µs | 4.2% |         1.9% |     19.93× |
| typedintl (ICU, precompiled)              |  393K |  2.54 µs |  2.61 µs | 4.0% |         5.4% |     31.46× |
| typedintl (ICU, runtime parser)           |  308K |  3.25 µs |  3.28 µs | 3.0% |         7.6% |     40.21× |
| use-intl (next-intl core)                 | 85.5K | 11.69 µs | 13.71 µs | 4.9% |         7.1% |    144.69× |
| @formatjs/intl (`formatjs compile --ast`) | 68.7K | 14.55 µs | 15.24 µs | 2.4% |        28.7% |    180.03× |
| @formatjs/intl (runtime parse)            | 61.5K | 16.25 µs | 19.44 µs | 5.8% |        20.1% |    201.06× |
| i18next + i18next-icu                     | 40.4K | 24.75 µs | 34.79 µs | 9.5% |        44.8% |    306.26× |
| i18next                                   | 39.7K | 25.16 µs | 26.13 µs | 1.5% |         7.7% |    311.37× |
| typesafe-i18n                             | 22.0K | 45.37 µs | 46.60 µs | 2.1% |        10.1% |    561.38× |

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
| typedintl (namespace modules)           |   89 ms |     441 ms |  352 ms | one namespace module per 50 keys (`defineMessages` + `#locales/*` imports); `t` from `loadNamespace(namespace)`, ICU params and types inferred               |
| typedintl (simple syntax)               |   83 ms |     281 ms |  198 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |   83 ms |     322 ms |  239 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |   84 ms |     456 ms |  372 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |   89 ms |    1176 ms | 1087 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |   89 ms |     821 ms |  732 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |   83 ms |     395 ms |  313 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |   80 ms |     193 ms |  113 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |   77 ms |     289 ms |  212 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

Not typed: Lingui (compiled catalogs) (message ids are not typed (macros extract them)), rosetta (baseline) (keys are plain strings).

### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)

564 namespaces × 140 keys × 12 locales (7,333 files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are `--extendedDiagnostics` figures. The last column compares check time with the catalog form on the same TypeScript.

| Form                                                            | TypeScript |  check |   total |   memory | instantiations | check vs catalog |
| --------------------------------------------------------------- | ---------- | -----: | ------: | -------: | -------------: | ---------------: |
| namespace modules (`defineMessages` + `TranslationOf`)          | 7          | 2.74 s |  3.49 s | 1655 MiB |      4,161,536 |             +14% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 7          | 2.40 s |  3.12 s | 1643 MiB |      4,489,596 |                — |
| namespace modules (`defineMessages` + `TranslationOf`)          | 5.9        | 8.37 s | 10.70 s | 2034 MiB |      3,038,207 |             +11% |
| one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`) | 5.9        | 7.55 s |  9.84 s | 1988 MiB |      3,226,395 |                — |

### App bundle and first load (Vite 8; lower is better)

A production client build, with the `typedintl()` plugin, of an app of 20 namespaces in 12 locales and 6 lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.

| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |
| ---------------: | ----------------: | ---------: | --------------------: |
|         32,883 B |          12,519 B |          1 |                     7 |

### Namespace hydration (lower is better)

`hydrateNamespaces(i18n, { en: ids })` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes. 4,000 against 1,000 namespaces: 3.3× the time for 4× the namespaces.

| Namespaces | fastest |  median | per namespace |
| ---------: | ------: | ------: | ------------: |
|      1,000 | 11.0 ms | 13.9 ms |       11.0 µs |
|      4,000 | 36.0 ms | 36.8 ms |        9.0 µs |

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
