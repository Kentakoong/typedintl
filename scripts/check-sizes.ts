import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { replaceBlock, replaceInline, syncReadmes } from "./readme-blocks.js";

// `pnpm check:sizes` measures every budget below and fails when one is over, or when the size
// table in the READMEs (between `<!-- sizes:start -->` and `<!-- sizes:end -->`, plus the inline
// `<!-- size:core -->` figure) no longer matches the measurements. `pnpm check:sizes --write`
// rewrites them. Sizes in the READMEs are gzip KB (1024 B) with one decimal.
//
// Budgets keep about 1% of headroom over the measured size (at least ~10 B): a budget a few bytes
// over the measurement fails on any fix, and one far over it lets regressions through. Raise one
// by what a change adds, noted in its comment.

interface SizeBudget {
  name: string;
  entry: string;
  exports?: readonly string[];
  maxGzipBytes: number;
  /** Module paths (substrings of esbuild metafile inputs) that must not be bundled. */
  forbidInputs?: readonly string[];
  /** More entries bundled together with `entry` (needs `exports`), for realistic app bundles. */
  also?: readonly { readonly entry: string; readonly exports: readonly string[] }[];
  /**
   * Modules kept out of the measurement (see `EXTERNAL`) that this entry may import: `zod` and
   * `node:*` are external so that server entries measure only their own code, which means a leak
   * of them would add 0 bytes. Every budget fails on an import of either that is not listed here.
   */
  allowImports?: readonly ("zod" | "node:*")[];
}

/** Never bundled: peers the app provides, and server-only modules (checked by `allowImports`). */
const EXTERNAL = ["react", "react-dom", "next", "next/*", "zod", "zod/*", "node:*"];

/** The `allowImports` group of an external import path, if it is one. */
const importGroup = (path: string): "zod" | "node:*" | undefined => {
  if (path === "zod" || path.startsWith("zod/")) return "zod";
  return path.startsWith("node:") ? "node:*" : undefined;
};

