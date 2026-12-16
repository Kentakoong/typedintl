# i18n library benchmarks

A reproducible comparison of typedintl with other popular JavaScript i18n libraries: runtime speed, bundle size, retained memory and type-checking cost. This is a private workspace package; it is never published.

```sh
pnpm bench:compare            # from the repo root: builds typedintl, then runs everything (~10 min)
BENCH_ROUNDS=3 pnpm bench:compare
BENCH_ONLY=typedintl-icu,i18next BENCH_SKIP=memory,typecheck pnpm bench:compare
```

It writes [`results/latest.json`](results/latest.json) (every number, the machine, Node and library versions) and regenerates the tables below. The committed results come from a local run (the machine and its load are recorded with them). The [Bench workflow](../.github/workflows/bench.yml) runs the same command on a GitHub-hosted runner on demand and uploads the results, without committing them.

## Summary

Written by hand from the run below: a local run on a shared 64-core Intel Xeon Gold 6242 server under heavy load (load average 167–183 on 64 cores, from other jobs). Absolute numbers are noisy and lower than on an idle machine. Ratios between libraries in the same run are what to compare. Re-check this summary against the tables after a new run.

- **Where typedintl wins.**
  - It is the fastest at switching locale (4.2M ops/s, against 3.2M for Paraglide). The simple syntax's plural is the fastest plural cell (3.1M, against 2.6M for rosetta and 1.3M for typesafe-i18n).
  - Messages with parameters (interpolation, plural, select, number/date, rich text) format 1.3–100× faster than in the libraries that interpret messages at runtime (i18next, @formatjs/intl, use-intl). The smallest gap is number/date with the simple syntax, where most of the time is in `Intl` itself.
  - ICU precompiled is about as fast as the ICU runtime parser at steady state (within 10%), is 47% faster at cold start, and ships 7.9 kB less gzip.
  - Typing 2,000 keys adds 0.42–0.74 s to `tsc` on this machine. That is 2.5–4.8× less than i18next and use-intl, which type keys and parameters to a similar depth.
- **Where typedintl loses.**
  - Compiled-function libraries are faster at steady state. Paraglide is 1.4–4× faster on simple and nested keys, interpolation, select and rich text, and 14× faster at cold start. formatjs's precompiled catalog returns plain strings 2.1–3.5× faster. use-intl is 1.2× faster on a simple key and 1.8× faster on a missing key, and Lingui and rosetta start 1.8–2.3× faster.
  - rosetta's select is 1.8× faster (app code, no message parsing), and its number/date cell is 1.8× faster than the simple syntax's (the ICU syntax matches it).
  - Bundle size: the ICU runtime parser (15.3 kB gzip) is far larger than Lingui (2.6 kB), typesafe-i18n (1.3 kB) or rosetta (0.9 kB). The simple syntax (4.2 kB with `selectPlural`) and ICU precompiled (7.5 kB) close most of that gap. All three grew 0.8–1.4 kB since the previous committed run (`2b2aed9`), from the 0.2.0 work: `t.has`, the missing-params error, locale and input validation from the security reviews, and allocation-free lookups.
  - `tsc`: Paraglide and typesafe-i18n add about 250 ms, about 60% of typedintl's cheapest row. typesafe-i18n's row uses a flat catalog, because `typesafeI18nObject` types the parameters of top-level keys only. Every typed row is checked to reject an unknown key and a call missing a required parameter.
  - Memory: after every message has been formatted once, the ICU syntaxes hold 4.0–5.2 MiB for 10,000 messages, against 2.6 MiB for the simple syntax and 4.0 MiB for Lingui.
- **Stability.**
  - This run is on a different machine from the previous committed run (a 2-vCPU GitHub runner, AMD EPYC 9V74), and under load. Normalized against the other libraries in each run, typedintl's runtime cells are within 0.44–1.27× of that run, and most of them within 0.8–1.25×. Nested keys got 2× faster relative to the others (allocation-free lookups).

## Results

<!-- bench:results:start -->

Last run: 2026-12-16 · Intel(R) Xeon(R) Gold 6242 CPU @ 2.80GHz (64 cores, 123 GiB) · linux 7.0.0-48-generic (x64) · Node v24.22.2 · typedintl `0825e2e` · 5 rounds · load average [177.17,170.63,200.84] → [182.92,166.69,182.71]

