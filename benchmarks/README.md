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
  - It is the fastest at switching locale, and ICU plurals are the fastest plural cell (5.2M ops/s). The simple syntax with `t.match` + `selectPlural` runs plurals at 4.6M, against 1.7M for typesafe-i18n and 3.6M for rosetta.
  - Messages with parameters (interpolation, plural, select, number/date, rich text) format 2.7–64× faster than in the libraries that interpret messages at runtime (i18next, @formatjs/intl, use-intl).
  - ICU precompiled is about as fast as the ICU runtime parser at steady state (within 12%), is 15% faster at cold start, and ships 7.4 kB less gzip.
  - Typing 2,000 keys adds 0.34–0.56 s to `tsc` on this runner. That is 1.7–4.2× less than i18next and use-intl, which type keys and parameters to a similar depth, and the simple syntax costs less than Paraglide's generated JSDoc types or @formatjs/intl's id-only typing.
  - `messagesOf(t)` (`m.section.key(params)`) is the cheapest typedintl call style to type: 29% fewer type instantiations than `t("section.key", params)` on the same catalog (318k against 448k).
- **Where typedintl loses.**
  - Compiled-function libraries are faster at steady state. Paraglide is 1.8–5.5× faster on simple and nested keys, interpolation, select and rich text, and 16× faster at cold start. formatjs's precompiled catalog returns plain strings 2.3–7× faster. Lingui is 1.5× faster on nested keys and at cold start.
  - rosetta's select is 3.3× faster (app code, no message parsing). typesafe-i18n's interpolation is 9% faster than the simple syntax's (the ICU syntax is 35% faster than typesafe-i18n's).
  - Bundle size: the ICU runtime parser (13.9 kB gzip) is far larger than Lingui (2.6 kB), typesafe-i18n (1.3 kB) or rosetta (0.9 kB). The simple syntax (3.4 kB with `selectPlural`) and ICU precompiled (6.5 kB) close most of that gap.
  - `tsc`: typesafe-i18n adds 170 ms, about half of typedintl's cheapest row. Its row uses a flat catalog, because `typesafeI18nObject` types the parameters of top-level keys only, and it types each key once as a property instead of inferring a call's key and parameters (76k instantiations). Every typed row is checked to reject an unknown key and a call missing a required parameter.
  - Memory: after every message has been formatted once, ICU caches hold about 6–7.6 MiB for 10,000 messages, against 2.4 MiB for the simple syntax and 4.0 MiB for Lingui.
- **Stability.**
  - Two consecutive full runs on an Apple M4 Pro ranked every scenario the same way: no pair more than 10% apart traded places, and no cell's median moved more than 6%.
  - This runner's CPU (EPYC 9V74) ran every library about 30% slower than the previous committed run's (EPYC 9V45). Normalized against the other libraries in each run, typedintl's runtime cells are within 0.90–1.04× of that run. The `tsc` rows rose with the runner: on the same machine, `t()` type-checks these projects with the same instantiation count as before this change (448k simple, 591k ICU).

## Results

<!-- bench:results:start -->

Last run: 2026-11-29 · AMD EPYC 9V74 80-Core Processor (2 cores, 8 GiB) · linux 7.0.0-1020-azure (x64) · Node v24.22.3 · typedintl `2b2aed9` · 5 rounds · load average [2.41,0.7,0.24] → [2.03,1.68,0.95]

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
| typedintl (simple syntax)                 |     24.6M |     7.94M |     4.35M |     4.58M |     8.43M |     541K |     2.04M |      12.5M | **7.65M** |       626K |
| typedintl (ICU, runtime parser)           |     22.2M |     7.63M |     6.42M | **5.15M** |     8.70M |     651K |     6.65M |      11.4M |     6.79M |       245K |
| typedintl (ICU, precompiled)              |     22.1M |     7.78M |     5.68M |     4.92M |     7.89M |     647K |     6.20M |      11.4M |     6.90M |       282K |
| i18next                                   |      687K |      649K |      409K |      276K |      621K |    97.5K |       n/a |       578K |      190K |      50.8K |
| i18next + i18next-icu                     |      811K |      761K |      605K |      208K |      707K |     199K |       n/a |       684K |      209K |      34.4K |
| @formatjs/intl (runtime parse)            |      144K |      144K |      136K |      103K |      136K |    93.4K |      132K |      90.5K |     53.0K |      54.1K |
| @formatjs/intl (`formatjs compile --ast`) | **57.5M** | **55.6M** |      128K |     95.3K |      126K |    86.4K |      127K |      88.0K |      215K |      61.3K |
| use-intl (next-intl core)                 |     6.81M |     5.66M |      197K |      136K |      203K |     118K |      198K |      6.45M |      505K |      70.8K |
| Lingui (compiled catalogs)                |     12.0M |     11.6M |     4.48M |      292K |     2.44M |     337K |       n/a |      11.1M |     1.57M |       927K |
| Paraglide JS (compiled functions)         |     43.4M |     43.4M | **18.2M** |     1.02M | **42.1M** |    23.1K | **11.9M** | **914.9M** |     6.11M |  **9.79M** |
| typesafe-i18n                             |     9.79M |     1.05M |     4.74M |     1.74M |      704K |     542K |       n/a |      9.95M |      106K |      17.1K |
| rosetta (baseline)                        |     10.5M |     8.40M |     1.51M |     3.63M |     28.9M | **710K** |       n/a |        n/a |     4.53M |      1.45M |