const BUDGETS: readonly SizeBudget[] = [
  {
    name: "typedintl (createIntl)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createIntl"],
    // The test mock is its own subpath: it must never reach an app bundle.
    forbidInputs: ["dist/testing/"],
    // Includes the `t.match` lookup that skips splitting the joined key (~85 B, 2x faster `t.match`),
    // and the allocation-free lookups (indexed fallback walk, fallback event only with `onMissing`,
    // closure-free `has`, cached `t.match` keys: ~70 B for a ~20% faster `t()`).
    // Review fixes (~140 B): the `t.match` key cache bounded in total, per key and by value
    // length; catalog merges bounded in depth and cut at cycles; allocation-free missing keys,
    // `t.scope()` and `resolveKey` probes.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~10 B: `has()` never calls `onMissing`.
    // 0.2.0 combined (#77 + #78 + #79): measured 3779 B, ~1% headroom.
    // 0.2.1, +~30 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 3847 B + 1%.
    maxGzipBytes: 3890,
  },
  {
    name: "typedintl (defineI18n)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["defineI18n", "glob"],
    // `glob()` carries its path matching (folder-path namespaces, `{ pattern, mount }` lists, the
    // nested merge: ~430 B); `defineI18n` without `glob()` bundles none of it. `ready()` negotiates
    // `navigator.languages` without `@typedintl/core/server`'s `matchLocale` (~0.8 KB).
    // Includes the allocation-free lookups of `createIntl` (~90 B).
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~15 B: `has()` never calls `onMissing`.
    // 0.2.1, +~60 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 6907 B + 1%.
    maxGzipBytes: 6980,
  },
  {
    // defineI18n only bundles the simple syntax; the ICU parser is opt-in (`syntax: icuSyntax`).
    name: "typedintl (full barrel)",
    entry: "packages/typedintl/dist/core/index.js",
    // Includes `messagesOf` (~30 B with the core already bundled) and `glob()`'s path matching.
    // Includes the allocation-free lookups of `createIntl` (~90 B).
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // 0.2.1, +~10 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 7361 B + 1%.
    maxGzipBytes: 7440,
  },
  {
    name: "@typedintl/core/config",
    entry: "packages/typedintl/dist/config/index.js",
    maxGzipBytes: 200,
  },
  {
    // What every catalog module the plugins verified imports: `trustedCatalog` alone, so catalog
    // chunks never pull the `@typedintl/core` barrel.
    name: "@typedintl/core/trust",
    entry: "packages/typedintl/dist/trust/index.js",
    maxGzipBytes: 120,
  },
  {
    name: "@typedintl/core/intl",
    entry: "packages/typedintl/dist/intl/index.js",
    // Includes `selectPlural` (~230 B): cached `Intl.PluralRules` with memoized counts.
    // +~45 B: `cache.clear()` drops the identity tier too (the cache counts its clears).
    maxGzipBytes: 2570,
  },
  {
    name: "@typedintl/core/server",
    entry: "packages/typedintl/dist/server/index.js",
    maxGzipBytes: 3360,
    allowImports: ["node:*"],
  },
  {
    name: "@typedintl/core/server/hono",
    entry: "packages/typedintl/dist/server/hono/index.js",
    exports: ["i18nMiddleware"],
    maxGzipBytes: 3110,
    allowImports: ["node:*"],
  },
  {
    name: "typedintl/server/hono (problemHandler)",
    entry: "packages/typedintl/dist/server/hono/index.js",
    exports: ["problemHandler"],
    // Carries Vary / Set-Cookie / Content-Language from c.res onto onError responses.
    maxGzipBytes: 800,
  },
  {
    name: "@typedintl/core/syntax/icu",
    entry: "packages/typedintl/dist/syntax/icu/index.js",
    // The adapter and parser; the entry's `createIntl` / `defineI18n` are measured as apps below.
    exports: ["createICUSyntax", "icuSyntax", "parseICU", "ICUSyntaxError", "ICU_COMPILED_VERSION"],
    maxGzipBytes: 11900,
  },
  {
    // `icuSyntax` is a `/*#__PURE__*/` instance: importing only the parser drops the evaluator.
    name: "typedintl/syntax/icu (parseICU)",
    entry: "packages/typedintl/dist/syntax/icu/index.js",
    exports: ["parseICU"],
    maxGzipBytes: 9590,
  },
  {
    name: "@typedintl/core/syntax/icu/runtime",
    entry: "packages/typedintl/dist/syntax/icu/runtime/index.js",
    // Includes `registerCompiled` / `hasCompiled` (the build plugins' realm-global registry, which
    // accepts verbose IR and the packed format; the packed decoder itself tree-shakes away here),
    // and the plural memos (memoized categories and `#` text for every count: ~4x faster plurals).
    maxGzipBytes: 3330,
  },
  {
    // The build plugins alias `@typedintl/core/syntax/icu` here: same API, IR from the global registry.
    name: "@typedintl/core/syntax/icu/precompiled",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    // The adapter; the entry's `createIntl` / `defineI18n` are measured as apps below.
    exports: ["createICUSyntax", "icuSyntax", "parseICU", "ICUSyntaxError", "ICU_COMPILED_VERSION"],
    // Includes the lazy packed-format decoder (~0.9 KB with its registry code): it saves ~10-25 B
    // gzip per message.
    maxGzipBytes: 3920,
    forbidInputs: [
      "node_modules/@formatjs/icu-messageformat-parser/",
      "node_modules/@formatjs/icu-skeleton-parser/",
    ],
  },
  {
    // `icuSyntax` is a `/*#__PURE__*/` instance: a constant alone bundles no runtime.
    name: "typedintl/syntax/icu/precompiled (constant)",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    exports: ["ICU_COMPILED_VERSION"],
    maxGzipBytes: 90,
  },
  {
    // createTranslationMock (call, list, map, match, scope, has; values: "echo"),
    // createTypedTranslationMock, resolveTranslationMockPath, translateByKey and the hook mocks
    // (tests only). Fixtures are formatted by the real simple syntax (~0.5 KB), so the mock renders
    // as `t` does. Without `createTestIntl`, a real instance, measured below.
    name: "@typedintl/core/testing",
    entry: "packages/typedintl/dist/testing/index.js",
    exports: [
      "createTranslationMock",
      "createTypedTranslationMock",
      "resolveTranslationMockPath",
      "translateByKey",
      "createUseTranslationsMock",
      "createUseLocaleMock",
    ],
    maxGzipBytes: 1850,
  },
  {
    // `createIntl` and the miss recorder (tests only).
    name: "typedintl/testing (createTestIntl)",
    entry: "packages/typedintl/dist/testing/index.js",
    exports: ["createTestIntl"],
    // 0.2.0 combined (#77 + #78 + #79): measured 3858 B, ~1% headroom.
    // 0.2.1, +~20 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 3923 B + 1%.
    maxGzipBytes: 3970,
  },
  {
    name: "@typedintl/core/syntax/i18next",
    entry: "packages/typedintl/dist/syntax/i18next/index.js",
    // Includes `selectPlural` with its memo.
    // +~10 B: 1% headroom (`createI18nextSyntax` takes `cacheSize`).
    maxGzipBytes: 1190,
  },
  {
    name: "@typedintl/core/providers/react",
    entry: "packages/typedintl/dist/providers/react/index.js",
    exports: [
      "createReactIntl",
      "IntlContext",
      "IntlProvider",
      "T",
      "useLocale",
      "useNow",
      "useOnLocaleChange",
      "useTranslations",
    ],
    // Includes the per-translator wrapper cache: consumers of one namespace share one `t` (~45 B).
    // +~30 B: `<IntlProvider namespaceSet>` records what `useTranslations` renders, per request.
    // +~40 B: the React 18 error names unloaded split namespaces too (a namespace string threw a
    // promise-only message).
    // 0.2.1, +~30 B: `useTranslations` reports the namespaces mounted components read, which a split locale switch loads. Measured 1427 B + 1%.
    maxGzipBytes: 1450,
  },
  {
    name: "typedintl/providers/react (defineI18n)",
    entry: "packages/typedintl/dist/providers/react/index.js",
    exports: ["defineI18n"],
    // Without `glob()`: its path matching is carried by the glob source, not by `defineI18n`.
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~30 B: `<IntlProvider namespaceSet>` records what `useTranslations` renders, per request.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~40 B: the React 18 error names unloaded split namespaces too (a namespace string threw a
    // promise-only message).
    // +~15 B: `has()` never calls `onMissing`.
    // 0.2.0 combined (#77 + #78 + #79): measured 6786 B, ~1% headroom.
    // 0.2.1, +~30 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`); `useTranslations` reports the namespaces mounted components read, which a split locale switch loads. Measured 6892 B + 1%.
    maxGzipBytes: 6970,
    forbidInputs: ["dist/testing/"],
  },
  {
    name: "@typedintl/core/seo",
    entry: "packages/typedintl/dist/seo/index.js",
    // Includes the route index built at define time (~0.5 KB): constant-time resolution at any
    // table size, and decoded comparison of non-ASCII pathnames.
    maxGzipBytes: 3810,
  },
  {
    name: "@typedintl/core/providers/next/client",
    entry: "packages/typedintl/dist/providers/next/client.js",
    // Includes the route index (see `@typedintl/core/seo`).
    // Includes the allocation-free lookups of `createIntl` (~90 B).
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~40 B: the React 18 error names unloaded split namespaces too (a namespace string threw a
    // promise-only message).
    // +~25 B: security review: `Link` validates the locale segment it prefixes, and `withLocale`
    // encodes the `?query#hash` suffix (both needed: they keep request input out of hrefs).
    // Measured 9456 B with both on top of each other, hence 9460 rather than the larger of the two.
    // +~15 B: `has()` never calls `onMissing`.
    // 0.2.0 combined (#77 + #78 + #79): measured 9486 B, ~1% headroom.
    // 0.2.1, +~10 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`); `useTranslations` reports the namespaces mounted components read, which a split locale switch loads. Measured 9593 B + 1%.
    maxGzipBytes: 9690,
  },
  {
    name: "@typedintl/core/providers/next/server",
    entry: "packages/typedintl/dist/providers/next/server.js",
    // Includes the per-namespace scoped translator cache (`getTranslations` scopes per request) and
    // the route index (see `@typedintl/core/seo`).
    // Includes the allocation-free lookups of `createIntl` (~90 B).
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: security review: `setRequestLocale` refuses unsupported locales, the standalone `Link`
    // validates the locale segment it prefixes, and `withLocale` encodes the `?query#hash` suffix;
    // measured 9805 B together with the split-namespace changes.
    // 0.2.0 combined (#77 + #78 + #79): measured 9838 B, ~1% headroom.
    maxGzipBytes: 9940,
    allowImports: ["node:*"],
  },
  {
    name: "@typedintl/core/providers/tanstack-start",
    entry: "packages/typedintl/dist/providers/tanstack-start/index.js",
    // The lazily imported `server/context` chunk counts too (cookie and header validation).
    // +~500 B: `setupNamespaceHydration` (wraps the router's dehydrate/hydrate, streams what the
    // render records) and `hydrateNamespaces` with streamed state (shared with
    // `@typedintl/core/split` in an app bundle).
    // +~170 B: `onLoadError` (a failed namespace load is reported, by default through
    // `reportError` with the locale and namespaces, and hydration goes on). Measured 4763 B + 1%.
    maxGzipBytes: 4810,
    allowImports: ["node:*"],
  },
  {
    name: "@typedintl/core/split",
    entry: "packages/typedintl/dist/split/index.js",
    exports: [
      "createNamespaceSet",
      "hydrateNamespaces",
      "splitCatalog",
      "splitCatalogByNamespace",
      "splitNamespaces",
    ],
    // Every export, with the `defineI18n` it plugs into: the namespace loader (its index, module
    // and ancestor-subtree tracking, ~1.2 KB over `glob()`), render-time loads (retry hold-off,
    // one report per change, locale switches that carry loaded namespaces: ~0.5 KB),
    // `splitCatalog` (glob path matching, shared with the locale index chunks) and the request
    // namespace set and hydration (~0.5 KB).
    also: [{ entry: "packages/typedintl/dist/core/index.js", exports: ["defineI18n"] }],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~1.2 KB: on-demand fallbacks (deferred fallback loads, misses that load a fallback, the
    // per-namespace completeness check that records the fallbacks a page needs), `dehydrateUntil`
    // and streamed hydration, names no module holds dropped from the set, and the
    // newest-`setLocale`-wins counter. The set records with indexed loops in a class and checks
    // fallbacks once a request, with one mark per module: a warm request allocates less than
    // before. About 1% headroom.
    // 0.2.1, +~250 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`); `onRenderLoad`, and the mounted-namespace count that `localeSwitch` reads. Measured 10351 B + 1%.
    // 0.3.0, +~16 B: `NamespaceSet.isLoaded` (the warm `preload` check, also on its own).
    // +~150 B: the split catalogs' `freeze` (a deep-freeze of each module's exports as it loads)
    // and `splitCatalogByNamespace`, the per-locale indexes the Vite plugin generates. Measured
    // 10540 B + 1%.
    maxGzipBytes: 10645,
  },
  {
    // What each per-locale index of `virtual:typedintl/catalogs` imports: no glob path matching,
    // with the deep-freeze of loaded modules (each export read guarded, for cyclic imports).
    // Measured 447 B + 1%.
    name: "@typedintl/core/split (splitCatalogByNamespace)",
    entry: "packages/typedintl/dist/split/index.js",
    exports: ["splitCatalogByNamespace"],
    maxGzipBytes: 452,
  },
  {
    // A server renders the hints: browser bundles import the stub below instead. With the
    // development warning for names the chunk map does not know. Measured 692 B + 1%.
    name: "@typedintl/core/split (namespacePreloadLinks)",
    entry: "packages/typedintl/dist/split/index.js",
    exports: ["namespacePreloadLinks"],
    maxGzipBytes: 699,
  },
  {
    // What a browser bundle gets for an isomorphic `head` that renders the hints: a stub
    // (117 B raw; gzip's framing makes it 122 B).
    name: "@typedintl/core/split/chunks",
    entry: "packages/typedintl/dist/split/chunks/index.js",
    maxGzipBytes: 124,
  },
  {
    name: "@typedintl/core/providers/next/proxy",
    entry: "packages/typedintl/dist/providers/next/proxy.js",
    maxGzipBytes: 3410,
    allowImports: ["node:*"],
  },
  {
    // Every export of the subpath, as an app that imports `*` (or a bundler that cannot shake it)
    // bundles it.
    name: "@typedintl/core/errors",
    entry: "packages/typedintl/dist/errors/index.js",
    maxGzipBytes: 17510,
  },
  {
    name: "typedintl/errors (1 adapter)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createErrorResolver", "structuredCodeAdapter"],
    maxGzipBytes: 2720,
  },
  {
    name: "typedintl/errors (client)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createErrorClient", "errorMessages"],
    // Includes Retry-After parsing, status-based `retryable`, gRPC `domain` codes, the in-process
    // `ProblemError` wire form and `toFormErrors` prefixes + `unmatched` (~290 B), and the wire
    // hardening: linear field-path parsing with caps, id checks, `money` field filtering and
    // unknown-enum fallback (~190 B).
    maxGzipBytes: 6490,
  },
  {
    name: "typedintl/errors (contract)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["defineErrors", "p", "validationCodes"],
    // The registry validator is dev-only: esbuild defines NODE_ENV=production (browser + minify).
    // Includes the `validation.{greater_than,less_than,min_date,max_date}` preset codes (~20 B).
    maxGzipBytes: 1400,
  },
  {
    name: "typedintl/errors (server)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createProblems", "defineErrors", "p", "validationCodes"],
    // Production wire safety: declared-only encoding, param checks, never-throw rendering.
    // Includes the date / exclusive / bigint issue mapping and the new preset codes (~210 B), and
    // type-checked encoding with `validateParams: false` plus field-path hardening (~100 B).
    maxGzipBytes: 5600,
  },
  {
    name: "typedintl/forms (core helpers)",
    entry: "packages/typedintl/dist/forms/index.js",
    exports: ["formatError", "applyTanStackApiErrors"],
    // Includes the non-issue object guard in formatError (~20 B), and `onUntranslated` with the
    // error, code and text it receives (~60 B). Measured 2181 B + 1%.
    // 0.2.1, +~20 B: several translators tried in order (`createFormErrorFormatter([t, tShared])`). Measured 2220 B + 1%.
    maxGzipBytes: 2250,
  },
  {
    // Every export: the Zod, Valibot, TanStack Form, React Hook Form and Conform helpers.
    name: "@typedintl/core/forms",
    entry: "packages/typedintl/dist/forms/index.js",
    // 0.2.1, +~10 B: several translators tried in order (`createFormErrorFormatter([t, tShared])`). Measured 4692 B + 1%.
    maxGzipBytes: 4740,
  },
  {
    // A typical React SPA: createIntl with the built-in simple syntax plus the provider and hooks.
    name: "app: core + React provider + simple",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createIntl", "simpleSyntax"],
    also: [
      {
        entry: "packages/typedintl/dist/providers/react/index.js",
        exports: ["IntlProvider", "useLocale", "useTranslations"],
      },
    ],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~30 B: `<IntlProvider namespaceSet>` records what `useTranslations` renders, per request.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~40 B: the React 18 error names unloaded split namespaces too (a namespace string threw a
    // promise-only message).
    // +~10 B: `has()` never calls `onMissing`.
    // 0.2.0 combined (#77 + #78 + #79): measured 4665 B, ~1% headroom.
    // 0.2.1, +~50 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`); `useTranslations` reports the namespaces mounted components read, which a split locale switch loads. Measured 4770 B + 1%.
    maxGzipBytes: 4820,
  },
  {
    // An ICU app that passes the precompiled `icuSyntax` to `createIntl` from the core entry: the
    // simple syntax (the default) is bundled too. Compare with the next budget.
    name: "app: createIntl + icuSyntax (ICU precompiled)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createIntl"],
    also: [
      {
        entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
        exports: ["icuSyntax"],
      },
    ],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // 0.2.0 combined (#77 + #78 + #79): measured 7080 B, ~1% headroom.
    maxGzipBytes: 7160,
  },
  {
    // `createIntl` from the ICU entry defaults to its `icuSyntax`: no simple syntax (~0.6 KB less).
    name: "app: createIntl (ICU precompiled)",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    exports: ["createIntl"],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // 0.2.0 combined (#77 + #78 + #79): measured 6451 B, ~1% headroom.
    // 0.2.1, +~20 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 6535 B + 1%.
    maxGzipBytes: 6610,
    forbidInputs: [
      "node_modules/@formatjs/icu-messageformat-parser/",
      "node_modules/@formatjs/icu-skeleton-parser/",
    ],
  },
  {
    // `defineI18n` + React from the ICU entry (`createReactI18n(defineI18n(...))`), as an ICU React
    // app writes it; compare with `typedintl/providers/react (defineI18n)` plus `icuSyntax`.
    name: "app: defineI18n + React (ICU precompiled)",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    exports: ["defineI18n"],
    also: [
      {
        entry: "packages/typedintl/dist/providers/react/index.js",
        exports: ["createReactI18n"],
      },
    ],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~40 B: the React 18 error names unloaded split namespaces too (a namespace string threw a
    // promise-only message).
    // 0.2.0 combined (#77 + #78 + #79): measured 9423 B, ~1% headroom.
    // 0.2.1, +~20 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`); `useTranslations` reports the namespaces mounted components read, which a split locale switch loads. Measured 9539 B + 1%.
    maxGzipBytes: 9640,
    forbidInputs: ["dist/testing/"],
  },
  {
    // The same app with `defineI18n` from the React entry and `syntax: icuSyntax`.
    name: "app: React defineI18n + icuSyntax (ICU precompiled)",
    entry: "packages/typedintl/dist/providers/react/index.js",
    exports: ["defineI18n"],
    also: [
      {
        entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
        exports: ["icuSyntax"],
      },
    ],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // +~40 B: the React 18 error names unloaded split namespaces too (a namespace string threw a
    // promise-only message).
    // 0.2.0 combined (#77 + #78 + #79): measured 10046 B, ~1% headroom.
    // 0.2.1, +~10 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`); `useTranslations` reports the namespaces mounted components read, which a split locale switch loads. Measured 10161 B + 1%.
    maxGzipBytes: 10270,
  },
  {
    name: "app: errors client + bindErrors",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["bindErrors", "createErrorClient", "errorMessages"],
    maxGzipBytes: 6520,
  },
];