Versions: `@typedintl/core@0.1.0`, `i18next@27.2.11`, `i18next-icu@2.7.1`, `intl-messageformat@12.2.1`, `@formatjs/intl@6.2.1`, `@formatjs/cli@6.23.3`, `use-intl@4.15.2`, `@lingui/core@6.12.0`, `@lingui/cli@6.12.0`, `@inlang/paraglide-js@3.5.0`, `@inlang/plugin-message-format@4.6.3`, `typesafe-i18n@5.27.1`, `rosetta@1.1.0`, `esbuild@0.28.2`, `mitata@1.0.34`, `typescript@7.0.2`.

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
| typedintl (simple syntax)                 |     17.1M |     11.4M |     2.39M | **3.14M** |     8.72M |     287K |     1.22M |      10.8M | **4.22M** |       383K |
| typedintl (ICU, runtime parser)           |     12.7M |     10.4M |     3.19M |     2.86M |     4.38M | **510K** |     3.87M |      8.24M |     3.77M |       194K |
| typedintl (ICU, precompiled)              |     14.0M |     10.2M |     3.12M |     2.73M |     4.09M |     485K |     3.50M |      7.80M |     3.66M |       280K |
| i18next                                   |      534K |      489K |      329K |      195K |      468K |    56.9K |       n/a |       429K |      146K |      21.6K |
| i18next + i18next-icu                     |      631K |      601K |      466K |      141K |      578K |     120K |       n/a |       497K |      159K |      12.3K |
| @formatjs/intl (runtime parse)            |     90.1K |     90.0K |     81.8K |     65.0K |     87.4K |    56.8K |     85.0K |      55.2K |     33.2K |      33.1K |
| @formatjs/intl (`formatjs compile --ast`) | **36.4M** | **35.5M** |     79.3K |     59.2K |     77.2K |    53.7K |     81.2K |      52.9K |      159K |      36.5K |
| use-intl (next-intl core)                 |     20.0M |     3.66M |      958K |      374K |     1.28M |     208K |      965K |      20.0M |      394K |      45.8K |
| Lingui (compiled catalogs)                |     5.26M |     5.07M |     2.33M |      180K |     1.24M |     221K |       n/a |      5.00M |     1.06M |       689K |
| Paraglide JS (compiled functions)         |     23.8M |     23.7M | **12.8M** |      709K | **22.7M** |    15.9K | **6.59M** | **593.3M** |     3.20M |  **5.40M** |
| typesafe-i18n                             |     5.54M |      769K |     2.65M |     1.32M |      495K |     381K |       n/a |      5.60M |     59.7K |      10.5K |
| rosetta (baseline)                        |     6.25M |     4.64M |      912K |     2.58M |     15.6M |     507K |       n/a |        n/a |     2.61M |       892K |

<details><summary>Simple key</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 36.4M |  27.5 ns |  28.4 ns | 0.3% |        10.0% |      1.00× |
| Paraglide JS (compiled functions)         | 23.8M |  42.0 ns |  44.6 ns | 1.3% |        10.4% |      1.53× |
| use-intl (next-intl core)                 | 20.0M |  49.9 ns |  53.1 ns | 1.2% |        34.7% |      1.82× |
| typedintl (simple syntax)                 | 17.1M |  58.4 ns |  59.7 ns | 1.2% |        16.1% |      2.13× |
| typedintl (ICU, precompiled)              | 14.0M |  71.6 ns |  73.1 ns | 0.5% |        17.7% |      2.60× |
| typedintl (ICU, runtime parser)           | 12.7M |  78.8 ns |  80.6 ns | 0.3% |         8.7% |      2.87× |
| rosetta (baseline)                        | 6.25M |   160 ns |   165 ns | 0.8% |         8.2% |      5.82× |
| typesafe-i18n                             | 5.54M |   181 ns |   188 ns | 1.6% |         6.1% |      6.57× |
| Lingui (compiled catalogs)                | 5.26M |   190 ns |   199 ns | 2.0% |        66.4% |      6.92× |
| i18next + i18next-icu                     |  631K |  1.58 µs |  1.60 µs | 2.1% |        30.6% |     57.63× |
| i18next                                   |  534K |  1.87 µs |  1.92 µs | 3.6% |        10.9% |     68.13× |
| @formatjs/intl (runtime parse)            | 90.1K | 11.09 µs | 11.21 µs | 0.5% |         8.8% |    403.70× |

</details>