<details><summary>Simple key</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 57.5M | 17.4 ns | 19.0 ns |  1.3% |         2.3% |      1.00× |
| Paraglide JS (compiled functions)         | 43.4M | 23.0 ns | 34.6 ns |  3.2% |        11.9% |      1.32× |
| typedintl (simple syntax)                 | 24.6M | 40.6 ns | 55.9 ns |  1.6% |         8.9% |      2.33× |
| typedintl (ICU, runtime parser)           | 22.2M | 45.0 ns | 52.8 ns |  2.4% |         7.7% |      2.59× |
| typedintl (ICU, precompiled)              | 22.1M | 45.2 ns | 48.4 ns |  1.8% |         7.2% |      2.60× |
| Lingui (compiled catalogs)                | 12.0M | 83.4 ns | 95.4 ns |  3.3% |         4.3% |      4.79× |
| rosetta (baseline)                        | 10.5M | 95.4 ns |  107 ns |  3.6% |        62.1% |      5.48× |
| typesafe-i18n                             | 9.79M |  102 ns |  109 ns |  4.0% |         3.5% |      5.87× |
| use-intl (next-intl core)                 | 6.81M |  147 ns |  149 ns |  7.1% |         3.5% |      8.44× |
| i18next + i18next-icu                     |  811K | 1.23 µs | 1.27 µs | 12.2% |         3.3% |     70.89× |
| i18next                                   |  687K | 1.46 µs | 1.58 µs | 13.7% |         4.5% |     83.67× |
| @formatjs/intl (runtime parse)            |  144K | 6.97 µs | 7.01 µs |  2.6% |         1.9% |    400.34× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 55.6M | 18.0 ns | 19.6 ns |  1.2% |         0.9% |      1.00× |
| Paraglide JS (compiled functions)         | 43.4M | 23.0 ns | 34.7 ns |  1.7% |        20.4% |      1.28× |
| Lingui (compiled catalogs)                | 11.6M | 86.5 ns | 96.7 ns |  2.9% |         1.8% |      4.81× |
| rosetta (baseline)                        | 8.40M |  119 ns |  132 ns |  3.3% |         3.9% |      6.61× |
| typedintl (simple syntax)                 | 7.94M |  126 ns |  141 ns |  3.9% |         2.9% |      7.00× |
| typedintl (ICU, precompiled)              | 7.78M |  129 ns |  132 ns |  3.7% |         8.4% |      7.15× |
| typedintl (ICU, runtime parser)           | 7.63M |  131 ns |  142 ns |  4.2% |         3.1% |      7.29× |
| use-intl (next-intl core)                 | 5.66M |  177 ns |  178 ns |  6.6% |         7.2% |      9.82× |
| typesafe-i18n                             | 1.05M |  950 ns | 1.09 µs |  6.8% |         3.5% |     52.79× |
| i18next + i18next-icu                     |  761K | 1.31 µs | 1.45 µs | 14.1% |         2.3% |     73.01× |
| i18next                                   |  649K | 1.54 µs | 2.13 µs | 12.8% |         1.6% |     85.69× |
| @formatjs/intl (runtime parse)            |  144K | 6.96 µs | 7.01 µs |  0.8% |         0.9% |    386.74× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 18.2M | 55.0 ns | 57.5 ns |  2.8% |         1.7% |      1.00× |
| typedintl (ICU, runtime parser)           | 6.42M |  156 ns |  167 ns |  3.9% |         9.4% |      2.83× |
| typedintl (ICU, precompiled)              | 5.68M |  176 ns |  180 ns |  4.3% |         5.3% |      3.20× |
| typesafe-i18n                             | 4.74M |  211 ns |  214 ns |  4.6% |         6.8% |      3.84× |
| Lingui (compiled catalogs)                | 4.48M |  223 ns |  235 ns |  4.8% |        14.1% |      4.06× |
| typedintl (simple syntax)                 | 4.35M |  230 ns |  235 ns |  4.4% |         2.3% |      4.19× |
| rosetta (baseline)                        | 1.51M |  661 ns |  800 ns |  7.0% |         3.3% |     12.03× |
| i18next + i18next-icu                     |  605K | 1.65 µs | 1.79 µs | 12.6% |         2.2% |     30.07× |
| i18next                                   |  409K | 2.44 µs | 2.59 µs | 14.6% |         2.0% |     44.42× |
| use-intl (next-intl core)                 |  197K | 5.07 µs | 5.13 µs |  3.3% |         1.2% |     92.24× |
| @formatjs/intl (runtime parse)            |  136K | 7.36 µs | 7.39 µs |  1.9% |         1.7% |    133.85× |
| @formatjs/intl (`formatjs compile --ast`) |  128K | 7.79 µs | 7.84 µs |  1.3% |         1.0% |    141.72× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           | 5.15M |   194 ns |   199 ns |  6.9% |         8.4% |      1.00× |
| typedintl (ICU, precompiled)              | 4.92M |   203 ns |   208 ns |  6.6% |        12.0% |      1.05× |
| typedintl (simple syntax)                 | 4.58M |   218 ns |   223 ns |  4.5% |         5.8% |      1.12× |
| rosetta (baseline)                        | 3.63M |   275 ns |   291 ns |  4.9% |         1.8% |      1.42× |
| typesafe-i18n                             | 1.74M |   574 ns |   595 ns |  5.7% |         2.6% |      2.96× |
| Paraglide JS (compiled functions)         | 1.02M |   980 ns |  1.00 µs |  7.0% |         2.6% |      5.04× |
| Lingui (compiled catalogs)                |  292K |  3.42 µs |  3.47 µs | 14.5% |         3.1% |     17.61× |
| i18next                                   |  276K |  3.62 µs |  3.90 µs | 11.2% |         2.7% |     18.63× |
| i18next + i18next-icu                     |  208K |  4.80 µs |  4.90 µs |  4.7% |         2.8% |     24.71× |
| use-intl (next-intl core)                 |  136K |  7.34 µs |  7.40 µs |  0.8% |         1.4% |     37.76× |
| @formatjs/intl (runtime parse)            |  103K |  9.68 µs |  9.72 µs |  1.7% |         1.2% |     49.83× |
| @formatjs/intl (`formatjs compile --ast`) | 95.3K | 10.50 µs | 10.54 µs |  1.8% |         1.2% |     54.03× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |  median |     p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 42.1M | 23.8 ns | 37.3 ns |  2.2% |        12.6% |      1.00× |
| rosetta (baseline)                        | 28.9M | 34.6 ns | 37.0 ns |  3.6% |         5.0% |      1.46× |
| typedintl (ICU, runtime parser)           | 8.70M |  115 ns |  127 ns |  3.5% |        17.4% |      4.84× |
| typedintl (simple syntax)                 | 8.43M |  119 ns |  130 ns |  3.1% |         4.4% |      4.99× |
| typedintl (ICU, precompiled)              | 7.89M |  127 ns |  137 ns |  3.9% |        10.1% |      5.33× |
| Lingui (compiled catalogs)                | 2.44M |  409 ns |  421 ns |  8.0% |        24.6% |     17.22× |
| i18next + i18next-icu                     |  707K | 1.41 µs | 1.63 µs | 12.7% |        25.3% |     59.48× |
| typesafe-i18n                             |  704K | 1.42 µs | 1.60 µs | 11.7% |         4.7% |     59.74× |
| i18next                                   |  621K | 1.61 µs | 1.75 µs | 14.6% |         4.3% |     67.69× |
| use-intl (next-intl core)                 |  203K | 4.92 µs | 4.94 µs |  3.2% |         4.2% |    207.14× |
| @formatjs/intl (runtime parse)            |  136K | 7.33 µs | 7.37 µs |  1.9% |         1.6% |    308.27× |
| @formatjs/intl (`formatjs compile --ast`) |  126K | 7.95 µs | 8.03 µs |  0.8% |         0.6% |    334.24× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| rosetta (baseline)                        |  710K |  1.41 µs |  1.66 µs |  9.2% |         1.8% |      1.00× |
| typedintl (ICU, runtime parser)           |  651K |  1.54 µs |  1.68 µs |  8.5% |         1.2% |      1.09× |
| typedintl (ICU, precompiled)              |  647K |  1.54 µs |  1.68 µs |  7.3% |        57.5% |      1.10× |
| typesafe-i18n                             |  542K |  1.85 µs |  2.16 µs |  8.7% |         1.3% |      1.31× |
| typedintl (simple syntax)                 |  541K |  1.85 µs |  1.96 µs |  8.5% |        56.5% |      1.31× |
| Lingui (compiled catalogs)                |  337K |  2.97 µs |  3.05 µs | 10.4% |         3.3% |      2.11× |
| i18next + i18next-icu                     |  199K |  5.03 µs |  5.20 µs |  5.1% |         3.8% |      3.57× |
| use-intl (next-intl core)                 |  118K |  8.47 µs |  8.51 µs |  1.3% |         1.1% |      6.01× |
| i18next                                   | 97.5K | 10.25 µs | 10.51 µs |  3.5% |         1.5% |      7.28× |
| @formatjs/intl (runtime parse)            | 93.4K | 10.71 µs | 10.76 µs |  1.5% |         1.7% |      7.60× |
| @formatjs/intl (`formatjs compile --ast`) | 86.4K | 11.58 µs | 11.72 µs |  1.7% |         1.8% |      8.22× |
| Paraglide JS (compiled functions)         | 23.1K | 43.33 µs | 43.89 µs |  1.4% |         0.7% |     30.76× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |  median |     p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | ------: | ------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 11.9M | 84.2 ns | 86.4 ns | 4.9% |         8.6% |      1.00× |
| typedintl (ICU, runtime parser)           | 6.65M |  150 ns |  161 ns | 4.1% |         4.5% |      1.79× |
| typedintl (ICU, precompiled)              | 6.20M |  161 ns |  163 ns | 4.3% |         2.8% |      1.92× |
| typedintl (simple syntax)                 | 2.04M |  491 ns |  820 ns | 5.9% |         6.1% |      5.83× |
| use-intl (next-intl core)                 |  198K | 5.06 µs | 5.10 µs | 3.3% |         1.7% |     60.10× |
| @formatjs/intl (runtime parse)            |  132K | 7.55 µs | 7.66 µs | 1.7% |         0.2% |     89.69× |
| @formatjs/intl (`formatjs compile --ast`) |  127K | 7.90 µs | 8.03 µs | 2.8% |         1.1% |     93.82× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 914.9M |   1.1 ns |   1.9 ns |  0.9% |         0.0% |      1.00× |
| typedintl (simple syntax)                 |  12.5M |  80.2 ns |  90.8 ns |  3.0% |         4.0% |     73.39× |
| typedintl (ICU, runtime parser)           |  11.4M |  87.6 ns |   150 ns |  2.7% |         8.5% |     80.10× |
| typedintl (ICU, precompiled)              |  11.4M |  87.6 ns |  99.3 ns |  3.1% |         6.6% |     80.13× |
| Lingui (compiled catalogs)                |  11.1M |  89.7 ns |  93.8 ns |  2.9% |         0.9% |     82.09× |
| typesafe-i18n                             |  9.95M |   100 ns |   110 ns |  3.0% |        64.7% |     91.92× |
| use-intl (next-intl core)                 |  6.45M |   155 ns |   248 ns |  5.7% |         3.7% |    141.83× |
| i18next + i18next-icu                     |   684K |  1.46 µs |  1.49 µs | 13.1% |         3.5% |   1338.40× |
| i18next                                   |   578K |  1.73 µs |  1.97 µs | 14.4% |         1.5% |   1581.93× |
| @formatjs/intl (runtime parse)            |  90.5K | 11.05 µs | 11.18 µs |  2.1% |         1.5% |  10112.46× |
| @formatjs/intl (`formatjs compile --ast`) |  88.0K | 11.36 µs | 11.92 µs |  1.9% |         1.1% |  10393.52× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| typedintl (simple syntax)                 | 7.65M |   131 ns |   145 ns |  3.4% |         8.0% |      1.00× |
| typedintl (ICU, precompiled)              | 6.90M |   145 ns |   158 ns |  4.3% |         6.5% |      1.11× |
| typedintl (ICU, runtime parser)           | 6.79M |   147 ns |   160 ns |  4.8% |         7.5% |      1.13× |
| Paraglide JS (compiled functions)         | 6.11M |   164 ns |   164 ns |  5.4% |         3.2% |      1.25× |
| rosetta (baseline)                        | 4.53M |   221 ns |   233 ns |  4.8% |         5.2% |      1.69× |
| Lingui (compiled catalogs)                | 1.57M |   637 ns |   709 ns |  7.2% |         4.6% |      4.87× |
| use-intl (next-intl core)                 |  505K |  1.98 µs |  3.18 µs | 37.3% |       374.9% |     15.15× |
| @formatjs/intl (`formatjs compile --ast`) |  215K |  4.64 µs |  4.71 µs |  5.6% |         2.9% |     35.50× |
| i18next + i18next-icu                     |  209K |  4.77 µs |  5.03 µs |  7.2% |         4.7% |     36.51× |
| i18next                                   |  190K |  5.27 µs |  5.31 µs |  2.9% |         3.4% |     40.28× |
| typesafe-i18n                             |  106K |  9.46 µs |  9.72 µs |  2.6% |        13.3% |     72.30× |
| @formatjs/intl (runtime parse)            | 53.0K | 18.87 µs | 19.12 µs |  1.2% |         3.5% |    144.29× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |      p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 9.79M |   102 ns |   105 ns |  4.4% |         4.8% |      1.00× |
| rosetta (baseline)                        | 1.45M |   690 ns |   704 ns |  7.9% |         5.1% |      6.76× |
| Lingui (compiled catalogs)                |  927K |  1.08 µs |  1.15 µs |  8.3% |         4.5% |     10.56× |
| typedintl (simple syntax)                 |  626K |  1.60 µs |  1.79 µs | 11.9% |         1.2% |     15.63× |
| typedintl (ICU, precompiled)              |  282K |  3.55 µs |  4.46 µs | 13.1% |        10.9% |     34.72× |
| typedintl (ICU, runtime parser)           |  245K |  4.09 µs |  5.17 µs | 10.4% |         5.9% |     40.05× |
| use-intl (next-intl core)                 | 70.8K | 14.12 µs | 14.35 µs |  7.8% |        59.6% |    138.31× |
| @formatjs/intl (`formatjs compile --ast`) | 61.3K | 16.31 µs | 16.63 µs |  3.6% |         2.1% |    159.69× |
| @formatjs/intl (runtime parse)            | 54.1K | 18.49 µs | 24.17 µs |  8.7% |        48.6% |    181.04× |
| i18next                                   | 50.8K | 19.69 µs | 22.01 µs | 15.8% |       120.5% |    192.79× |
| i18next + i18next-icu                     | 34.4K | 29.03 µs | 52.25 µs | 15.0% |       134.3% |    284.24× |
| typesafe-i18n                             | 17.1K | 58.39 µs | 59.42 µs |  0.8% |         3.6% |    571.77× |

