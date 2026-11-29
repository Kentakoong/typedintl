# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
```

It writes [`results/latest.json`](results/latest.json) (every number, the machine, Node and library versions) and regenerates the tables below. The [Bench workflow](../.github/workflows/bench.yml) runs the same command on demand and uploads the results.

## Summary

Written by hand from the run below: a GitHub-hosted runner (2 vCPU, AMD EPYC) through the Bench workflow. Re-check it against the tables after a new run.

- **Where typedintl wins.**
  - It is the fastest at switching locale, and ICU plurals are the fastest plural cell (7.5M ops/s). The simple syntax with `t.match` + `selectPlural` runs plurals at 6.5M, against 2.1M for typesafe-i18n and 4.8M for rosetta.
  - Messages with parameters (interpolation, plural, select, number/date, rich text) format 3.2–68× faster than in the libraries that interpret messages at runtime (i18next, @formatjs/intl, use-intl).
  - ICU precompiled is as fast as the ICU runtime parser at steady state (within 10%), is 13% faster at cold start, and ships 7.4 kB less gzip.
  - Typing 2,000 keys adds 0.24–0.37 s to `tsc` on this runner. That is 2.1–4.6× less than i18next and use-intl, which type keys and parameters to a similar depth.
- **Where typedintl loses.**
  - Compiled-function libraries are faster at steady state. Paraglide is 1.8–6× faster on simple and nested keys, interpolation, select and rich text, and 17× faster at cold start. formatjs's precompiled catalog returns plain strings 2.3–7× faster. Lingui is 1.4–1.5× faster on nested keys and at cold start.
  - rosetta's select is 3.4× faster (app code, no message parsing).
  - Bundle size: the ICU runtime parser (13.9 kB gzip) is far larger than Lingui (2.6 kB), typesafe-i18n (1.3 kB) or rosetta (0.9 kB). The simple syntax (3.3 kB with `selectPlural`) and ICU precompiled (6.4 kB) close most of that gap.
  - `tsc`: typesafe-i18n's row adds 89 ms, but it uses `typesafeI18nObject` without its generator, so it does less type work.
  - Memory: after every message has been formatted once, ICU caches hold about 6–7.5 MiB for 10,000 messages, against 2.4 MiB for the simple syntax and 4.0 MiB for Lingui.
- **Stability.**
  - Two consecutive full runs on an Apple M4 Pro ranked every scenario the same way: no pair more than 10% apart traded places, and no cell's median moved more than 6%.
  - The previous committed run used a different runner CPU (Intel Xeon). Normalized against the other libraries in each run, typedintl's plural cells are 3.6–4.7× faster than in that run (memoized plural categories and `#` numbers, and a `t.match` lookup that does not split the joined key), simple-syntax select is 2.9× faster, and every other cell is within 0.89–1.26×.

## Results

<!-- bench:results:start -->

Last run: 2026-11-29 · AMD EPYC 9V45 96-Core Processor (2 cores, 8 GiB) · linux 7.0.0-1020-azure (x64) · Node v24.22.3 · typedintl `1f9f59c` · 5 rounds · load average [2.27,0.59,0.2] → [1.34,1.42,0.82]