/** The READMEs that carry the generated size table (same table in both). */
const README_FILES = ["README.md", "packages/typedintl/README.md"];

/** Gzip size of a budget, by name, as README text (`2.9 KB`). */
type SizeOf = (budget: string) => string;

interface ReadmeRow {
  readonly path: string;
  readonly what: (size: SizeOf) => string;
  /** Gzip column; a dash for entries that add no runtime code to an app bundle. */
  readonly gzip: (size: SizeOf) => string;
}

const NO_RUNTIME = (): string => "–";

const README_ROWS: readonly ReadmeRow[] = [
  {
    path: "@typedintl/core",
    what: (size) =>
      `\`defineI18n\` (${size("typedintl (defineI18n)")} with \`glob\`), \`createIntl\` (${size("typedintl (createIntl)")} alone), \`messagesOf\`, \`msg\`, \`composeCatalogs\`, \`simpleSyntax\`, types`,
    gzip: (size) => size("typedintl (full barrel)"),
  },
  {
    path: "@typedintl/core/config",
    what: () => "`defineConfig` for a `typedintl.config.ts` that the app and the CLI share",
    gzip: (size) => size("@typedintl/core/config"),
  },
  {
    path: "@typedintl/core/intl",
    what: () =>
      "Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes) and `selectPlural`",
    gzip: (size) => size("@typedintl/core/intl"),
  },
  {
    path: "@typedintl/core/server",
    what: () =>
      "`detectLocale`, `createLocaleMiddleware`, `runWithLocale`, `Vary` and cookie helpers",
    gzip: (size) => size("@typedintl/core/server"),
  },
  {
    path: "@typedintl/core/server/hono",
    what: (size) =>
      `Hono \`i18nMiddleware\` and \`problemHandler\` (${size("typedintl/server/hono (problemHandler)")} alone) for \`createProblems\` errors`,
    gzip: (size) => size("@typedintl/core/server/hono"),
  },
  {
    path: "@typedintl/core/seo",
    what: () => "`defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`",
    gzip: (size) => size("@typedintl/core/seo"),
  },
  {
    path: "@typedintl/core/syntax/icu",
    what: (size) =>
      `\`icuSyntax\`, \`createICUSyntax\`, \`parseICU\`; \`createIntl\` and \`defineI18n\` defaulting to \`icuSyntax\`, without the simple syntax (\`createIntl\` precompiled: ${size("app: createIntl (ICU precompiled)")}, vs ${size("app: createIntl + icuSyntax (ICU precompiled)")} from \`@typedintl/core\`)`,
    gzip: (size) => size("@typedintl/core/syntax/icu"),
  },
  {
    path: "@typedintl/core/syntax/icu/runtime",
    what: () =>
      "`createICURuntimeSyntax` for messages precompiled by `typedintl compile` (no ICU parser)",
    gzip: (size) => size("@typedintl/core/syntax/icu/runtime"),
  },
  {
    path: "@typedintl/core/syntax/icu/precompiled",
    what: () =>
      "What the Vite and Next.js plugins alias `@typedintl/core/syntax/icu` to: the same API, reading messages they precompiled (no ICU parser)",
    gzip: (size) => size("@typedintl/core/syntax/icu/precompiled"),
  },
  {
    path: "@typedintl/core/syntax/icu/build",
    what: () => "`packCompiled` and `ICU_PACKED_VERSION` for build tools (build time only)",
    gzip: NO_RUNTIME,
  },
  {
    path: "@typedintl/core/syntax/i18next",
    what: () => "`i18nextSyntax`, `createI18nextSyntax`",
    gzip: (size) => size("@typedintl/core/syntax/i18next"),
  },
  {
    path: "@typedintl/core/providers/react",
    what: (size) =>
      `\`createReactIntl\`, \`createReactI18n\`, \`IntlProvider\`, \`useTranslations\`, \`useLocale\`, \`T\`, \`useNow\`; \`defineI18n\` (${size("typedintl/providers/react (defineI18n)")})`,
    gzip: (size) => size("@typedintl/core/providers/react"),
  },
  {
    path: "@typedintl/core/providers/next",
    what: () => "`createNextIntl`, localized `Link` and navigation (server and client entries)",
    gzip: (size) =>
      `${size("@typedintl/core/providers/next/client")} client, ${size("@typedintl/core/providers/next/server")} server`,
  },
  {
    path: "@typedintl/core/providers/tanstack-start",
    what: () =>
      "`localeMiddleware` and `localeFunctionMiddleware` for TanStack Start requests and server functions; `setupNamespaceHydration` for split namespaces",
    gzip: (size) => size("@typedintl/core/providers/tanstack-start"),
  },
  {
    path: "@typedintl/core/split",
    what: () =>
      "`splitNamespaces`, `splitCatalog`, `createNamespaceSet`, `hydrateNamespaces`, `namespacePreloadLinks`: load only the namespaces a page renders, with SSR hydration and preload hints",
    gzip: (size) => `${size("@typedintl/core/split")} with \`defineI18n\``,
  },
  {
    path: "@typedintl/core/split/chunks",
    what: () =>
      "`namespacePreloadLinks(namespaces)` bound to the chunks the Vite plugin recorded, for the server's `<head>`; a stub that returns no links in the browser",
    gzip: (size) => size("@typedintl/core/split/chunks"),
  },
  {
    path: "@typedintl/core/providers/next/proxy",
    what: () =>
      "`createProxy`: locale detection and redirects for a Next.js `proxy.ts` (or `middleware.ts`)",
    gzip: (size) => size("@typedintl/core/providers/next/proxy"),
  },
  {
    path: "@typedintl/core/errors",
    what: (size) =>
      `Error contract: \`defineErrors\` (${size("typedintl/errors (contract)")}), \`createProblems\` (${size("typedintl/errors (server)")} with the contract), \`createErrorClient\` (${size("typedintl/errors (client)")}); \`createErrorResolver\` with one wire adapter (${size("typedintl/errors (1 adapter)")})`,
    gzip: (size) =>
      `${size("typedintl/errors (contract)").replace(" KB", "")} to ${size("typedintl/errors (client)")}`,
  },
  {
    path: "@typedintl/core/forms",
    what: () =>
      "Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)",
    gzip: (size) => size("typedintl/forms (core helpers)"),
  },
  {
    path: "@typedintl/core/testing",
    what: (size) =>
      `\`createTranslationMock\` / \`createTypedTranslationMock\` for component tests: echoes keys or fixture messages, renders tags, answers every translator member; \`createTestIntl\` (${size("typedintl/testing (createTestIntl)")}), an instance that records misses`,
    gzip: (size) => size("@typedintl/core/testing"),
  },
  {
    path: "@typedintl/core/schema/*",
    what: () => "JSON Schema for error registry files (`errors-registry-1.json`), for editors",
    gzip: NO_RUNTIME,
  },
];

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function sizeTable(size: SizeOf): string {
  const rows = README_ROWS.map(
    (row) => `| \`${row.path}\` | ${row.what(size)} | ${row.gzip(size)} |`,
  );
  return ["| Import | What it gives you | Gzip |", "| --- | --- | --- |", ...rows].join("\n");
}