<details><summary>Nested key</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| @formatjs/intl (`formatjs compile --ast`) | 35.5M |  28.1 ns |  29.9 ns | 0.4% |        10.2% |      1.00× |
| Paraglide JS (compiled functions)         | 23.7M |  42.2 ns |  44.6 ns | 1.2% |        17.1% |      1.50× |
| typedintl (simple syntax)                 | 11.4M |  87.5 ns |  89.9 ns | 0.3% |        12.8% |      3.11× |
| typedintl (ICU, runtime parser)           | 10.4M |  96.3 ns |  97.2 ns | 0.3% |        10.7% |      3.42× |
| typedintl (ICU, precompiled)              | 10.2M |  98.4 ns |   103 ns | 1.6% |        11.1% |      3.50× |
| Lingui (compiled catalogs)                | 5.07M |   197 ns |   206 ns | 2.6% |        27.0% |      7.01× |
| rosetta (baseline)                        | 4.64M |   215 ns |   221 ns | 0.7% |         8.1% |      7.65× |
| use-intl (next-intl core)                 | 3.66M |   273 ns |   282 ns | 1.2% |         4.6% |      9.72× |
| typesafe-i18n                             |  769K |  1.30 µs |  1.32 µs | 1.8% |         6.7% |     46.24× |
| i18next + i18next-icu                     |  601K |  1.66 µs |  1.69 µs | 3.1% |         8.5% |     59.12× |
| i18next                                   |  489K |  2.05 µs |  2.11 µs | 2.5% |        15.5% |     72.68× |
| @formatjs/intl (runtime parse)            | 90.0K | 11.12 µs | 11.18 µs | 0.3% |         7.3% |    395.08× |

</details>

<details><summary>Interpolation (2 params)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 12.8M |  77.9 ns |  80.0 ns | 1.1% |        11.6% |      1.00× |
| typedintl (ICU, runtime parser)           | 3.19M |   314 ns |   333 ns | 2.8% |         2.3% |      4.03× |
| typedintl (ICU, precompiled)              | 3.12M |   321 ns |   340 ns | 2.7% |         5.5% |      4.12× |
| typesafe-i18n                             | 2.65M |   378 ns |   394 ns | 1.6% |        21.4% |      4.85× |
| typedintl (simple syntax)                 | 2.39M |   419 ns |   438 ns | 2.2% |        10.5% |      5.38× |
| Lingui (compiled catalogs)                | 2.33M |   429 ns |   440 ns | 2.2% |        26.6% |      5.51× |
| use-intl (next-intl core)                 |  958K |  1.04 µs |  1.11 µs | 4.7% |         5.6% |     13.40× |
| rosetta (baseline)                        |  912K |  1.10 µs |  1.11 µs | 1.0% |       138.4% |     14.07× |
| i18next + i18next-icu                     |  466K |  2.14 µs |  2.17 µs | 1.7% |         9.6% |     27.53× |
| i18next                                   |  329K |  3.04 µs |  3.09 µs | 1.4% |        11.1% |     39.04× |
| @formatjs/intl (runtime parse)            | 81.8K | 12.23 µs | 12.33 µs | 0.7% |         6.1% |    157.02× |
| @formatjs/intl (`formatjs compile --ast`) | 79.3K | 12.62 µs | 12.72 µs | 1.0% |         8.1% |    162.01× |

</details>

<details><summary>Plural</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 3.14M |   318 ns |   332 ns | 0.9% |         7.6% |      1.00× |
| typedintl (ICU, runtime parser)           | 2.86M |   350 ns |   363 ns | 1.9% |         6.8% |      1.10× |
| typedintl (ICU, precompiled)              | 2.73M |   366 ns |   387 ns | 1.8% |        21.2% |      1.15× |
| rosetta (baseline)                        | 2.58M |   387 ns |   406 ns | 2.7% |         2.3% |      1.22× |
| typesafe-i18n                             | 1.32M |   757 ns |   803 ns | 4.2% |        16.4% |      2.38× |
| Paraglide JS (compiled functions)         |  709K |  1.41 µs |  1.44 µs | 2.1% |       120.1% |      4.43× |
| use-intl (next-intl core)                 |  374K |  2.67 µs |  2.68 µs | 2.5% |        28.8% |      8.40× |
| i18next                                   |  195K |  5.12 µs |  5.22 µs | 3.5% |        14.7% |     16.11× |
| Lingui (compiled catalogs)                |  180K |  5.56 µs |  5.62 µs | 1.0% |        16.1% |     17.48× |
| i18next + i18next-icu                     |  141K |  7.08 µs |  7.22 µs | 2.1% |        12.2% |     22.26× |
| @formatjs/intl (runtime parse)            | 65.0K | 15.38 µs | 15.56 µs | 0.8% |         5.3% |     48.37× |
| @formatjs/intl (`formatjs compile --ast`) | 59.2K | 16.88 µs | 17.31 µs | 1.2% |        16.1% |     53.08× |

