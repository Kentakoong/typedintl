# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
```

It writes [`results/latest.json`](results/latest.json) (every number, the machine, Node and library versions) and regenerates the tables below. The [Bench workflow](../.github/workflows/bench.yml) runs the same command on demand and uploads the results.

## Summary

Written by hand from the run below: a GitHub-hosted runner (2 vCPU) through the Bench workflow. Re-check it against the tables after a new run.

- **Where typedintl wins.**
  - It is the fastest at switching locale.
  - Messages with parameters (interpolation, plural, select, number/date, rich text) format 3.7–61× faster than in the libraries that interpret messages at runtime (i18next, @formatjs/intl, use-intl).
  - ICU precompiled is as fast as the ICU runtime parser at steady state (within 6%), is 30% faster at cold start, and ships 7.5 kB less gzip.
  - Typing 2,000 keys adds 0.36–0.58 s to `tsc` on this runner. That is 1.9–4.6× less than i18next and use-intl, which type keys and parameters to a similar depth.
- **Where typedintl loses.**
  - Compiled-function libraries are faster at steady state. Paraglide is 2–6× faster on interpolation, select and rich text, and 14–38× faster at cold start. formatjs's precompiled catalog returns plain strings about 2.5× faster.
  - typesafe-i18n and rosetta are faster on plurals. Rosetta's cell is app code with no message parsing.
  - Bundle size: the ICU runtime parser (13.7 kB gzip) is far larger than Lingui (2.6 kB), typesafe-i18n (1.3 kB) or rosetta (0.9 kB). The simple syntax (3.1 kB) and ICU precompiled (6.2 kB) close most of that gap.
  - Memory: after every message has been formatted once, ICU caches hold about 6–7.5 MiB for 10,000 messages, against 2.4 MiB for the simple syntax and 4.0 MiB for Lingui.
- **Stability.**
  - Two consecutive full runs on an Apple M4 Pro ranked every scenario the same way: no pair more than 10% apart traded places, and no cell's median moved more than 6%.
  - This runner's absolute numbers are about half the M4's. Its rankings match the M4's except where the precompiled ICU fix moved typedintl up, and except for one Lingui/rosetta swap on simple keys.
  - Before that fix, the precompiled path was 25–33% slower than the runtime parser.

## Results

<!-- bench:results:start -->

Last run: 2026-11-29 · INTEL(R) XEON(R) PLATINUM 8573C (2 cores, 8 GiB) · linux 7.0.0-1020-azure (x64) · Node v24.22.3 · typedintl `345c2d5` · 5 rounds · load average [2.5,0.64,0.22] → [2.72,2.1,1.15]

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

| Library                                   |    simple |    nested |   interp. |    plural |    select | num+date |      rich |   fallback |    switch | cold start |
| ----------------------------------------- | --------: | --------: | --------: | --------: | --------: | -------: | --------: | ---------: | --------: | ---------: |
| typedintl (simple syntax)                 |     22.1M |     6.62M |     3.04M |     1.25M |     2.51M |     510K |     1.64M |      10.7M | **6.28M** |       556K |
| typedintl (ICU, runtime parser)           |     18.8M |     6.56M |     4.96M |     1.11M |     6.36M |     638K |     5.19M |      9.51M |     5.39M |       201K |
| typedintl (ICU, precompiled)              |     19.0M |     6.50M |     4.84M |     1.09M |     5.97M |     629K |     5.13M |      9.44M |     5.56M |       262K |
| i18next                                   |      645K |      615K |      383K |      262K |      587K |    86.5K |       n/a |       537K |      171K |      42.7K |
| i18next + i18next-icu                     |      787K |      739K |      589K |      194K |      693K |     174K |       n/a |       647K |      194K |      29.6K |
| @formatjs/intl (runtime parse)            |      119K |      118K |      112K |     86.8K |      113K |    77.1K |      109K |      74.0K |     43.6K |      44.0K |
| @formatjs/intl (`formatjs compile --ast`) | **54.4M** | **51.4M** |      106K |     78.8K |      104K |    71.8K |      104K |      72.1K |      194K |      49.3K |
| use-intl (next-intl core)                 |     5.43M |     4.48M |      168K |      119K |      173K |     100K |      168K |      5.18M |      194K |      57.5K |
| Lingui (compiled catalogs)                |     7.58M |     7.46M |     3.05M |      271K |     1.71M |     323K |       n/a |      7.40M |     1.30M |       835K |
| Paraglide JS (compiled functions)         |     32.0M |     32.6M | **13.4M** |      987K | **36.1M** |    22.0K | **10.2M** | **682.1M** |     4.87M |  **7.55M** |
| typesafe-i18n                             |     7.94M |     1.01M |     3.69M |     1.83M |      626K |     520K |       n/a |      8.04M |     86.0K |      17.9K |
| rosetta (baseline)                        |     8.67M |     6.51M |     1.21M | **3.28M** |     27.2M | **672K** |       n/a |        n/a |     3.58M |      1.17M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 54.4M | 18.4 ns | 19.8 ns |  2.1% |         1.8% |      1.00× |
| Paraglide JS (compiled functions)         | 32.0M | 31.2 ns | 46.0 ns |  2.9% |        33.7% |      1.70× |
| typedintl (simple syntax)                 | 22.1M | 45.2 ns | 72.1 ns |  1.6% |         5.0% |      2.46× |
| typedintl (ICU, precompiled)              | 19.0M | 52.7 ns | 83.5 ns |  1.7% |         9.3% |      2.87× |
| typedintl (ICU, runtime parser)           | 18.8M | 53.1 ns | 84.3 ns |  1.7% |        13.4% |      2.89× |
| rosetta (baseline)                        | 8.67M |  115 ns |  190 ns |  4.5% |         6.8% |      6.28× |
| typesafe-i18n                             | 7.94M |  126 ns |  136 ns |  4.9% |         4.4% |      6.85× |
| Lingui (compiled catalogs)                | 7.58M |  132 ns |  208 ns |  3.5% |         2.4% |      7.18× |
| use-intl (next-intl core)                 | 5.43M |  184 ns |  195 ns |  9.2% |         3.0% |     10.03× |
| i18next + i18next-icu                     |  787K | 1.27 µs | 2.30 µs | 15.2% |        64.3% |     69.20× |
| i18next                                   |  645K | 1.55 µs | 2.29 µs | 18.7% |         4.4% |     84.44× |
| @formatjs/intl (runtime parse)            |  119K | 8.41 µs | 8.50 µs |  3.9% |         1.6% |    457.94× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 51.4M | 19.5 ns | 34.2 ns |  1.4% |         2.0% |      1.00× |
| Paraglide JS (compiled functions)         | 32.6M | 30.7 ns | 46.4 ns |  5.1% |        31.4% |      1.58× |
| Lingui (compiled catalogs)                | 7.46M |  134 ns |  155 ns |  3.7% |         1.1% |      6.89× |
| typedintl (simple syntax)                 | 6.62M |  151 ns |  292 ns |  5.2% |        14.5% |      7.76× |
| typedintl (ICU, runtime parser)           | 6.56M |  153 ns |  286 ns |  5.3% |         7.9% |      7.83× |
| rosetta (baseline)                        | 6.51M |  154 ns |  167 ns |  6.3% |         2.3% |      7.89× |
| typedintl (ICU, precompiled)              | 6.50M |  154 ns |  174 ns |  5.3% |        51.9% |      7.90× |
| use-intl (next-intl core)                 | 4.48M |  223 ns |  228 ns | 11.1% |         2.0% |     11.46× |
| typesafe-i18n                             | 1.01M |  988 ns | 1.86 µs | 10.8% |         4.0% |     50.75× |
| i18next + i18next-icu                     |  739K | 1.35 µs | 2.39 µs | 15.7% |         8.7% |     69.48× |
| i18next                                   |  615K | 1.63 µs | 2.93 µs | 15.3% |         3.1% |     83.54× |
| @formatjs/intl (runtime parse)            |  118K | 8.44 µs | 8.54 µs |  2.1% |         1.6% |    433.75× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 13.4M | 74.4 ns | 95.6 ns |  2.3% |         6.8% |      1.00× |
| typedintl (ICU, runtime parser)           | 4.96M |  202 ns |  383 ns |  5.0% |         6.1% |      2.71× |
| typedintl (ICU, precompiled)              | 4.84M |  206 ns |  216 ns |  5.9% |         7.5% |      2.78× |
| typesafe-i18n                             | 3.69M |  271 ns |  287 ns |  7.4% |         4.9% |      3.65× |
| Lingui (compiled catalogs)                | 3.05M |  328 ns |  371 ns |  6.9% |         3.3% |      4.41× |
| typedintl (simple syntax)                 | 3.04M |  329 ns |  523 ns |  4.9% |         5.6% |      4.43× |
| rosetta (baseline)                        | 1.21M |  826 ns |  860 ns |  9.8% |         0.6% |     11.11× |
| i18next + i18next-icu                     |  589K | 1.70 µs | 2.57 µs | 21.1% |         2.1% |     22.83× |
| i18next                                   |  383K | 2.61 µs | 4.60 µs | 17.3% |         0.7% |     35.14× |
| use-intl (next-intl core)                 |  168K | 5.96 µs | 5.99 µs |  5.3% |         0.7% |     80.08× |
| @formatjs/intl (runtime parse)            |  112K | 8.97 µs | 9.12 µs |  3.0% |         1.3% |    120.60× |
| @formatjs/intl (`formatjs compile --ast`) |  106K | 9.48 µs | 9.54 µs |  1.1% |         1.2% |    127.45× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| rosetta (baseline)                        | 3.28M |   305 ns |   578 ns |  6.2% |         4.3% |      1.00× |
| typesafe-i18n                             | 1.83M |   547 ns |  1.06 µs |  7.7% |         1.9% |      1.80× |
| typedintl (simple syntax)                 | 1.25M |   802 ns |  1.52 µs | 10.2% |         8.1% |      2.63× |
| typedintl (ICU, runtime parser)           | 1.11M |   901 ns |  1.55 µs | 13.5% |         2.9% |      2.96× |
| typedintl (ICU, precompiled)              | 1.09M |   919 ns |  1.16 µs | 12.4% |         8.9% |      3.02× |
| Paraglide JS (compiled functions)         |  987K |  1.01 µs |  1.91 µs | 10.4% |       103.6% |      3.33× |
| Lingui (compiled catalogs)                |  271K |  3.69 µs |  3.86 µs | 16.3% |         1.8% |     12.12× |
| i18next                                   |  262K |  3.81 µs |  4.04 µs | 16.8% |        90.7% |     12.53× |
| i18next + i18next-icu                     |  194K |  5.17 µs |  5.58 µs | 10.1% |         7.7% |     16.96× |
| use-intl (next-intl core)                 |  119K |  8.41 µs |  8.47 µs |  2.7% |         2.5% |     27.61× |
| @formatjs/intl (runtime parse)            | 86.8K | 11.52 µs | 11.56 µs |  1.1% |         1.7% |     37.82× |
| @formatjs/intl (`formatjs compile --ast`) | 78.8K | 12.69 µs | 12.76 µs |  1.3% |         1.0% |     41.67× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 36.1M | 27.7 ns | 46.5 ns |  3.1% |        14.2% |      1.00× |
| rosetta (baseline)                        | 27.2M | 36.8 ns | 40.4 ns |  5.3% |         2.9% |      1.33× |
| typedintl (ICU, runtime parser)           | 6.36M |  157 ns |  291 ns |  4.4% |         3.7% |      5.66× |
| typedintl (ICU, precompiled)              | 5.97M |  168 ns |  313 ns |  4.9% |         3.4% |      6.04× |
| typedintl (simple syntax)                 | 2.51M |  399 ns |  709 ns |  6.4% |        20.4% |     14.38× |
| Lingui (compiled catalogs)                | 1.71M |  584 ns |  612 ns | 11.1% |         3.2% |     21.05× |
| i18next + i18next-icu                     |  693K | 1.44 µs | 1.65 µs | 21.7% |        14.5% |     52.03× |
| typesafe-i18n                             |  626K | 1.60 µs | 1.99 µs | 17.4% |         1.9% |     57.58× |
| i18next                                   |  587K | 1.70 µs | 3.02 µs | 16.3% |         9.8% |     61.37× |
| use-intl (next-intl core)                 |  173K | 5.79 µs | 5.85 µs |  5.1% |         2.5% |    208.57× |
| @formatjs/intl (runtime parse)            |  113K | 8.83 µs | 8.92 µs |  1.1% |         3.9% |    318.49× |
| @formatjs/intl (`formatjs compile --ast`) |  104K | 9.64 µs | 9.73 µs |  0.9% |         5.3% |    347.48× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| rosetta (baseline)                        |  672K |  1.49 µs |  2.52 µs | 10.1% |         3.8% |      1.00× |
| typedintl (ICU, runtime parser)           |  638K |  1.57 µs |  2.33 µs | 10.5% |         4.6% |      1.05× |
| typedintl (ICU, precompiled)              |  629K |  1.59 µs |  2.09 µs | 12.0% |         6.8% |      1.07× |
| typesafe-i18n                             |  520K |  1.92 µs |  2.16 µs | 12.6% |         4.0% |      1.29× |
| typedintl (simple syntax)                 |  510K |  1.96 µs |  2.50 µs | 11.5% |         3.0% |      1.32× |
| Lingui (compiled catalogs)                |  323K |  3.10 µs |  3.32 µs | 13.8% |         1.4% |      2.08× |
| i18next + i18next-icu                     |  174K |  5.76 µs |  6.36 µs | 10.9% |         9.0% |      3.87× |
| use-intl (next-intl core)                 |  100K |  9.98 µs | 10.49 µs |  3.2% |         1.6% |      6.71× |
| i18next                                   | 86.5K | 11.55 µs | 11.83 µs |  3.7% |         4.1% |      7.77× |
| @formatjs/intl (runtime parse)            | 77.1K | 12.97 µs | 13.07 µs |  1.0% |         2.6% |      8.72× |
| @formatjs/intl (`formatjs compile --ast`) | 71.8K | 13.94 µs | 14.11 µs |  1.0% |         1.2% |      9.37× |
| Paraglide JS (compiled functions)         | 22.0K | 45.39 µs | 46.07 µs |  1.0% |         1.7% |     30.51× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 10.2M | 98.0 ns |  103 ns | 6.0% |        71.9% |      1.00× |
| typedintl (ICU, runtime parser)           | 5.19M |  193 ns |  366 ns | 5.0% |         3.7% |      1.97× |
| typedintl (ICU, precompiled)              | 5.13M |  195 ns |  236 ns | 6.3% |         5.1% |      1.99× |
| typedintl (simple syntax)                 | 1.64M |  609 ns | 1.11 µs | 7.8% |         0.8% |      6.21× |
| use-intl (next-intl core)                 |  168K | 5.97 µs | 6.06 µs | 4.9% |         3.7% |     60.86× |
| @formatjs/intl (runtime parse)            |  109K | 9.14 µs | 9.19 µs | 1.1% |         1.0% |     93.29× |
| @formatjs/intl (`formatjs compile --ast`) |  104K | 9.61 µs | 9.69 µs | 1.5% |         1.2% |     98.02× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 682.1M |   1.5 ns |   1.5 ns |  1.3% |         3.6% |      1.00× |
| typedintl (simple syntax)                 |  10.7M |  93.9 ns |   166 ns |  3.3% |        13.3% |     64.02× |
| typedintl (ICU, runtime parser)           |  9.51M |   105 ns |   166 ns |  3.6% |        10.0% |     71.74× |
| typedintl (ICU, precompiled)              |  9.44M |   106 ns |   188 ns |  3.0% |         9.2% |     72.28× |
| typesafe-i18n                             |  8.04M |   124 ns |   152 ns |  4.6% |         7.0% |     84.79× |
| Lingui (compiled catalogs)                |  7.40M |   135 ns |   219 ns |  4.6% |         2.2% |     92.22× |
| use-intl (next-intl core)                 |  5.18M |   193 ns |   201 ns |  9.4% |         3.0% |    131.72× |
| i18next + i18next-icu                     |   647K |  1.55 µs |  2.43 µs | 17.6% |         1.1% |   1054.26× |
| i18next                                   |   537K |  1.86 µs |  3.42 µs | 16.2% |         7.2% |   1270.59× |
| @formatjs/intl (runtime parse)            |  74.0K | 13.52 µs | 13.59 µs |  1.9% |         1.1% |   9220.86× |
| @formatjs/intl (`formatjs compile --ast`) |  72.1K | 13.87 µs | 14.09 µs |  2.1% |         0.5% |   9461.95× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 6.28M |   159 ns |   180 ns |  5.2% |         8.9% |      1.00× |
| typedintl (ICU, precompiled)              | 5.56M |   180 ns |   224 ns |  5.7% |        13.0% |      1.13× |
| typedintl (ICU, runtime parser)           | 5.39M |   186 ns |   331 ns |  4.6% |         3.3% |      1.17× |
| Paraglide JS (compiled functions)         | 4.87M |   205 ns |   377 ns |  5.8% |         6.2% |      1.29× |
| rosetta (baseline)                        | 3.58M |   279 ns |   297 ns |  6.5% |         2.4% |      1.75× |
| Lingui (compiled catalogs)                | 1.30M |   771 ns |  1.05 µs |  9.0% |         8.3% |      4.85× |
| use-intl (next-intl core)                 |  194K |  5.14 µs |  7.54 µs | 26.2% |        84.7% |     32.32× |
| i18next + i18next-icu                     |  194K |  5.15 µs |  5.26 µs | 12.3% |         3.8% |     32.34× |
| @formatjs/intl (`formatjs compile --ast`) |  194K |  5.16 µs |  5.28 µs | 10.0% |         1.8% |     32.41× |
| i18next                                   |  171K |  5.86 µs |  6.06 µs | 10.2% |         1.9% |     36.80× |
| typesafe-i18n                             | 86.0K | 11.63 µs | 11.84 µs |  2.1% |         3.6% |     73.10× |
| @formatjs/intl (runtime parse)            | 43.6K | 22.93 µs | 23.14 µs |  0.8% |         1.0% |    144.04× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 7.55M |   132 ns |   233 ns |  4.8% |         8.4% |      1.00× |
| rosetta (baseline)                        | 1.17M |   855 ns |  1.58 µs |  8.8% |         1.0% |      6.46× |
| Lingui (compiled catalogs)                |  835K |  1.20 µs |  2.27 µs | 11.9% |         3.1% |      9.04× |
| typedintl (simple syntax)                 |  556K |  1.80 µs |  2.01 µs | 16.9% |         2.3% |     13.59× |
| typedintl (ICU, precompiled)              |  262K |  3.82 µs |  4.68 µs | 10.9% |         3.8% |     28.82× |
| typedintl (ICU, runtime parser)           |  201K |  4.97 µs |  5.50 µs | 12.0% |         6.5% |     37.50× |
| use-intl (next-intl core)                 | 57.5K | 17.39 µs | 17.91 µs |  5.2% |        58.4% |    131.30× |
| @formatjs/intl (`formatjs compile --ast`) | 49.3K | 20.30 µs | 20.55 µs |  2.8% |        24.1% |    153.33× |
| @formatjs/intl (runtime parse)            | 44.0K | 22.75 µs | 22.94 µs |  5.2% |        35.7% |    171.78× |
| i18next                                   | 42.7K | 23.40 µs | 24.03 µs | 15.0% |        91.3% |    176.73× |
| i18next + i18next-icu                     | 29.6K | 33.81 µs | 55.96 µs | 13.9% |        75.9% |    255.34× |
| typesafe-i18n                             | 17.9K | 55.90 µs | 86.95 µs |  5.2% |        19.2% |    422.12× |

</details>

How each library does a scenario, where it is not a plain call:

- **typedintl (simple syntax)**: plural: `t.match` + `Intl.PluralRules` in app code (the simple syntax has no plural); select: `t.match` on a sub-object; num+date: values pre-formatted with `typedintl/intl` cached formatters.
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
| typedintl (simple syntax)                 |      6.8 kB |     3.1 kB |  2.8 kB |    37.4 kB |     6.6 kB |  4.5 kB |         3.5 kB |
| typedintl (ICU, runtime parser)           |     42.0 kB |    13.7 kB | 12.2 kB |    72.7 kB |    17.3 kB | 13.9 kB |         3.6 kB |
| typedintl (ICU, precompiled)              |     15.1 kB |     6.2 kB |  5.7 kB |    51.7 kB |    10.3 kB |  7.6 kB |         4.1 kB |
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
| typedintl (ICU, runtime parser)           |    2.1 MiB |              7.5 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              6.1 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.3 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.5 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             19.8 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.4 MiB |             33.4 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.1 MiB |
| rosetta (baseline)                        |    2.3 MiB |              2.8 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                           | 10 keys | 2,000 keys |       Δ | typed approach                                                                                     |
| --------------------------------- | ------: | ---------: | ------: | -------------------------------------------------------------------------------------------------- |
| typedintl (simple syntax)         |  125 ms |     487 ms |  363 ms | `as const` catalog; keys and `{param}` names inferred                                              |
| typedintl (ICU, runtime parser)   |  123 ms |     703 ms |  580 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                    |
| i18next                           |  135 ms |    1815 ms | 1681 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                               |
| use-intl (next-intl core)         |  147 ms |    1242 ms | 1095 ms | `createTranslator` with typed `messages`; ICU args inferred                                        |
| @formatjs/intl (runtime parse)    |  114 ms |     615 ms |  501 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                  |
| typesafe-i18n                     |  111 ms |     229 ms |  118 ms | `typesafeI18nObject` (the generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions) |  118 ms |     550 ms |  432 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                           |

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