Versions: `typedintl@0.0.0`, `i18next@27.2.10`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.1`, `use-intl@4.15.1`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.2.2`, `@inlang/plugin-message-format@4.6.2`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`.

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

| Library                                   |    simple |    nested |   interp. |    plural |    select | num+date |      rich |    fallback |    switch | cold start |
| ----------------------------------------- | --------: | --------: | --------: | --------: | --------: | -------: | --------: | ----------: | --------: | ---------: |
| typedintl (simple syntax)                 |     35.7M |     11.3M |     6.47M |     6.50M |     11.5M |     704K |     2.86M |       17.6M | **10.6M** |       868K |
| typedintl (ICU, runtime parser)           |     31.7M |     11.1M |     8.81M | **7.47M** |     12.3M |     855K |     9.99M |       16.2M |     9.67M |       329K |
| typedintl (ICU, precompiled)              |     32.0M |     11.1M |     8.31M |     7.32M |     11.3M |     835K |     9.00M |       16.3M |     9.71M |       370K |
| i18next                                   |      909K |      867K |      529K |      361K |      783K |     129K |       n/a |        795K |      255K |      69.4K |
| i18next + i18next-icu                     |     1.10M |     1.03M |      814K |      281K |      947K |     271K |       n/a |        933K |      274K |      25.4K |
| @formatjs/intl (runtime parse)            |      202K |      200K |      186K |      142K |      181K |     126K |      182K |        119K |     70.4K |      69.2K |
| @formatjs/intl (`formatjs compile --ast`) | **82.5M** | **79.4M** |      176K |      127K |      172K |     117K |      172K |        118K |      285K |      78.1K |
| use-intl (next-intl core)                 |     10.1M |     8.36M |      265K |      183K |      256K |     157K |      263K |       9.62M |      273K |      94.9K |
| Lingui (compiled catalogs)                |     17.6M |     16.7M |     6.55M |      402K |     3.41M |     453K |       n/a |       16.4M |     2.31M |      1.24M |
| Paraglide JS (compiled functions)         |     65.1M |     66.2M | **27.5M** |     1.27M | **64.0M** |    32.5K | **18.1M** | **1195.9M** |     9.13M |  **14.5M** |
| typesafe-i18n                             |     15.9M |     1.42M |     7.02M |     2.14M |      924K |     710K |       n/a |       15.5M |      127K |      22.0K |
| rosetta (baseline)                        |     15.0M |     12.0M |     1.94M |     4.79M |     42.0M | **945K** |       n/a |         n/a |     6.71M |      1.90M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 82.5M | 12.1 ns | 12.2 ns | 0.9% |         5.2% |      1.00× |
| Paraglide JS (compiled functions)         | 65.1M | 15.4 ns | 23.8 ns | 1.9% |        11.7% |      1.27× |
| typedintl (simple syntax)                 | 35.7M | 28.0 ns | 31.5 ns | 1.6% |        11.7% |      2.31× |
| typedintl (ICU, precompiled)              | 32.0M | 31.3 ns | 32.6 ns | 1.4% |        11.8% |      2.58× |
| typedintl (ICU, runtime parser)           | 31.7M | 31.5 ns | 33.0 ns | 1.9% |         5.9% |      2.60× |
| Lingui (compiled catalogs)                | 17.6M | 56.8 ns | 64.6 ns | 1.9% |         4.4% |      4.69× |
| typesafe-i18n                             | 15.9M | 62.8 ns | 69.3 ns | 2.9% |         5.9% |      5.18× |
| rosetta (baseline)                        | 15.0M | 66.7 ns | 73.0 ns | 3.6% |         3.0% |      5.50× |
| use-intl (next-intl core)                 | 10.1M | 98.6 ns |  100 ns | 4.9% |         4.5% |      8.13× |
| i18next + i18next-icu                     | 1.10M |  910 ns | 1.42 µs | 7.5% |        22.2% |     75.07× |
| i18next                                   |  909K | 1.10 µs | 1.65 µs | 8.6% |         7.1% |     90.70× |
| @formatjs/intl (runtime parse)            |  202K | 4.94 µs | 5.01 µs | 6.0% |        15.8% |    407.68× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 79.4M | 12.6 ns | 12.7 ns |  0.8% |         5.4% |      1.00× |
| Paraglide JS (compiled functions)         | 66.2M | 15.1 ns | 21.9 ns |  1.4% |         3.2% |      1.20× |
| Lingui (compiled catalogs)                | 16.7M | 59.9 ns | 62.6 ns |  2.7% |         3.8% |      4.75× |
| rosetta (baseline)                        | 12.0M | 83.2 ns | 89.8 ns |  4.1% |         5.7% |      6.60× |
| typedintl (simple syntax)                 | 11.3M | 88.9 ns | 95.9 ns |  3.0% |         9.1% |      7.05× |
| typedintl (ICU, runtime parser)           | 11.1M | 90.3 ns | 94.6 ns |  3.1% |        11.6% |      7.17× |
| typedintl (ICU, precompiled)              | 11.1M | 90.4 ns | 95.9 ns |  2.8% |         7.4% |      7.17× |
| use-intl (next-intl core)                 | 8.36M |  120 ns |  124 ns |  5.9% |         3.3% |      9.49× |
| typesafe-i18n                             | 1.42M |  706 ns |  745 ns |  6.0% |         5.8% |     56.06× |
| i18next + i18next-icu                     | 1.03M |  974 ns |  996 ns | 10.6% |        13.2% |     77.28× |
| i18next                                   |  867K | 1.15 µs | 1.29 µs |  8.8% |        10.1% |     91.49× |
| @formatjs/intl (runtime parse)            |  200K | 4.99 µs | 5.09 µs |  4.0% |         8.7% |    395.97× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 27.5M | 36.3 ns | 37.4 ns |  1.7% |        11.3% |      1.00× |
| typedintl (ICU, runtime parser)           | 8.81M |  114 ns |  119 ns |  3.3% |        18.9% |      3.13× |
| typedintl (ICU, precompiled)              | 8.31M |  120 ns |  123 ns |  3.7% |         5.2% |      3.31× |
| typesafe-i18n                             | 7.02M |  142 ns |  145 ns |  4.0% |         5.2% |      3.92× |
| Lingui (compiled catalogs)                | 6.55M |  153 ns |  161 ns |  4.3% |         8.3% |      4.21× |
| typedintl (simple syntax)                 | 6.47M |  155 ns |  158 ns |  4.9% |         8.5% |      4.26× |
| rosetta (baseline)                        | 1.94M |  514 ns |  521 ns |  6.1% |         4.9% |     14.17× |
| i18next + i18next-icu                     |  814K | 1.23 µs | 1.37 µs | 10.3% |        21.1% |     33.84× |
| i18next                                   |  529K | 1.89 µs | 1.97 µs | 15.1% |        39.7% |     52.10× |
| use-intl (next-intl core)                 |  265K | 3.77 µs | 3.80 µs |  3.6% |        18.4% |    103.77× |
| @formatjs/intl (runtime parse)            |  186K | 5.38 µs | 5.47 µs |  2.8% |         3.2% |    148.17× |
| @formatjs/intl (`formatjs compile --ast`) |  176K | 5.68 µs | 5.71 µs |  2.7% |        14.5% |    156.52× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | -------: | ----: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           | 7.47M |  134 ns |   137 ns |  4.5% |        12.3% |      1.00× |
| typedintl (ICU, precompiled)              | 7.32M |  137 ns |   142 ns |  6.7% |        15.8% |      1.02× |
| typedintl (simple syntax)                 | 6.50M |  154 ns |   157 ns |  4.8% |         9.1% |      1.15× |
| rosetta (baseline)                        | 4.79M |  209 ns |   246 ns |  5.3% |         4.1% |      1.56× |
| typesafe-i18n                             | 2.14M |  468 ns |   528 ns |  4.5% |        12.1% |      3.50× |
| Paraglide JS (compiled functions)         | 1.27M |  789 ns |   830 ns |  5.5% |        16.7% |      5.90× |
| Lingui (compiled catalogs)                |  402K | 2.49 µs |  2.64 µs | 16.7% |         9.2% |     18.58× |
| i18next                                   |  361K | 2.77 µs |  2.94 µs | 12.4% |        21.4% |     20.68× |
| i18next + i18next-icu                     |  281K | 3.56 µs |  3.70 µs |  7.6% |        21.5% |     26.62× |
| use-intl (next-intl core)                 |  183K | 5.45 µs |  6.40 µs |  8.4% |        35.7% |     40.73× |
| @formatjs/intl (runtime parse)            |  142K | 7.03 µs | 10.70 µs |  4.2% |        15.4% |     52.54× |
| @formatjs/intl (`formatjs compile --ast`) |  127K | 7.85 µs |  7.89 µs |  1.0% |        20.0% |     58.64× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 64.0M | 15.6 ns | 22.3 ns |  2.6% |        13.5% |      1.00× |
| rosetta (baseline)                        | 42.0M | 23.8 ns | 31.3 ns |  3.8% |         7.7% |      1.53× |
| typedintl (ICU, runtime parser)           | 12.3M | 81.0 ns | 88.1 ns |  3.1% |        16.2% |      5.18× |
| typedintl (simple syntax)                 | 11.5M | 86.9 ns | 94.4 ns |  2.7% |         6.1% |      5.56× |
| typedintl (ICU, precompiled)              | 11.3M | 88.6 ns | 95.2 ns |  4.4% |         7.7% |      5.67× |
| Lingui (compiled catalogs)                | 3.41M |  294 ns |  296 ns |  6.2% |         6.1% |     18.79× |
| i18next + i18next-icu                     |  947K | 1.06 µs | 1.08 µs |  9.9% |        18.5% |     67.57× |
| typesafe-i18n                             |  924K | 1.08 µs | 1.15 µs | 12.1% |         3.1% |     69.28× |
| i18next                                   |  783K | 1.28 µs | 1.96 µs |  9.0% |        15.8% |     81.70× |
| use-intl (next-intl core)                 |  256K | 3.90 µs | 4.50 µs |  7.6% |        13.4% |    249.58× |
| @formatjs/intl (runtime parse)            |  181K | 5.51 µs | 5.92 µs |  4.8% |         8.2% |    352.69× |
| @formatjs/intl (`formatjs compile --ast`) |  172K | 5.81 µs | 5.92 µs |  3.5% |         4.0% |    371.65× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| rosetta (baseline)                        |  945K |  1.06 µs |  1.58 µs |  6.1% |         5.4% |      1.00× |
| typedintl (ICU, runtime parser)           |  855K |  1.17 µs |  1.33 µs |  8.9% |        33.5% |      1.10× |
| typedintl (ICU, precompiled)              |  835K |  1.20 µs |  1.33 µs |  7.2% |        18.6% |      1.13× |
| typesafe-i18n                             |  710K |  1.41 µs |  1.57 µs |  6.0% |         3.5% |      1.33× |
| typedintl (simple syntax)                 |  704K |  1.42 µs |  1.50 µs |  6.8% |        48.2% |      1.34× |
| Lingui (compiled catalogs)                |  453K |  2.21 µs |  2.44 µs | 10.9% |         5.6% |      2.08× |
| i18next + i18next-icu                     |  271K |  3.69 µs |  3.87 µs |  8.2% |         3.6% |      3.49× |
| use-intl (next-intl core)                 |  157K |  6.38 µs |  6.54 µs |  3.1% |         3.0% |      6.03× |
| i18next                                   |  129K |  7.78 µs |  8.06 µs |  3.5% |        10.2% |      7.35× |
| @formatjs/intl (runtime parse)            |  126K |  7.95 µs |  7.99 µs |  0.8% |         4.3% |      7.50× |
| @formatjs/intl (`formatjs compile --ast`) |  117K |  8.54 µs |  8.75 µs |  6.7% |         6.1% |      8.07× |
| Paraglide JS (compiled functions)         | 32.5K | 30.80 µs | 31.20 µs |  1.7% |         1.1% |     29.09× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 18.1M | 55.3 ns | 61.1 ns | 5.3% |         7.8% |      1.00× |
| typedintl (ICU, runtime parser)           | 9.99M |  100 ns |  102 ns | 4.0% |        14.3% |      1.81× |
| typedintl (ICU, precompiled)              | 9.00M |  111 ns |  117 ns | 3.3% |         5.3% |      2.01× |
| typedintl (simple syntax)                 | 2.86M |  349 ns |  608 ns | 6.0% |        25.4% |      6.32× |
| use-intl (next-intl core)                 |  263K | 3.81 µs | 3.92 µs | 5.6% |        27.4% |     68.87× |
| @formatjs/intl (runtime parse)            |  182K | 5.49 µs | 5.54 µs | 1.8% |         4.2% |     99.33× |
| @formatjs/intl (`formatjs compile --ast`) |  172K | 5.81 µs | 5.90 µs | 2.4% |         9.1% |    105.09× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1195.9M |  0.8 ns |  0.8 ns | 1.0% |         5.0% |      1.00× |
| typedintl (simple syntax)                 |   17.6M | 56.9 ns | 63.6 ns | 2.0% |         4.1% |     68.04× |
| Lingui (compiled catalogs)                |   16.4M | 60.9 ns | 67.9 ns | 2.3% |         7.0% |     72.86× |
| typedintl (ICU, precompiled)              |   16.3M | 61.3 ns | 67.0 ns | 3.0% |        23.2% |     73.28× |
| typedintl (ICU, runtime parser)           |   16.2M | 61.7 ns | 73.2 ns | 2.3% |         3.3% |     73.79× |
| typesafe-i18n                             |   15.5M | 64.5 ns | 70.3 ns | 2.9% |        10.5% |     77.11× |
| use-intl (next-intl core)                 |   9.62M |  104 ns |  155 ns | 4.8% |        13.4% |    124.35× |
| i18next + i18next-icu                     |    933K | 1.07 µs | 1.10 µs | 9.7% |         9.6% |   1282.13× |
| i18next                                   |    795K | 1.26 µs | 1.40 µs | 9.6% |        18.0% |   1504.22× |
| @formatjs/intl (runtime parse)            |    119K | 8.37 µs | 8.44 µs | 3.2% |         3.1% |  10008.46× |
| @formatjs/intl (`formatjs compile --ast`) |    118K | 8.46 µs | 8.53 µs | 3.7% |         6.3% |  10122.15× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 10.6M |  94.4 ns |   102 ns |  4.4% |        22.3% |      1.00× |
| typedintl (ICU, precompiled)              | 9.71M |   103 ns |   111 ns |  2.8% |         8.7% |      1.09× |
| typedintl (ICU, runtime parser)           | 9.67M |   103 ns |   112 ns |  3.2% |        11.2% |      1.10× |
| Paraglide JS (compiled functions)         | 9.13M |   110 ns |   112 ns |  3.6% |        24.5% |      1.16× |
| rosetta (baseline)                        | 6.71M |   149 ns |   157 ns |  4.8% |        11.9% |      1.58× |
| Lingui (compiled catalogs)                | 2.31M |   433 ns |   453 ns |  6.1% |        27.7% |      4.59× |
| @formatjs/intl (`formatjs compile --ast`) |  285K |  3.51 µs |  3.53 µs |  8.2% |         5.1% |     37.18× |
| i18next + i18next-icu                     |  274K |  3.65 µs |  3.83 µs |  7.3% |         3.5% |     38.71× |
| use-intl (next-intl core)                 |  273K |  3.67 µs |  4.66 µs | 18.7% |        84.7% |     38.86× |
| i18next                                   |  255K |  3.93 µs |  3.95 µs | 11.1% |         5.9% |     41.63× |
| typesafe-i18n                             |  127K |  7.90 µs |  8.03 µs |  1.9% |         2.2% |     83.67× |
| @formatjs/intl (runtime parse)            | 70.4K | 14.20 µs | 17.42 µs |  6.8% |         4.6% |    150.47× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 14.5M |  68.8 ns |  73.2 ns |  3.3% |         7.6% |      1.00× |
| rosetta (baseline)                        | 1.90M |   525 ns |   583 ns |  5.5% |        25.7% |      7.64× |
| Lingui (compiled catalogs)                | 1.24M |   805 ns |   816 ns |  6.9% |         3.7% |     11.70× |
| typedintl (simple syntax)                 |  868K |  1.15 µs |  1.17 µs |  8.7% |        14.0% |     16.75× |
| typedintl (ICU, precompiled)              |  370K |  2.70 µs |  3.60 µs | 14.3% |        33.7% |     39.27× |
| typedintl (ICU, runtime parser)           |  329K |  3.04 µs |  3.96 µs | 11.6% |        22.7% |     44.25× |
| use-intl (next-intl core)                 | 94.9K | 10.54 µs | 10.82 µs |  2.7% |        30.3% |    153.20× |
| @formatjs/intl (`formatjs compile --ast`) | 78.1K | 12.80 µs | 13.00 µs |  3.7% |        53.0% |    186.06× |
| i18next                                   | 69.4K | 14.40 µs | 15.72 µs | 10.8% |       163.1% |    209.37× |
| @formatjs/intl (runtime parse)            | 69.2K | 14.46 µs | 15.50 µs |  6.7% |        61.3% |    210.27× |
| i18next + i18next-icu                     | 25.4K | 39.38 µs | 45.26 µs | 17.6% |        23.3% |    572.54× |
| typesafe-i18n                             | 22.0K | 45.48 µs | 46.00 µs |  1.4% |         5.7% |    661.28× |

</details>

How each library does a scenario, where it is not a plain call:

- **typedintl (simple syntax)**: plural: `t.match` + `selectPlural` from `typedintl/intl` in app code (the simple syntax has no plural); select: `t.match` on a sub-object; num+date: values pre-formatted with `typedintl/intl` cached formatters.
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
| typedintl (simple syntax)                 |      7.4 kB |     3.3 kB |  3.0 kB |    38.0 kB |     6.8 kB |  4.7 kB |         3.5 kB |
| typedintl (ICU, runtime parser)           |     42.5 kB |    13.9 kB | 12.4 kB |    73.2 kB |    17.5 kB | 14.0 kB |         3.6 kB |
| typedintl (ICU, precompiled)              |     15.6 kB |     6.4 kB |  5.9 kB |    52.2 kB |    10.5 kB |  7.8 kB |         4.1 kB |
| i18next                                   |     51.3 kB |    16.6 kB | 15.0 kB |    82.8 kB |    20.4 kB | 16.7 kB |         3.8 kB |
| i18next + i18next-icu                     |     93.7 kB |    29.4 kB | 26.1 kB |   124.4 kB |    33.0 kB | 27.7 kB |         3.5 kB |
| @formatjs/intl (runtime parse)            |     46.3 kB |    13.4 kB | 12.0 kB |    77.0 kB |    17.1 kB | 13.6 kB |         3.6 kB |
| @formatjs/intl (`formatjs compile --ast`) |     20.0 kB |     6.1 kB |  5.5 kB |    67.7 kB |     9.9 kB |  7.3 kB |         3.8 kB |
| use-intl (next-intl core)                 |     47.1 kB |    14.8 kB | 13.2 kB |    77.8 kB |    18.5 kB | 14.8 kB |         3.7 kB |
| Lingui (compiled catalogs)                |      6.2 kB |     2.6 kB |  2.3 kB |    40.1 kB |     6.1 kB |  4.0 kB |         3.6 kB |
| Paraglide JS (compiled functions)         |     12.0 kB |     4.6 kB |  4.1 kB |    55.3 kB |     8.6 kB |  6.1 kB |         4.0 kB |
| typesafe-i18n                             |      2.4 kB |     1.3 kB |  1.2 kB |    32.2 kB |     4.6 kB |  2.8 kB |         3.3 kB |
| rosetta (baseline)                        |      1.7 kB | **0.9 kB** |  0.8 kB |    34.1 kB | **4.2 kB** |  2.4 kB |         3.3 kB |

### Memory (5,000 messages × 2 locales; lower is better)

Retained heap (`--expose-gc`, median of 3 processes) after importing the catalogs and creating the instance, and after formatting every message once in both locales (parse caches, compiled formatters).

| Library                                   | after load | after formatting all |
| ----------------------------------------- | ---------: | -------------------: |
| typedintl (simple syntax)                 |    2.3 MiB |              2.4 MiB |
| typedintl (ICU, runtime parser)           |    2.1 MiB |              7.6 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              6.1 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.3 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.5 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             19.8 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.3 MiB |             33.4 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                           | 10 keys | 2,000 keys |       Δ | typed approach                                                                                     |
| --------------------------------- | ------: | ---------: | ------: | -------------------------------------------------------------------------------------------------- |
| typedintl (simple syntax)         |  131 ms |     371 ms |  240 ms | `as const` catalog; keys and `{param}` names inferred                                              |
| typedintl (ICU, runtime parser)   |  130 ms |     495 ms |  365 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                    |
| i18next                           |  107 ms |    1209 ms | 1103 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                               |
| use-intl (next-intl core)         |  120 ms |     874 ms |  754 ms | `createTranslator` with typed `messages`; ICU args inferred                                        |
| @formatjs/intl (runtime parse)    |   94 ms |     485 ms |  391 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                  |
| typesafe-i18n                     |   93 ms |     182 ms |   89 ms | `typesafeI18nObject` (the generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions) |  100 ms |     434 ms |  333 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                           |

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
- **Each library as its docs recommend for a client app**, at the version pinned in [`package.json`](package.json): typedintl `createIntl` (simple syntax; ICU with the runtime parser; and ICU precompiled exactly as the build plugin emits it, `packCompiled` + `registerCompiled` with `typedintl/syntax/icu/precompiled`), i18next with synchronous init and bundled resources (and i18next-icu), `@formatjs/intl` `createIntl` with a shared `createIntlCache` (runtime parse, and `formatjs compile --ast` with the parser aliased to its `no-parser` build), use-intl `createTranslator`, Lingui `setupI18n` with catalogs from its compile API, Paraglide JS message functions from its compiler, typesafe-i18n `i18nObject`, and rosetta. How each library does each scenario is listed under the results.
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