</details>

How each library does a scenario, where it is not a plain call:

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
| typedintl (simple syntax)                 |      7.7 kB |     3.4 kB |  3.1 kB |    38.2 kB |     6.9 kB |  4.8 kB |         3.5 kB |
| typedintl (ICU, runtime parser)           |     42.8 kB |    13.9 kB | 12.5 kB |    73.4 kB |    17.6 kB | 14.1 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     15.8 kB |     6.5 kB |  6.0 kB |    52.4 kB |    10.6 kB |  7.8 kB |         4.1 kB |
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
| rosetta (baseline)                        |    2.3 MiB |              2.8 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |       Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (simple syntax)               |  115 ms |     470 ms |  355 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  115 ms |     457 ms |  342 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  114 ms |     673 ms |  559 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  120 ms |    1572 ms | 1452 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  133 ms |    1107 ms |  974 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  112 ms |     605 ms |  493 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |  105 ms |     275 ms |  170 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |  112 ms |     511 ms |  399 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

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
- **Each library as its docs recommend for a client app**, at the version pinned in [`package.json`](package.json): typedintl `createIntl` (simple syntax; ICU with the runtime parser; and ICU precompiled exactly as the build plugin emits it, `packCompiled` + `registerCompiled` with `@typedintl/core/syntax/icu/precompiled`), i18next with synchronous init and bundled resources (and i18next-icu), `@formatjs/intl` `createIntl` with a shared `createIntlCache` (runtime parse, and `formatjs compile --ast` with the parser aliased to its `no-parser` build), use-intl `createTranslator`, Lingui `setupI18n` with catalogs from its compile API, Paraglide JS message functions from its compiler, typesafe-i18n `i18nObject`, and rosetta. How each library does each scenario is listed under the results.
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
