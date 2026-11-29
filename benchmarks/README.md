# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
```

It writes [`results/latest.json`](results/latest.json) (every number, the machine, Node and library versions) and regenerates the tables below. The [Bench workflow](../.github/workflows/bench.yml) runs the same command on demand and uploads the results.

## Summary

Written by hand from the 2026-11-29 run below; re-check it against the tables after a new run.

- **Where typedintl wins.**
  - It is the fastest at switching locale.
  - Messages with parameters (interpolation, plural, select, number/date, rich text) format 3–75× faster than in the libraries that interpret messages at runtime (i18next, @formatjs/intl, use-intl).
  - Typing 2,000 keys adds 0.17–0.26 s to `tsc`. That is 2.3–3.7× less than i18next and use-intl, which type keys and parameters to a similar depth.
- **Where typedintl loses.**
  - Compiled-function libraries are faster at steady state. Paraglide is 1.7–5× faster on interpolation, select and rich text, and 11–29× faster at cold start. formatjs's precompiled catalog returns plain strings about 2× faster.
  - typesafe-i18n and rosetta are faster on plurals. Rosetta's cell is app code with no message parsing.
  - The ICU precompiled path is 25–33% slower than the ICU runtime parser on interpolation, select and rich text, even though it ships 7.5 kB less gzip. Both runs show it.
  - Bundle size: the ICU runtime parser (13.7 kB gzip) is far larger than Lingui (2.6 kB), typesafe-i18n (1.3 kB) or rosetta (0.9 kB). The simple syntax (3.1 kB) and ICU precompiled (6.2 kB) close most of that gap.
  - Memory: after every message has been formatted once, ICU caches hold about 6–7.5 MiB for 10,000 messages, against 2.4 MiB for the simple syntax and 4.0 MiB for Lingui.
- **Stability.** Two consecutive full runs on the same machine ranked every scenario the same way: no pair more than 10% apart traded places. No cell's median moved more than 6% between runs, and memory was identical.

## Results

<!-- bench:results:start -->

Last run: 2026-11-29 · Apple M4 Pro (14 cores, 48 GiB) · darwin 27.2.0 (arm64) · Node v24.22.0 · typedintl `21b4213` · 5 rounds · load average [7.2,8.96,9.6] → [5.27,6.16,7.97]

Versions: `typedintl@0.0.0`, `i18next@27.2.10`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.1`, `use-intl@4.15.1`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.2.2`, `@inlang/plugin-message-format@4.6.2`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`.

### Runtime (operations per second, higher is better)

Best per-round median of each cell, as calls per second. **Bold** is the fastest in the column; `n/a` means the library has no such feature (reasons below); `✗` would mean the output check failed and the cell was excluded.