</details>

<details><summary>Select / gender</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 22.7M |  44.0 ns |  46.5 ns | 1.0% |         9.7% |      1.00× |
| rosetta (baseline)                        | 15.6M |  64.1 ns |  65.9 ns | 0.7% |        13.0% |      1.46× |
| typedintl (simple syntax)                 | 8.72M |   115 ns |   117 ns | 1.6% |        25.2% |      2.61× |
| typedintl (ICU, runtime parser)           | 4.38M |   228 ns |   238 ns | 1.4% |        12.5% |      5.18× |
| typedintl (ICU, precompiled)              | 4.09M |   245 ns |   259 ns | 1.5% |        60.9% |      5.56× |
| use-intl (next-intl core)                 | 1.28M |   784 ns |   797 ns | 1.8% |         9.8% |     17.80× |
| Lingui (compiled catalogs)                | 1.24M |   804 ns |   829 ns | 5.1% |        18.0% |     18.26× |
| i18next + i18next-icu                     |  578K |  1.73 µs |  1.77 µs | 3.5% |        38.5% |     39.27× |
| typesafe-i18n                             |  495K |  2.02 µs |  2.03 µs | 1.9% |         8.4% |     45.93× |
| i18next                                   |  468K |  2.14 µs |  2.18 µs | 4.4% |         4.0% |     48.55× |
| @formatjs/intl (runtime parse)            | 87.4K | 11.44 µs | 11.47 µs | 0.2% |        14.0% |    259.94× |
| @formatjs/intl (`formatjs compile --ast`) | 77.2K | 12.95 µs | 13.10 µs | 0.7% |         7.8% |    294.16× |

</details>

<details><summary>Number + date in message</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (ICU, runtime parser)           |  510K |  1.96 µs |  2.02 µs | 2.0% |         9.2% |      1.00× |
| rosetta (baseline)                        |  507K |  1.97 µs |  2.04 µs | 0.9% |         7.0% |      1.01× |
| typedintl (ICU, precompiled)              |  485K |  2.06 µs |  2.19 µs | 5.6% |        11.8% |      1.05× |
| typesafe-i18n                             |  381K |  2.63 µs |  2.69 µs | 2.3% |        23.3% |      1.34× |
| typedintl (simple syntax)                 |  287K |  3.49 µs |  3.69 µs | 1.7% |        10.1% |      1.78× |
| Lingui (compiled catalogs)                |  221K |  4.52 µs |  4.60 µs | 1.4% |        10.2% |      2.31× |
| use-intl (next-intl core)                 |  208K |  4.80 µs |  5.03 µs | 3.0% |        11.9% |      2.45× |
| i18next + i18next-icu                     |  120K |  8.35 µs |  8.49 µs | 1.8% |         9.5% |      4.26× |
| i18next                                   | 56.9K | 17.56 µs | 17.86 µs | 1.1% |        21.6% |      8.96× |
| @formatjs/intl (runtime parse)            | 56.8K | 17.60 µs | 17.87 µs | 1.4% |        16.3% |      8.98× |
| @formatjs/intl (`formatjs compile --ast`) | 53.7K | 18.63 µs | 18.94 µs | 1.1% |        10.8% |      9.51× |
| Paraglide JS (compiled functions)         | 15.9K | 62.75 µs | 67.23 µs | 0.5% |        18.4% |     32.02× |

</details>

<details><summary>Rich text (tags)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 6.59M |   152 ns |   166 ns | 1.8% |        25.5% |      1.00× |
| typedintl (ICU, runtime parser)           | 3.87M |   259 ns |   277 ns | 1.7% |        28.7% |      1.70× |
| typedintl (ICU, precompiled)              | 3.50M |   286 ns |   304 ns | 1.9% |         6.6% |      1.88× |
| typedintl (simple syntax)                 | 1.22M |   820 ns |   838 ns | 1.8% |        16.7% |      5.40× |
| use-intl (next-intl core)                 |  965K |  1.04 µs |  1.05 µs | 1.9% |        10.2% |      6.83× |
| @formatjs/intl (runtime parse)            | 85.0K | 11.77 µs | 11.82 µs | 0.8% |        16.6% |     77.54× |
| @formatjs/intl (`formatjs compile --ast`) | 81.2K | 12.32 µs | 12.38 µs | 0.8% |        13.5% |     81.15× |