interface Measured {
  readonly ok: boolean;
  readonly line: string;
  readonly gzipBytes?: number;
}

async function measureBudget(item: SizeBudget): Promise<Measured> {
  const absEntry = resolve(process.cwd(), item.entry);
  if (!existsSync(absEntry)) {
    return { ok: false, line: `${item.name.padEnd(40)} MISSING: ${item.entry}` };
  }

  const external = EXTERNAL;
  const result = await build(
    item.exports === undefined
      ? {
          entryPoints: [absEntry],
          bundle: true,
          format: "esm",
          minify: true,
          treeShaking: true,
          write: false,
          metafile: true,
          external,
        }
      : {
          stdin: {
            contents: [{ entry: item.entry, exports: item.exports }, ...(item.also ?? [])]
              .map((part) => `export { ${part.exports.join(", ")} } from "./${part.entry}";`)
              .join("\n"),
            resolveDir: process.cwd(),
            loader: "js",
          },
          bundle: true,
          format: "esm",
          minify: true,
          treeShaking: true,
          write: false,
          metafile: true,
          external,
        },
  );

  const output = result.outputFiles[0];
  if (!output) {
    return { ok: false, line: `${item.name.padEnd(40)} EMPTY OUTPUT` };
  }

  const inputs = Object.keys(result.metafile.inputs);
  const leaked = (item.forbidInputs ?? []).filter((forbidden) =>
    inputs.some((input) => input.includes(forbidden)),
  );
  if (leaked.length > 0) {
    return { ok: false, line: `${item.name.padEnd(40)} BUNDLES FORBIDDEN: ${leaked.join(", ")}` };
  }

  const imported = Object.values(result.metafile.outputs).flatMap((meta) =>
    meta.imports.filter((entry) => entry.external === true).map((entry) => entry.path),
  );
  const unexpected = imported.filter((path) => {
    const group = importGroup(path);
    return group !== undefined && !(item.allowImports ?? []).includes(group);
  });
  if (unexpected.length > 0) {
    return {
      ok: false,
      line: `${item.name.padEnd(40)} IMPORTS SERVER-ONLY: ${[...new Set(unexpected)].join(", ")}`,
    };
  }

  const minBytes = output.contents.byteLength;
  const gzipBytes = gzipSync(output.contents, { level: 9 }).byteLength;
  const ok = gzipBytes <= item.maxGzipBytes;

  return {
    ok,
    gzipBytes,
    line:
      item.name.padEnd(40) +
      `${minBytes} B`.padStart(12) +
      `${gzipBytes} B`.padStart(12) +
      `${item.maxGzipBytes} B`.padStart(12) +
      `  ${ok ? "PASS" : "FAIL"}`,
  };
}