| Library                                   |    simple |    nested |   interp. |    plural |    select |  num+date |      rich |    fallback |    switch | cold start |
| ----------------------------------------- | --------: | --------: | --------: | --------: | --------: | --------: | --------: | ----------: | --------: | ---------: |
| typedintl (simple syntax)                 |     41.5M |     13.2M |     6.83M |     2.72M |     5.92M |     1.14M |     3.66M |       20.5M | **11.5M** |      1.56M |
| typedintl (ICU, runtime parser)           |     38.3M |     12.8M |     10.7M |     2.21M |     14.6M |     1.39M |     11.5M |       19.0M |     10.9M |       603K |
| typedintl (ICU, precompiled)              |     39.7M |     12.5M |     7.45M |     2.07M |     9.78M |     1.32M |     8.55M |       18.6M |     11.0M |       777K |
| i18next                                   |     1.69M |     1.59M |     1.05M |      632K |     1.55M |      188K |       n/a |       1.44M |      451K |      66.4K |
| i18next + i18next-icu                     |     2.02M |     1.86M |     1.51M |      478K |     1.81M |      423K |       n/a |       1.61M |      492K |      63.0K |
| @formatjs/intl (runtime parse)            |      219K |      218K |      208K |      166K |      207K |      149K |      208K |        101K |     86.5K |      90.4K |
| @formatjs/intl (`formatjs compile --ast`) | **87.0M** | **83.7M** |      194K |      153K |      192K |      137K |      195K |        101K |      467K |      99.1K |
| use-intl (next-intl core)                 |     11.1M |     9.52M |      313K |      232K |      315K |      198K |      310K |       10.9M |     1.10M |       120K |
| Lingui (compiled catalogs)                |     18.0M |     17.2M |     7.29M |      687K |     4.29M |      765K |       n/a |       16.9M |     2.30M |      1.73M |
| Paraglide JS (compiled functions)         |     71.7M |     71.5M | **36.0M** |     2.15M | **68.3M** |     46.4K | **19.6M** | **1404.2M** |     10.4M |  **17.5M** |
| typesafe-i18n                             |     17.5M |     2.53M |     8.43M |     3.91M |     1.61M |     1.18M |       n/a |       17.5M |      215K |      32.0K |
| rosetta (baseline)                        |     17.6M |     13.1M |     3.10M | **6.45M** |     51.5M | **1.51M** |       n/a |         n/a |     8.02M |      2.92M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 87.0M | 11.5 ns | 12.0 ns | 0.2% |         2.4% |      1.00× |
| Paraglide JS (compiled functions)         | 71.7M | 13.9 ns | 14.3 ns | 0.4% |        14.4% |      1.21× |
| typedintl (simple syntax)                 | 41.5M | 24.1 ns | 26.5 ns | 0.4% |         9.7% |      2.10× |
| typedintl (ICU, precompiled)              | 39.7M | 25.2 ns | 25.7 ns | 0.2% |        12.8% |      2.19× |
| typedintl (ICU, runtime parser)           | 38.3M | 26.1 ns | 27.2 ns | 0.2% |         3.8% |      2.27× |
| Lingui (compiled catalogs)                | 18.0M | 55.6 ns | 56.9 ns | 0.5% |         4.7% |      4.84× |
| rosetta (baseline)                        | 17.6M | 56.8 ns | 61.0 ns | 0.6% |         9.4% |      4.94× |
| typesafe-i18n                             | 17.5M | 57.2 ns | 61.0 ns | 0.4% |         4.9% |      4.98× |
| use-intl (next-intl core)                 | 11.1M | 90.0 ns | 93.3 ns | 0.6% |         3.0% |      7.83× |
| i18next + i18next-icu                     | 2.02M |  494 ns |  508 ns | 0.7% |         2.3% |     42.98× |
| i18next                                   | 1.69M |  593 ns |  607 ns | 1.0% |         4.2% |     51.55× |
| @formatjs/intl (runtime parse)            |  219K | 4.56 µs | 4.59 µs | 0.5% |         1.8% |    396.87× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 83.7M | 12.0 ns | 12.4 ns | 0.2% |         2.3% |      1.00× |
| Paraglide JS (compiled functions)         | 71.5M | 14.0 ns | 14.6 ns | 0.4% |        11.9% |      1.17× |
| Lingui (compiled catalogs)                | 17.2M | 58.0 ns | 60.2 ns | 0.5% |         2.9% |      4.85× |
| typedintl (simple syntax)                 | 13.2M | 75.6 ns | 79.0 ns | 0.5% |         9.1% |      6.33× |
| rosetta (baseline)                        | 13.1M | 76.6 ns | 80.0 ns | 0.4% |         3.5% |      6.41× |
| typedintl (ICU, runtime parser)           | 12.8M | 78.3 ns | 80.8 ns | 0.3% |         3.3% |      6.55× |
| typedintl (ICU, precompiled)              | 12.5M | 79.9 ns | 85.9 ns | 0.5% |         3.4% |      6.68× |
| use-intl (next-intl core)                 | 9.52M |  105 ns |  108 ns | 0.5% |        11.7% |      8.79× |
| typesafe-i18n                             | 2.53M |  395 ns |  402 ns | 0.6% |         6.7% |     33.04× |
| i18next + i18next-icu                     | 1.86M |  538 ns |  551 ns | 0.9% |         6.8% |     44.98× |
| i18next                                   | 1.59M |  628 ns |  641 ns | 0.8% |         4.3% |     52.56× |
| @formatjs/intl (runtime parse)            |  218K | 4.58 µs | 4.62 µs | 1.1% |         4.5% |    383.32× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 36.0M | 27.8 ns | 29.0 ns | 0.4% |        11.8% |      1.00× |
| typedintl (ICU, runtime parser)           | 10.7M | 93.1 ns | 97.0 ns | 0.4% |         9.1% |      3.35× |
| typesafe-i18n                             | 8.43M |  119 ns |  124 ns | 0.6% |         6.6% |      4.27× |
| typedintl (ICU, precompiled)              | 7.45M |  134 ns |  145 ns | 0.8% |        13.0% |      4.83× |
| Lingui (compiled catalogs)                | 7.29M |  137 ns |  141 ns | 0.5% |         4.1% |      4.94× |
| typedintl (simple syntax)                 | 6.83M |  147 ns |  154 ns | 0.6% |         3.4% |      5.27× |
| rosetta (baseline)                        | 3.10M |  323 ns |  333 ns | 0.5% |         5.0% |     11.62× |
| i18next + i18next-icu                     | 1.51M |  662 ns |  687 ns | 1.3% |         4.8% |     23.84× |
| i18next                                   | 1.05M |  955 ns |  970 ns | 1.0% |         8.3% |     34.37× |
| use-intl (next-intl core)                 |  313K | 3.20 µs | 3.25 µs | 0.8% |         2.5% |    115.14× |
| @formatjs/intl (runtime parse)            |  208K | 4.81 µs | 4.83 µs | 0.3% |         4.9% |    173.07× |
| @formatjs/intl (`formatjs compile --ast`) |  194K | 5.16 µs | 5.21 µs | 0.7% |         6.2% |    185.49× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        | 6.45M |  155 ns |  162 ns | 0.6% |        18.4% |      1.00× |
| typesafe-i18n                             | 3.91M |  256 ns |  262 ns | 0.5% |         7.7% |      1.65× |
| typedintl (simple syntax)                 | 2.72M |  368 ns |  375 ns | 0.4% |         7.7% |      2.37× |
| typedintl (ICU, runtime parser)           | 2.21M |  453 ns |  462 ns | 0.4% |         6.1% |      2.92× |
| Paraglide JS (compiled functions)         | 2.15M |  466 ns |  478 ns | 0.7% |        21.7% |      3.00× |
| typedintl (ICU, precompiled)              | 2.07M |  483 ns |  496 ns | 0.6% |         5.0% |      3.11× |
| Lingui (compiled catalogs)                |  687K | 1.46 µs | 1.52 µs | 1.6% |         6.6% |      9.39× |
| i18next                                   |  632K | 1.58 µs | 1.61 µs | 0.8% |         7.5% |     10.20× |
| i18next + i18next-icu                     |  478K | 2.09 µs | 2.12 µs | 0.7% |         7.4% |     13.49× |
| use-intl (next-intl core)                 |  232K | 4.31 µs | 4.34 µs | 0.5% |         8.1% |     27.80× |
| @formatjs/intl (runtime parse)            |  166K | 6.01 µs | 6.15 µs | 0.9% |         3.5% |     38.78× |
| @formatjs/intl (`formatjs compile --ast`) |  153K | 6.52 µs | 6.55 µs | 0.4% |         2.4% |     42.05× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 68.3M | 14.6 ns | 15.9 ns | 0.4% |        12.1% |      1.00× |
| rosetta (baseline)                        | 51.5M | 19.4 ns | 20.1 ns | 0.3% |         4.0% |      1.33× |
| typedintl (ICU, runtime parser)           | 14.6M | 68.3 ns | 72.0 ns | 0.5% |         4.6% |      4.67× |
| typedintl (ICU, precompiled)              | 9.78M |  102 ns |  106 ns | 0.4% |        10.9% |      6.98× |
| typedintl (simple syntax)                 | 5.92M |  169 ns |  173 ns | 0.4% |         4.2% |     11.55× |
| Lingui (compiled catalogs)                | 4.29M |  233 ns |  244 ns | 1.2% |         5.9% |     15.93× |
| i18next + i18next-icu                     | 1.81M |  552 ns |  562 ns | 0.5% |         3.9% |     37.69× |
| typesafe-i18n                             | 1.61M |  620 ns |  632 ns | 0.4% |         3.1% |     42.35× |
| i18next                                   | 1.55M |  644 ns |  655 ns | 1.0% |         9.0% |     43.96× |
| use-intl (next-intl core)                 |  315K | 3.18 µs | 3.22 µs | 1.2% |         6.2% |    217.04× |
| @formatjs/intl (runtime parse)            |  207K | 4.82 µs | 4.86 µs | 0.7% |         5.3% |    329.42× |
| @formatjs/intl (`formatjs compile --ast`) |  192K | 5.21 µs | 5.23 µs | 0.4% |         4.8% |    356.12× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| rosetta (baseline)                        | 1.51M |   662 ns |   674 ns | 0.5% |         8.1% |      1.00× |
| typedintl (ICU, runtime parser)           | 1.39M |   719 ns |   736 ns | 0.7% |         2.2% |      1.09× |
| typedintl (ICU, precompiled)              | 1.32M |   756 ns |   771 ns | 0.8% |         7.5% |      1.14× |
| typesafe-i18n                             | 1.18M |   849 ns |   871 ns | 1.3% |        11.5% |      1.28× |
| typedintl (simple syntax)                 | 1.14M |   877 ns |   890 ns | 0.8% |         3.5% |      1.33× |
| Lingui (compiled catalogs)                |  765K |  1.31 µs |  1.37 µs | 1.8% |         8.0% |      1.98× |
| i18next + i18next-icu                     |  423K |  2.36 µs |  2.39 µs | 1.3% |        13.1% |      3.57× |
| use-intl (next-intl core)                 |  198K |  5.06 µs |  5.12 µs | 1.1% |         5.1% |      7.64× |
| i18next                                   |  188K |  5.31 µs |  5.52 µs | 2.8% |         5.2% |      8.02× |
| @formatjs/intl (runtime parse)            |  149K |  6.73 µs |  6.77 µs | 0.5% |         3.6% |     10.17× |
| @formatjs/intl (`formatjs compile --ast`) |  137K |  7.31 µs |  7.58 µs | 1.7% |         2.5% |     11.05× |
| Paraglide JS (compiled functions)         | 46.4K | 21.53 µs | 22.19 µs | 1.0% |         1.4% |     32.54× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 19.6M | 50.9 ns | 54.8 ns | 0.4% |         3.6% |      1.00× |
| typedintl (ICU, runtime parser)           | 11.5M | 86.7 ns | 91.1 ns | 0.5% |         7.5% |      1.70× |
| typedintl (ICU, precompiled)              | 8.55M |  117 ns |  121 ns | 0.4% |         9.3% |      2.30× |
| typedintl (simple syntax)                 | 3.66M |  273 ns |  286 ns | 1.4% |         8.3% |      5.37× |
| use-intl (next-intl core)                 |  310K | 3.23 µs | 3.28 µs | 1.1% |         7.7% |     63.40× |
| @formatjs/intl (runtime parse)            |  208K | 4.81 µs | 4.84 µs | 0.6% |         3.4% |     94.35× |
| @formatjs/intl (`formatjs compile --ast`) |  195K | 5.13 µs | 5.18 µs | 0.6% |         3.3% |    100.80× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |   ops/s |  median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ------: | ------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 1404.2M |  0.7 ns |   0.7 ns | 0.2% |         5.7% |      1.00× |
| typedintl (simple syntax)                 |   20.5M | 48.9 ns |  51.7 ns | 0.4% |        10.1% |     68.62× |
| typedintl (ICU, runtime parser)           |   19.0M | 52.6 ns |  55.3 ns | 0.4% |         2.8% |     73.81× |
| typedintl (ICU, precompiled)              |   18.6M | 53.9 ns |  56.3 ns | 0.4% |         5.6% |     75.69× |
| typesafe-i18n                             |   17.5M | 57.2 ns |  61.2 ns | 0.5% |         7.3% |     80.32× |
| Lingui (compiled catalogs)                |   16.9M | 59.3 ns |  61.9 ns | 0.6% |         6.5% |     83.26× |
| use-intl (next-intl core)                 |   10.9M | 91.6 ns |  94.2 ns | 0.6% |         8.5% |    128.57× |
| i18next + i18next-icu                     |   1.61M |  620 ns |   633 ns | 1.1% |         9.5% |    870.40× |
| i18next                                   |   1.44M |  695 ns |   704 ns | 0.7% |         8.4% |    975.75× |
| @formatjs/intl (`formatjs compile --ast`) |    101K | 9.88 µs | 10.00 µs | 1.1% |         3.5% |  13866.96× |
| @formatjs/intl (runtime parse)            |    101K | 9.93 µs | 10.12 µs | 1.3% |         4.2% |  13950.29× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 11.5M |  86.9 ns |  91.2 ns | 0.6% |         6.4% |      1.00× |
| typedintl (ICU, precompiled)              | 11.0M |  90.7 ns |  94.6 ns | 0.4% |         6.2% |      1.04× |
| typedintl (ICU, runtime parser)           | 10.9M |  91.9 ns |  95.9 ns | 0.5% |         3.5% |      1.06× |
| Paraglide JS (compiled functions)         | 10.4M |  96.2 ns |  98.4 ns | 0.6% |         6.5% |      1.11× |
| rosetta (baseline)                        | 8.02M |   125 ns |   129 ns | 0.4% |         8.5% |      1.43× |
| Lingui (compiled catalogs)                | 2.30M |   435 ns |   445 ns | 0.5% |         4.9% |      5.00× |
| use-intl (next-intl core)                 | 1.10M |   912 ns |  1.02 µs | 7.2% |        10.6% |     10.50× |
| i18next + i18next-icu                     |  492K |  2.03 µs |  2.05 µs | 1.4% |         6.0% |     23.38× |
| @formatjs/intl (`formatjs compile --ast`) |  467K |  2.14 µs |  2.17 µs | 1.3% |         6.0% |     24.65× |
| i18next                                   |  451K |  2.22 µs |  2.25 µs | 1.8% |         4.3% |     25.54× |
| typesafe-i18n                             |  215K |  4.66 µs |  4.75 µs | 1.0% |         7.5% |     53.62× |
| @formatjs/intl (runtime parse)            | 86.5K | 11.56 µs | 11.72 µs | 1.1% |         8.0% |    133.01× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 17.5M |  57.3 ns |  61.2 ns | 0.4% |         3.8% |      1.00× |
| rosetta (baseline)                        | 2.92M |   343 ns |   353 ns | 0.7% |         7.2% |      5.98× |
| Lingui (compiled catalogs)                | 1.73M |   578 ns |   592 ns | 0.5% |         5.7% |     10.08× |
| typedintl (simple syntax)                 | 1.56M |   640 ns |   648 ns | 0.5% |         6.6% |     11.16× |
| typedintl (ICU, precompiled)              |  777K |  1.29 µs |  1.44 µs | 2.8% |         7.4% |     22.47× |
| typedintl (ICU, runtime parser)           |  603K |  1.66 µs |  1.70 µs | 2.0% |         7.3% |     28.96× |
| use-intl (next-intl core)                 |  120K |  8.33 µs |  8.75 µs | 2.2% |         6.5% |    145.40× |
| @formatjs/intl (`formatjs compile --ast`) | 99.1K | 10.09 µs | 10.65 µs | 2.6% |         2.4% |    176.05× |
| @formatjs/intl (runtime parse)            | 90.4K | 11.06 µs | 11.67 µs | 2.7% |        12.5% |    192.99× |
| i18next                                   | 66.4K | 15.07 µs | 15.70 µs | 1.9% |         4.2% |    263.02× |
| i18next + i18next-icu                     | 63.0K | 15.88 µs | 18.06 µs | 6.5% |         5.8% |    277.10× |
| typesafe-i18n                             | 32.0K | 31.23 µs | 32.50 µs | 1.4% |         4.1% |    545.01× |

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
| typedintl (ICU, precompiled)              |     15.1 kB |     6.2 kB |  5.7 kB |    51.7 kB |    10.3 kB |  7.5 kB |         4.1 kB |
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
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.9 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.7 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             20.0 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.8 MiB |             33.8 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                           | 10 keys | 2,000 keys |      Δ | typed approach                                                                                     |
| --------------------------------- | ------: | ---------: | -----: | -------------------------------------------------------------------------------------------------- |
| typedintl (simple syntax)         |   69 ms |     241 ms | 172 ms | `as const` catalog; keys and `{param}` names inferred                                              |
| typedintl (ICU, runtime parser)   |   69 ms |     331 ms | 262 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                    |
| i18next                           |   72 ms |     714 ms | 642 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                               |
| use-intl (next-intl core)         |   71 ms |     674 ms | 603 ms | `createTranslator` with typed `messages`; ICU args inferred                                        |
| @formatjs/intl (runtime parse)    |   72 ms |     306 ms | 235 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                  |
| typesafe-i18n                     |   70 ms |     134 ms |  64 ms | `typesafeI18nObject` (the generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions) |   70 ms |     157 ms |  87 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                           |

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