</details>

<details><summary>Missing key → fallback locale</summary>

| Library                                   |  ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | -----: | -------: | -------: | ---: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 593.3M |   1.7 ns |   1.7 ns | 1.1% |         2.9% |      1.00× |
| use-intl (next-intl core)                 |  20.0M |  50.1 ns |  53.0 ns | 1.2% |        13.0% |     29.73× |
| typedintl (simple syntax)                 |  10.8M |  92.4 ns |  94.8 ns | 0.4% |        19.6% |     54.82× |
| typedintl (ICU, runtime parser)           |  8.24M |   121 ns |   123 ns | 0.6% |         8.3% |     71.98× |
| typedintl (ICU, precompiled)              |  7.80M |   128 ns |   131 ns | 1.9% |       131.3% |     76.06× |
| typesafe-i18n                             |  5.60M |   179 ns |   186 ns | 1.5% |        53.4% |    105.93× |
| Lingui (compiled catalogs)                |  5.00M |   200 ns |   214 ns | 1.7% |        28.8% |    118.77× |
| i18next + i18next-icu                     |   497K |  2.01 µs |  2.04 µs | 2.0% |        18.4% |   1194.75× |
| i18next                                   |   429K |  2.33 µs |  2.38 µs | 3.5% |        33.1% |   1381.61× |
| @formatjs/intl (runtime parse)            |  55.2K | 18.11 µs | 18.39 µs | 1.4% |        12.0% |  10741.44× |
| @formatjs/intl (`formatjs compile --ast`) |  52.9K | 18.89 µs | 19.12 µs | 1.1% |        14.1% |  11208.59× |

</details>

<details><summary>Switch locale + lookup (en→de→en)</summary>

| Library                                   | ops/s |   median |      p75 | ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | -------: | ---: | -----------: | ---------: |
| typedintl (simple syntax)                 | 4.22M |   237 ns |   247 ns | 1.2% |        18.5% |      1.00× |
| typedintl (ICU, runtime parser)           | 3.77M |   265 ns |   274 ns | 1.8% |        19.5% |      1.12× |
| typedintl (ICU, precompiled)              | 3.66M |   273 ns |   295 ns | 1.8% |         7.4% |      1.15× |
| Paraglide JS (compiled functions)         | 3.20M |   312 ns |   327 ns | 2.0% |        11.3% |      1.32× |
| rosetta (baseline)                        | 2.61M |   383 ns |   399 ns | 1.0% |        21.8% |      1.61× |
| Lingui (compiled catalogs)                | 1.06M |   941 ns |   961 ns | 3.4% |        37.6% |      3.97× |
| use-intl (next-intl core)                 |  394K |  2.54 µs |  2.55 µs | 7.1% |       117.2% |     10.70× |
| i18next + i18next-icu                     |  159K |  6.28 µs |  6.42 µs | 3.0% |        22.4% |     26.50× |
| @formatjs/intl (`formatjs compile --ast`) |  159K |  6.31 µs |  6.36 µs | 0.5% |        18.9% |     26.60× |
| i18next                                   |  146K |  6.85 µs |  7.02 µs | 1.4% |        11.3% |     28.88× |
| typesafe-i18n                             | 59.7K | 16.75 µs | 17.42 µs | 1.4% |        11.0% |     70.66× |
| @formatjs/intl (runtime parse)            | 33.2K | 30.15 µs | 30.68 µs | 1.7% |        12.0% |    127.15× |

</details>

<details><summary>Cold start (create + first format)</summary>