/** Newest (`newest`) or oldest modification time of the files under `dir` matching `keep`. */
function mtimeOf(dir: string, keep: (file: string) => boolean, newest: boolean): number {
  let found = newest ? 0 : Infinity;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !keep(entry.name)) continue;
    const time = statSync(join(entry.parentPath, entry.name)).mtimeMs;
    found = newest ? Math.max(found, time) : Math.min(found, time);
  }
  return found;
}

/**
 * The packages whose `dist` is measured (`@typedintl/core` bundles `@typedintl/shared`), and
 * whether a source file is newer than that `dist`. Measuring a stale build (another branch's, or
 * one from before an edit) writes tables CI cannot reproduce: build first.
 */
function staleBuilds(): string[] {
  return ["packages/typedintl", "packages/shared"].filter((pkg) => {
    const dist = resolve(pkg, "dist");
    if (!existsSync(dist)) return true;
    const built = mtimeOf(dist, (file) => file.endsWith(".js"), false);
    const edited = mtimeOf(resolve(pkg, "src"), () => true, true);
    return edited > built;
  });
}

async function main(): Promise<void> {
  const outdated = staleBuilds();
  if (outdated.length > 0) {
    console.error(
      `The build of ${outdated.join(", ")} is older than its sources: run \`pnpm build\` before \`pnpm check:sizes\`.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    "Subpath".padEnd(40) +
      "Minified".padStart(12) +
      "Gzipped".padStart(12) +
      "Budget".padStart(12) +
      "  Status",
  );
  console.log("-".repeat(74));

  const results = await Promise.all(BUDGETS.map((budget) => measureBudget(budget)));
  for (const res of results) {
    console.log(res.line);
  }

  if (results.some((res) => !res.ok)) {
    process.exitCode = 1;
    return;
  }

  const bytes = new Map(BUDGETS.map((budget, idx) => [budget.name, results[idx]?.gzipBytes]));
  const size: SizeOf = (name) => {
    const measured = bytes.get(name);
    if (measured === undefined)
      throw new Error(`[typedintl] check-sizes: no budget named "${name}"`);
    return formatKb(measured);
  };
  const write = process.argv.includes("--write");
  const stale = syncReadmes(
    README_FILES,
    (content, file) =>
      replaceInline(
        replaceBlock(content, file, "sizes", sizeTable(size)),
        file,
        "size:core",
        size("typedintl (createIntl)"),
      ),
    write,
  );
  if (stale.length === 0) return;
  if (write) {
    console.log(`\nUpdated the size table in ${stale.join(", ")}`);
  } else {
    console.error(
      `\nThe size table is stale in ${stale.join(", ")}: run \`pnpm check:sizes --write\``,
    );
    process.exitCode = 1;
  }
}

await main();