| Library                                   | ops/s |   median |       p75 |  ±RME | round spread | vs fastest |
| ----------------------------------------- | ----: | -------: | --------: | ----: | -----------: | ---------: |
| Paraglide JS (compiled functions)         | 5.40M |   185 ns |    195 ns |  1.5% |        10.5% |      1.00× |
| rosetta (baseline)                        |  892K |  1.12 µs |   1.14 µs |  1.1% |         8.2% |      6.05× |
| Lingui (compiled catalogs)                |  689K |  1.45 µs |   1.47 µs |  1.6% |         5.7% |      7.84× |
| typedintl (simple syntax)                 |  383K |  2.61 µs |   2.65 µs |  2.0% |        75.1% |     14.09× |
| typedintl (ICU, precompiled)              |  280K |  3.57 µs |   3.59 µs |  0.6% |        11.6% |     19.26× |
| typedintl (ICU, runtime parser)           |  194K |  5.15 µs |   5.48 µs |  3.6% |         5.5% |     27.80× |
| use-intl (next-intl core)                 | 45.8K | 21.82 µs |  24.45 µs |  4.6% |        10.8% |    117.73× |
| @formatjs/intl (`formatjs compile --ast`) | 36.5K | 27.41 µs |  31.53 µs |  4.2% |        28.9% |    147.92× |
| @formatjs/intl (runtime parse)            | 33.1K | 30.18 µs |  33.46 µs |  6.4% |        28.3% |    162.86× |
| i18next                                   | 21.6K | 46.34 µs |  64.17 µs | 11.1% |        49.1% |    250.05× |
| i18next + i18next-icu                     | 12.3K | 81.42 µs |  86.39 µs |  8.5% |        41.4% |    439.36× |
| typesafe-i18n                             | 10.5K | 94.98 µs | 102.08 µs |  1.3% |         4.6% |    512.54× |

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
| typedintl (simple syntax)                 |      9.5 kB |     4.2 kB |  3.9 kB |    40.1 kB |     7.8 kB |  5.5 kB |         3.6 kB |
| typedintl (ICU, runtime parser)           |     46.2 kB |    15.3 kB | 13.8 kB |    76.9 kB |    19.0 kB | 15.4 kB |         3.7 kB |
| typedintl (ICU, precompiled)              |     18.3 kB |     7.5 kB |  6.9 kB |    54.9 kB |    11.6 kB |  8.7 kB |         4.1 kB |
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
| typedintl (simple syntax)                 |    2.3 MiB |              2.6 MiB |
| typedintl (ICU, runtime parser)           |    2.2 MiB |              4.0 MiB |
| typedintl (ICU, precompiled)              |    3.8 MiB |              5.2 MiB |
| i18next                                   |    2.7 MiB |              2.9 MiB |
| i18next + i18next-icu                     |    2.2 MiB |             31.5 MiB |
| @formatjs/intl (runtime parse)            |    2.4 MiB |             39.3 MiB |
| @formatjs/intl (`formatjs compile --ast`) |    7.4 MiB |             15.5 MiB |
| use-intl (next-intl core)                 |    2.2 MiB |             17.6 MiB |
| Lingui (compiled catalogs)                |    4.0 MiB |              4.0 MiB |
| Paraglide JS (compiled functions)         |   33.2 MiB |             33.2 MiB |
| typesafe-i18n                             |    2.5 MiB |              4.2 MiB |
| rosetta (baseline)                        |    2.4 MiB |              2.9 MiB |

### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)

Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).

| Library                                 | 10 keys | 2,000 keys |       Δ | typed approach                                                                                                                                               |
| --------------------------------------- | ------: | ---------: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| typedintl (simple syntax)               |  186 ms |     605 ms |  419 ms | `as const` catalog; keys and `{param}` names inferred                                                                                                        |
| typedintl (simple syntax, `messagesOf`) |  175 ms |     710 ms |  535 ms | same catalog through `messagesOf(t)`: `m.section.key(params)`                                                                                                |
| typedintl (ICU, runtime parser)         |  187 ms |     923 ms |  736 ms | `as const` catalog + `icuSyntax`; ICU params and types inferred                                                                                              |
| i18next                                 |  209 ms |    2228 ms | 2019 ms | `CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`                                                                                         |
| use-intl (next-intl core)               |  226 ms |    2088 ms | 1861 ms | `createTranslator` with typed `messages`; ICU args inferred                                                                                                  |
| @formatjs/intl (runtime parse)          |  194 ms |     866 ms |  672 ms | `FormatjsIntl.Message` ids augmentation; ids only, values untyped                                                                                            |
| typesafe-i18n                           |  187 ms |     450 ms |  263 ms | `typesafeI18nObject` on a flat catalog (it types params of top-level keys only; its generator needs the TypeScript JS API, which TypeScript 7 does not ship) |
| Paraglide JS (compiled functions)       |  173 ms |     422 ms |  249 ms | generated JS with JSDoc types (`allowJs`), the compiler's default output                                                                                     |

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
