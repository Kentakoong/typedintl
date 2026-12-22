import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Metafile } from "esbuild";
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
  /**
   * Text that must not appear in the minified bundle (compared in lower case). Input paths cannot
   * tell server code from client code inside a shared chunk, so this names what only the server
   * code holds: an import of a Node module, a header it reads, an error message it throws.
   */
  forbidCode?: readonly string[];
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

/**
 * What only server code or the Node and Worker words readers hold. A browser entry (a client
 * import of the root, `/namespace` or `/intl`) bundles none of it, in every minified byte.
 */
const SERVER_CODE = [
  "node:",
  "asynclocalstorage",
  "accept-language",
  "x-typedintl-locale",
  "this server was built with",
  "this worker reads its words",
  "the assets answered",
  "cloudflare:workers",
];

/** Chunks of `dist` that only server code is in (their names carry a content hash). */
const SERVER_CHUNKS = ["dist/detect-", "dist/context-", "dist/route-"];

const BUDGETS: readonly SizeBudget[] = [
  {
    name: "typedintl (createIntl)",
    forbidCode: SERVER_CODE,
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
    // 0.4.0, +~310 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 4164 B + 1%.
    // 0.4.0 review, +~55 B: a namespace scoped from a scoped translator scopes from the root (its words are at its id). Measured 4222 B + 1%.
    // 0.4.0, +~135 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 4404 B + 1%.
    // 0.6.0, +~145 B: `t()` contains a throwing `onMissing` or `missing` function and logs each distinct error once (~125 B), and `t.map` items leave out `then` (~20 B). Measured 4583 B + 1%.
    // 0.6.0, runtime safety nets: the default `missing` reads `NODE_ENV` at run time ("" in production), and `t.list()` items fall back along the chain before ""; the development param check (`strictParams`) leaves nothing. Measured 4704 B + 1%.
    // 0.6.0, +~580 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 5296 B + 1%.
    // +~15 B: probe renders of the error client report nothing (a shared `quietly` guard on `onMissing`). Measured 5363 B + 1%.
    maxGzipBytes: 5420,
  },
  {
    name: "typedintl (defineI18n)",
    forbidInputs: SERVER_CHUNKS,
    forbidCode: SERVER_CODE,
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
    // 0.4.0, +~350 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 7258 B + 1%.
    // 0.4.0, +~140 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 7474 B + 1%.
    // 0.6.0, +~145 B: `t()` contains a throwing `onMissing` or `missing` function and logs each distinct error once (~125 B), and `t.map` items leave out `then` (~20 B). Measured 7649 B + 1%.
    // +~370 B: `ready()` reads `zh-TW, zh` in Traditional Chinese (~70 B), writes the cookie's `domain`, `path`, `secure` and `sameSite` (~80 B) and checks them at setup as the server does (~220 B; `syncTabs` is not here, it has its own subpath). Measured 8110 B + 1%.
    // 0.6.0, -~230 B: the cookie check at setup runs in development only, so client bundles drop it. Measured 7880 B + 1%.
    // +~35 B: a language the user picks while `ready()` loads the first locale is stored, the locale active before it too, through the instance's switch hook. Measured 7983 B + ~0.5%.
    // 0.6.0, +~590 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 8586 B + 1%.
    maxGzipBytes: 8680,
  },
  {
    // defineI18n only bundles the simple syntax; the ICU parser is opt-in (`syntax: icuSyntax`).
    name: "typedintl (full barrel)",
    forbidInputs: SERVER_CHUNKS,
    forbidCode: SERVER_CODE,
    entry: "packages/typedintl/dist/core/index.js",
    // Includes `messagesOf` (~30 B with the core already bundled) and `glob()`'s path matching.
    // Includes the allocation-free lookups of `createIntl` (~90 B).
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // +~50 B: split namespaces' on-demand fallbacks (a load skips the fallbacks the split source
    // defers; the source reads stored catalogs to find the ones a page needs).
    // 0.2.1, +~10 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 7361 B + 1%.
    // 0.4.0, +~520 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 7885 B + 1%.
    // 0.4.0 review, +~110 B: `defaultWords(namespace)` (~85 B, the default-locale words, synchronously) and the loads `loadWithWords` collects (~25 B). Measured 8054 B + 1%.
    // 0.4.0, -~27 B: development warnings no longer leave code behind in production (the render-load warning, the `errors` and undeclared-locale checks). Measured 8027 B + 1%.
    // 0.4.0, +~140 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 8197 B + 1%.
    // 0.6.0, +~665 B: the `createIntl` additions (~145 B), and the new exports `createMissingReporter` (~460 B) and `escapingSyntax` (~60 B with the core bundled). Measured 8891 B + 1%.
    // +~370 B: the `defineI18n` additions: `ready()` reads `zh-TW, zh` in Traditional Chinese (~70 B), writes the cookie's `domain`, `path`, `secure` and `sameSite` (~80 B) and checks them at setup as the server does (~220 B). Measured 9264 B + 1%.
    // 0.6.0, -~220 B: the same cookie check, left out of production. Measured 9121 B + 1%.
    // +621 B: the browser-safe locale cookie helpers (`serializeLocaleCookie`, `localeCookie`, ~760 B alone, see below) and `persist.initial`. Measured 9739 B + 1%.
    // +~35 B: a language the user picks while `ready()` loads the first locale is stored, the locale active before it too, through the instance's switch hook. Measured 9861 B + ~0.5%.
    // 0.6.0, +~580 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 10450 B + 1%.
    // 0.7.0, +~1025 B: the new exports `matchLocale` and `canonicalizeLocale` (~1320 B alone, see `typedintl (matchLocale)`; the core's own code shares part of it). Measured 11522 B + 1%.
    maxGzipBytes: 11640,
  },
  {
    // An opt-in `onMissing`: bundled only by an app that imports it.
    name: "typedintl (createMissingReporter)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createMissingReporter"],
    maxGzipBytes: 536,
  },
  {
    // Opt-in HTML escaping of arguments, wrapping a syntax: `createIntl` carries none of it.
    name: "typedintl (escapingSyntax)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["escapingSyntax"],
    maxGzipBytes: 305,
  },
  {
    // The locale cookie in the browser (`document.cookie = serializeLocaleCookie(...)`) or for a
    // cookie collector: no `node:` import, so a client bundle can import it.
    name: "typedintl (locale cookie helpers)",
    forbidInputs: SERVER_CHUNKS,
    forbidCode: SERVER_CODE,
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["serializeLocaleCookie", "localeCookie"],
    // Measured 775 B + 1%.
    maxGzipBytes: 785,
  },
  {
    // Strict matching of a stored locale in browser code; `defineI18n` carries none of it.
    name: "typedintl (matchLocale)",
    forbidCode: SERVER_CODE,
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["matchLocale", "canonicalizeLocale"],
    // No `cookie`, header or `node:*` code: the matching is the module `/server` reads too.
    forbidInputs: ["node_modules/cookie", "/server/", ...SERVER_CHUNKS],
    // Measured 1323 B + 1%.
    // +~44 B: a strict tag that is exactly a supported locale matches before the script rule. Measured 1367 B.
    maxGzipBytes: 1385,
  },
  {
    name: "@typedintl/core/config",
    entry: "packages/typedintl/dist/config/index.js",
    exports: ["defineConfig"],
    maxGzipBytes: 200,
  },
  {
    // `extendConfig`: a config that extends a base.
    name: "@typedintl/core/config (extendConfig)",
    entry: "packages/typedintl/dist/config/index.js",
    exports: ["extendConfig"],
    maxGzipBytes: 650,
  },
  {
    // What every catalog module the plugins verified imports: `trustedCatalog` alone, so catalog
    // chunks never pull the `@typedintl/core` barrel.
    name: "@typedintl/core/trust",
    entry: "packages/typedintl/dist/trust/index.js",
    maxGzipBytes: 120,
  },
  {
    // `syncTabs`: kept out of `defineI18n`, so an app that does not sync tabs pays nothing.
    name: "@typedintl/core/tabs",
    entry: "packages/typedintl/dist/tabs/index.js",
    // Measured 664 B + 1%: 435 B before `announce()`, `announce: "manual"`, `follow`, the tab id
    // (kept on the realm, for every copy of the module) that keeps a tab's own handles from
    // following each other, and a `follow` that switches after it resolved (its mark ends at
    // the user's next click or key press, so no change of the user's is left unannounced).
    maxGzipBytes: 671,
  },
  {
    name: "@typedintl/core/intl",
    entry: "packages/typedintl/dist/intl/index.js",
    // The formatters and `selectPlural`: the range helpers below are separate exports, so an app
    // that never writes a range does not ship them.
    exports: ["createIntlFormatters", "selectPlural"],
    // Includes `selectPlural` (~230 B): cached `Intl.PluralRules` with memoized counts.
    // +~45 B: `cache.clear()` drops the identity tier too (the cache counts its clears).
    // +~80 B: a locale tag Intl cannot read is left out of the list, English standing in when none
    // is left (`selectPlural` too).
    maxGzipBytes: 2573,
  },
  {
    // `formatNumberRange`, `formatDateRange` and `formatDuration` (with its per-unit fallback):
    // standalone exports of `/intl`, each shaken out when unused.
    name: "@typedintl/core/intl (ranges)",
    entry: "packages/typedintl/dist/intl/index.js",
    exports: [
      "formatNumberRange",
      "formatDateRange",
      "formatDuration",
      "joinRange",
      "rangeSeparator",
    ],
    // Measured alone: it includes the Intl cache `/intl` also holds (~1.2 KB), so the cost of the
    // helpers on top of an app that already formats is a fraction of this.
    // +~190 B: the range `separator` option; +~100 B: per-unit duration widths, and zero written
    // in the smallest unit given. +~80 B: `joinRange`; +~75 B: plain spaces with a separator, and
    // `formatDuration`'s native path reading a malformed locale tag as the getters do.
    // +~507 B: `rangeSeparator` (also read by `joinRange`, which got ~40 B smaller), the hour padding of
    // a range in the digits of its numbering system, and a label for each end across a
    // daylight-saving change. Measured 2733 B.
    // +118 B: the second end of such a range writes its time and label alone when both ends fall
    // on the same date. Measured 2851 B + ~1%.
    maxGzipBytes: 2880,
  },
  {
    name: "@typedintl/core/server",
    entry: "packages/typedintl/dist/server/index.js",
    // +~1 KB: `resolveLocaleRoute` (base path, redirect, ignored paths and files), the `basePath` of detection, a `preferred` function in `createLocaleMiddleware` (not asked for ignored paths), `serializeLocaleCookie`, the `SameSite=None` check, and the `zh-TW, zh` script rule. Measured 4329 B + 1%.
    // 0.6.0, +~55 B: the request locale's store is one per realm (`Symbol.for`), shared with a route's reads (the loads the plugin adds before a route's code runs). Measured 4419 B + 1%.
    // +~249 B: files are known static extensions (images, fonts, audio and video, archives, `.html`, `.csv`, scripts), not any dot (~132 B for the list), a `preferred` that throws, rejects or answers a non-string falls back to detection and is logged (~85 B), and the cookie check refuses an unknown `sameSite` (~30 B). Measured 4671 B.
    // +168 B: more file extensions (documents, video, audio, archives, feeds) and the logged non-string `preferred`.
    // +119 B: routing reads escapes of unreserved characters decoded (`/%74h/x` is `/th/x`) and redirects an encoded locale segment to its plain spelling. Measured 4958 B + 1%.
    // An encoded-spelling redirect is private, and an explicit pathname with a dot segment is resolved. Measured 5056 B + ~0.5%.
    // +145 B: `localeCookie` (the cookie for a cookie collector), and `_` read as `-` in a tag from outside. Measured 5200 B + ~0.5%.
    maxGzipBytes: 5225,
    allowImports: ["node:*"],
  },
  {
    name: "@typedintl/core/server/hono",
    entry: "packages/typedintl/dist/server/hono/index.js",
    exports: ["i18nMiddleware"],
    // +~1 KB: routing (`resolveLocaleRoute`), `preferred` (not asked for ignored paths), the cookie check at setup, and the `zh-TW, zh` script rule. Measured 4110 B + 1%.
    // 0.6.0, +~55 B: the request locale's store is one per realm, shared with a route's reads. Measured 4202 B + 1%.
    // +~252 B: as `@typedintl/core/server` (static file extensions, the `preferred` fallback, the `sameSite` check). Measured 4463 B.
    // +167 B: as `@typedintl/core/server`: more file extensions and the logged non-string `preferred`.
    // +110 B: as `@typedintl/core/server`: escapes of unreserved characters read decoded. Measured 4740 B + 1%.
    // An encoded-spelling redirect is private, and an explicit pathname with a dot segment is resolved. Measured 4839 B + ~0.5%.
    maxGzipBytes: 4865,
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
    // 0.6.0, +~190 B: ICU templates are formatted from their IR without building an output list, plain `{name}` arguments read inline (~1.8x faster interpolation, plural, select and rich text). Measured 12051 B + 1%.
    maxGzipBytes: 12180,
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
    // `registerCompiled` / `hasCompiled`: the build plugins' realm-global registry, which accepts
    // verbose IR and the packed format (the packed decoder itself tree-shakes away here).
    maxGzipBytes: 810,
  },
  {
    // The build plugins alias `@typedintl/core/syntax/icu` here: same API, IR from the global registry.
    name: "@typedintl/core/syntax/icu/precompiled",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    // The adapter; the entry's `createIntl` / `defineI18n` are measured as apps below.
    exports: ["createICUSyntax", "icuSyntax", "parseICU", "ICUSyntaxError", "ICU_COMPILED_VERSION"],
    // Includes the lazy packed-format decoder (~0.9 KB with its registry code): it saves ~10-25 B
    // gzip per message.
    // 0.6.0, +~160 B: ICU templates are formatted from their IR without building an output list, plain `{name}` arguments read inline (~1.8x faster interpolation, plural, select and rich text). Measured 4018 B + 1%.
    maxGzipBytes: 4060,
    forbidInputs: [
      "node_modules/@formatjs/icu-messageformat-parser/",
      "node_modules/@formatjs/icu-skeleton-parser/",
    ],
  },
  {
    // One message outside an instance (an error page, a Worker), as the build plugins alias it.
    name: "typedintl/syntax/icu/precompiled (formatMessage)",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    exports: ["formatMessage"],
    // 0.6.0, +~150 B: ICU templates are formatted from their IR without building an output list, plain `{name}` arguments read inline (~1.8x faster interpolation, plural, select and rich text). Measured 4088 B + 1%.
    maxGzipBytes: 4130,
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
    // 0.4.0 review, +~125 B: mocks take namespace imports (`createTranslationMock({ namespace: checkout })`, `t.scope(checkout, subtree)`, `useTranslations(checkout, subtree)`). Measured 1946 B + 1%.
    // 0.6.0, +~170 B: the simple syntax marks the templates it outputs as written, which `t()` then returns without formatting, and finds each template's placeholders once (~2.5x faster interpolation). Measured 2133 B + 1%.
    maxGzipBytes: 2160,
  },
  {
    // `createIntl` and the miss recorder (tests only).
    name: "typedintl/testing (createTestIntl)",
    entry: "packages/typedintl/dist/testing/index.js",
    exports: ["createTestIntl"],
    // 0.2.0 combined (#77 + #78 + #79): measured 3858 B, ~1% headroom.
    // 0.2.1, +~20 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 3923 B + 1%.
    // 0.4.0, +~320 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 4246 B + 1%.
    // 0.4.0 review, +~55 B: a namespace scoped from a scoped translator scopes from the root (its words are at its id). Measured 4302 B + 1%.
    // 0.4.0, +~135 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 4481 B + 1%.
    // 0.6.0, +~145 B: `t()` contains a throwing `onMissing` or `missing` function and logs each distinct error once (~125 B), and `t.map` items leave out `then` (~20 B). Measured 4663 B + 1%.
    // 0.6.0, runtime safety nets: the default `missing` reads `NODE_ENV` at run time ("" in production), and `t.list()` items fall back along the chain before ""; the development param check (`strictParams`) leaves nothing. Measured 4799 B + 1%.
    // 0.6.0, +~480 B: the miss recorder under `createTestIntl` (`strict`, `verify()`, typed events, `MissError`). Measured 5372 B + 1%.
    // 0.6.0, +~580 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 5958 B + 1%.
    // +~5 B: the quiet guard on `onMissing` (see createIntl). Measured 6022 B + 1%.
    maxGzipBytes: 6085,
  },
  {
    name: "@typedintl/core/syntax/i18next",
    entry: "packages/typedintl/dist/syntax/i18next/index.js",
    // Includes `selectPlural` with its memo.
    // +~10 B: 1% headroom (`createI18nextSyntax` takes `cacheSize`).
    // +~83 B: `selectPlural` reads a malformed locale tag as English, as the Intl getters do.
    maxGzipBytes: 1273,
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
    // 0.4.0, +~80 B: `useTranslations(namespace, subtree)` and the hook that waits for a namespace-valued errors binding. Measured 1513 B + 1%.
    // 0.4.0 review, +~75 B: `useTranslations` calls `use()` on every render, a settled thenable when nothing loads (~45 B), and a new controlled locale starts its words before the render (~30 B). Measured 1589 B + 1%.
    // 0.6.0, +~80 B: one React context per realm, under a `Symbol.for` key, shared by every copy of the package. Measured 1637 B + 1%.
    maxGzipBytes: 1655,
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
    // 0.4.0, +~460 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 7357 B + 1%.
    // 0.4.0 review, +~90 B: `use()` on every render (~55 B) and a new controlled locale starting its words before the render (~35 B). Measured 7515 B + 1%.
    // 0.4.0, -~30 B: development warnings no longer leave code behind in production (the render-load warning, the `errors` and undeclared-locale checks). Measured 7485 B + 1%.
    // 0.4.0, +~140 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 7658 B + 1%.
    // 0.6.0, +~220 B: the `createIntl` additions (~145 B) and one React context per realm (~80 B). Measured 7879 B + 1%.
    // +~370 B: the `defineI18n` additions: `ready()` reads `zh-TW, zh` in Traditional Chinese (~70 B), writes the cookie's `domain`, `path`, `secure` and `sameSite` (~80 B) and checks them at setup as the server does (~220 B). Measured 8251 B + 1%.
    // +~55 B: `useErrorClient` loads every namespace of an error namespace list.
    // +~224 B: error namespace lists in `defineI18n` and `useErrorClient`, which waits for, keeps
    // and records every namespace of the list. Measured 8475 B + 1%.
    // +~35 B: a language the user picks while `ready()` loads the first locale is stored, the locale active before it too, through the instance's switch hook. Measured 8349 B + ~0.5%.
    // 0.6.0, +~590 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 8952 B + 1%.
    // +~75 B: `useErrorClient` waits for a registry given as a loader and renders again when it arrives. Measured 9124 B.
    // +~120 B: `useErrorClient` re-renders when a registry given as a loader arrives, and `{ suspense: true }` waits for it (React 19, an attempt per binding). Measured 9244 B.
    // Raised: the error namespaces' loading moved into the error-client hook module and `useErrorClient` reads a loader's client as not ready on the server and while hydrating. Measured 9304 B + 1%.
    // Raised again: a held client follows the real one once hydration is over, and the hook names itself in its React 18 error. Measured 9457 B + 1%.
    maxGzipBytes: 9472,
    forbidInputs: ["dist/testing/"],
  },
  {
    // One helper of `/intl` is one helper: `joinSentences` and `sentenceSeparator` read no `Intl`
    // object, so a bundle that imports them holds none of the formatter pool or the plural cache.
    name: "@typedintl/core/intl (joinSentences)",
    entry: "packages/typedintl/dist/intl/index.js",
    exports: ["joinSentences", "sentenceSeparator"],
    forbidInputs: ["dist/plural-", "dist/dist-"],
    forbidCode: ["intl."],
    // Measured 182 B + ~1%.
    maxGzipBytes: 192,
  },
  {
    // `getDisplayName`, `compactWhenAbbreviated` and `enDash`: standalone exports of `/intl`, each
    // shaken out when unused. Measured alone with the Intl cache they read.
    name: "@typedintl/core/intl (names, compact, enDash)",
    entry: "packages/typedintl/dist/intl/index.js",
    exports: ["getDisplayName", "compactWhenAbbreviated", "enDash"],
    // Measured 1133 B + ~1%.
    maxGzipBytes: 1145,
  },
  {
    name: "@typedintl/core/seo",
    entry: "packages/typedintl/dist/seo/index.js",
    // Includes the route index built at define time (~0.5 KB): constant-time resolution at any
    // table size, and decoded comparison of non-ASCII pathnames.
    // +~120 B: `getLocaleName` (a locale's name in its own language, one `Intl.DisplayNames` per language). Measured 3930 B + 1%.
    // +513 B: `pathLocale` (~410 B alone, see below), `getLocaleName` names a regional Chinese locale by its script (~150 B), `og:locale` adds a likely territory, `withoutLocale` keeps an absolute URL's origin and an empty or query-only href, and repeated slashes collapse. Measured 4446 B + 1%.
    // +76 B: `pathLocale` reads alias tags as routing does, `withLocale.unsafe` leaves outside links as they are, `og:locale` adds no territory to `und`, and only Chinese is named by its script. Measured 4520 B + ~1%.
    // +65 B: `getLocaleName` names `id` and `ms` as users read them (`Bahasa Indonesia`). Measured 4599 B + ~1%.
    // +49 B: a region-qualified tag in its own language keeps its region (`Bahasa Indonesia (Indonesia)`). Measured 4648 B + ~1%.
    // +785 B: `localizeSiteHref` (~1200 B alone: it reads the router's own path rules, with the ignored-path and file rules it shares with routing). Measured 5455 B + ~1%.
    maxGzipBytes: 5510,
  },
  {
    // The locale of a pathname without the route table: no `defineLocalizedRoutes`. Tags compare
    // canonical (`Intl.getCanonicalLocales`), as routing compares them. Measured 454 B + ~1%.
    name: "@typedintl/core/seo (pathLocale)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["pathLocale"],
    maxGzipBytes: 460,
  },
  {
    // The next entries lock tree-shaking of the seo entry: an app that imports one or two helpers
    // bundles only those (no native-name table, no metadata or sitemap code beside the routes).
    name: "@typedintl/core/seo (defineLocalizedRoutes)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["defineLocalizedRoutes"],
    // Measured 2761 B + ~1%.
    maxGzipBytes: 2790,
  },
  {
    // The stored-link localizer beside the routes it takes: its own code and the ignored-path and
    // file rules routing shares. Shaken out of an app that omits it. Measured 1224 B + ~1%.
    name: "@typedintl/core/seo (localizeSiteHref)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["localizeSiteHref"],
    maxGzipBytes: 1240,
  },
  {
    name: "@typedintl/core/seo (pathLocale + defineLocalizedRoutes)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["pathLocale", "defineLocalizedRoutes"],
    // Measured 2988 B + ~1%.
    maxGzipBytes: 3020,
  },
  {
    name: "@typedintl/core/seo (getLocaleName)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["getLocaleName"],
    // Measured 575 B + ~1%; +~20 B: the legacy `in` reads as `id`. Measured 595 B.
    maxGzipBytes: 600,
  },
  {
    name: "@typedintl/core/seo (getLocaleInfo)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["getLocaleInfo"],
    // Measured 667 B + ~1%.
    maxGzipBytes: 677,
  },
  {
    name: "@typedintl/core/seo (getSeoMetadata)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["getSeoMetadata"],
    // Measured 682 B + ~1%.
    maxGzipBytes: 692,
  },
  {
    name: "@typedintl/core/seo (getSitemapEntries)",
    entry: "packages/typedintl/dist/seo/index.js",
    exports: ["getSitemapEntries"],
    // Measured 696 B + ~1%.
    maxGzipBytes: 706,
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
    // 0.4.0, +~540 B: namespace values in every instance, and `createNextIntl`'s namespace mode (`getTranslations(checkout)`, request-pinned views of the one namespace store). Measured 10139 B + 1%.
    // 0.4.0 review, +~75 B: `use()` on every render (~45 B) and a new controlled locale starting its words before the render (~30 B). Measured 10263 B + 1%.
    // 0.4.0, +~130 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 10451 B + 1%.
    // 0.6.0, +~220 B: the `createIntl` additions (~145 B) and one React context per realm (~80 B). Measured 10682 B + 1%.
    // +107 B: the route helpers' `withoutLocale` (an absolute URL keeps its origin; an empty or query-only href stays) and collapsed repeated slashes. Measured 10879 B + 1%.
    // 0.6.0, +~570 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 11557 B + 1%.
    // +~75 B: `useErrorClient` waits for a registry given as a loader and renders again when it arrives. Measured 11761 B.
    // Raised: Next.js's `useErrorClient` loads the error namespaces' messages (as React's does) and reads a loader's client as not ready on the server and while hydrating. Measured 12124 B + 1%.
    // Raised again: as `typedintl/providers/react (defineI18n)`. Measured 12257 B + 1%.
    maxGzipBytes: 12272,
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
    // 0.4.0, +~550 B: namespace values in every instance, and `createNextIntl`'s namespace mode (`getTranslations(checkout)`, request-pinned views of the one namespace store). Measured 10390 B + 1%.
    // 0.4.0, +~700 B: `withRouteWords`, which `withTypedintl` wraps App Router segments with to send their Client Components' words (and precompiled ICU) with the RSC payload. Measured 11088 B + 1%.
    // 0.4.0, +~140 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 11321 B + 1%.
    // 0.6.0, +~140 B: the `createIntl` additions. Measured 11502 B + 1%.
    // 0.6.0, +~45 B: the namespace store loads a route's reads (`getTranslations` shares it), and the request locale's store is one per realm. Measured 11634 B + 1%.
    // 0.6.0, +~175 B: an encoded locale segment read as the server reads it, then the route helpers' `withoutLocale` (an absolute URL keeps its origin; an empty or query-only href stays) and collapsed repeated slashes. Measured 11812 B + 1%.
    // 0.6.0, +~590 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 12442 B + 1%.
    maxGzipBytes: 12570,
    allowImports: ["node:*"],
  },
  {
    name: "@typedintl/core/providers/tanstack-start",
    entry: "packages/typedintl/dist/providers/tanstack-start/index.js",
    // The lazily imported `server/context` chunk counts too (cookie and header validation).
    // +~500 B: `setupNamespaceHydration` (wraps the router's dehydrate/hydrate, streams what the
    // render records) and `hydrateNamespaces` with streamed state (shared with
    // `@typedintl/core/namespace` in an app bundle).
    // +~170 B: `onLoadError` (a failed namespace load is reported, by default through
    // `reportError` with the locale and namespaces, and hydration goes on). Measured 4763 B + 1%.
    // 0.4.0, +~180 B: `routeChunks(router)` (the route chunks a page's hints come from). Measured 4941 B + 1%.
    // 0.4.0 review, +~45 B: the set reads the chunks of `namespacePreloadLinks`' `routes` from this router. Measured 4986 B, within the budget.
    // +~1.5 KB: routing (`resolveLocaleRoute`; esbuild inlines the dynamic import, so this counts the chunk only an app with `redirect` or `preferred` loads), `preferred`, the server-route exemption, the locale sent across hydration, and the `zh-TW, zh` script rule. Measured 6445 B + 1%.
    // 0.6.0, +~60 B: the request locale's store (in the lazy chunk) is one per realm, shared with a route's reads. Measured 6496 B, within the budget.
    // +~231 B, nearly all in the lazy routing chunk the browser never loads: static file extensions (~135 B), the `preferred` fallback, now also for server function calls (~65 B), and the `sameSite` check (~30 B); server function calls are told by `handlerType` alone. Measured 6733 B.
    // +169 B: more file extensions (documents, video, audio, archives, feeds) and the logged non-string `preferred`.
    // +132 B, in the lazy routing chunk the browser never loads: escapes of unreserved characters read decoded. Measured 7034 B + 1%.
    // In the lazy routing chunk too: an encoded-spelling redirect is private, and an explicit pathname with a dot segment is resolved. Measured 7155 B + ~0.5%.
    // +228 B: `localeStep` (the middleware's decision as a step an app calls, its redirect handed back); `localeMiddleware` alone grows ~19 B. Measured 7362 B + ~0.5%.
    // +~90 B: the page's locale is told to its namespace set, and hydration keeps the state a
    // page sent (`hydrateNamespaces`), where a bundled namespace of a browser build finds the
    // words the page carried. Measured 7285 B, within the budget.
    maxGzipBytes: 7400,
    allowImports: ["node:*"],
  },
  {
    name: "@typedintl/core/namespace",
    forbidInputs: SERVER_CHUNKS,
    forbidCode: SERVER_CODE,
    entry: "packages/typedintl/dist/namespace/index.js",
    exports: ["createNamespaceSet", "hydrateNamespaces", "namespaces"],
    // An app whose namespaces are its catalog modules, with the `defineI18n` it plugs into: the
    // per-locale namespace store (loads, fallbacks, retry hold-off, locale switches that carry
    // mounted namespaces, render-time loads) and the request namespace set and hydration.
    also: [{ entry: "packages/typedintl/dist/core/index.js", exports: ["defineI18n"] }],
    // 0.4.0: replaces `@typedintl/core/split` (10540 B): no path index, ancestor covers or glob
    // matching, as a namespace is a module the bundler resolved. Measured 9354 B + 1%.
    // 0.4.0 review, +~370 B: instances nothing holds are collected (weak registry watchers), a
    // locale switch loads the fallbacks a sparse locale needs, and the scope fix in the core.
    // Measured 9728 B + 1%.
    // 0.4.0 review, +~190 B: a new locale starts its words before the render that switches to it (~70 B), the default-locale words kept for `defaultWords` (~45 B), and an import()-preload that loads the locale a render waits on, its promise for `loadWithWords` (~75 B). Measured 9931 B + 1%.
    // 0.4.0, -~175 B: development warnings no longer leave code behind in production (the render-load warning, the `errors` and undeclared-locale checks). Measured 9756 B + 1%.
    // 0.4.0, +~155 B: words a Next.js route carried load with no request (and warn of no render-time load), and a load's fulfilled promise for a render React replays. Measured 9911 B + 1%.
    // 0.4.0, +~125 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 10071 B + 1%.
    // 0.6.0, +~150 B: the `createIntl` additions. Measured 10284 B + 1%.
    // +~370 B: the `defineI18n` additions: `ready()` reads `zh-TW, zh` in Traditional Chinese (~70 B), writes the cookie's `domain`, `path`, `secure` and `sameSite` (~80 B) and checks them at setup as the server does (~220 B). Measured 10665 B + 1%.
    // 0.6.0, +~190 B: the store loads a route's reads in the locale the route asks for, and hands back a load that has yet to settle (a route's code outside components, which the plugin hands `routeReads`/`withReads`; those live in their own module, not counted here); a set tells its locales to them; a render replays on a load another path finished. Measured 10890 B + 1%.
    // +158 B over the 10666 B measured before, no margin: a render and a route wait only for a load that brings words still missing (33 B); a route's reads get the default locale, for a path without its optional locale param (20 B); a namespace is complete only once its words are merged (52 B), remembered per namespace and locale, with the check in a function of its own (53 B). Measured 10824 B.
    // +33 B: `persist.initial` (a start that never writes the store). Measured 10857 B, no margin.
    // +25 B: a language the user picks while `ready()` loads the first locale is stored once that load settles. Measured 10882 B, no margin.
    // +75 B: a language the user picks while `ready()` loads the first locale is stored, the locale active before it too, through the instance's switch hook (also the namespace runtime's switch), only a configured pick that became the locale. Measured 10967 B, no margin.
    // 0.6.0, +~590 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 11557 B + 1%.
    // +268 B over the 11640 B measured before: a page carries the words of its bundled
    // namespaces in its locale and names them (the set adds them, a server's code), and a
    // browser build's bundled namespace loads its other locales as any namespace does, from what
    // the page carried or from its file, and ends with the main language when the file cannot
    // be fetched (`defineBundled`, which only an app with such a namespace keeps). The store
    // has no code for them. Measured 11908 B + ~0.3%.
    // +62 B: the browser loads a bundled namespace's fallback locales with its locale (the
    // store's one line for them, ~15 B), a server carries the words of the app's
    // `fallbackLocale` too, and a file that failed is reported once, ends with no words of its
    // own and is asked for again with each later load in its locale. Measured 11970 B + ~0.3%.
    maxGzipBytes: 12005,
  },
  {
    // The request namespace set alone: the Node and Worker words readers (`wordsFromDirectory`,
    // `workerWordsFile`, `serverWordsFile`) sit in the same entry and are shaken out of a client
    // bundle, which holds no `node:` name and none of their messages.
    name: "@typedintl/core/namespace (createNamespaceSet)",
    forbidCode: SERVER_CODE,
    forbidInputs: SERVER_CHUNKS,
    entry: "packages/typedintl/dist/namespace/index.js",
    exports: ["createNamespaceSet"],
    // Measured 954 B + ~1%.
    // +402 B, a server's code: `dehydrate()` names the bundled namespaces that have words in
    // each locale of the page or in a parent of it, adds those words, and adds the page's own
    // locale where the request says it. Measured 1356 B + ~1%.
    // +58 B, a server's code: it adds the words of the app's `fallbackLocale` too, which a
    // browser loads with the page's locale. Measured 1414 B + ~1%.
    maxGzipBytes: 1430,
  },
  {
    // The browser side of an app that loads namespaces (`namespaces()` with the preload and
    // hydration helpers), without the `defineI18n` it plugs into (see the budget above).
    name: "@typedintl/core/namespace (client helpers)",
    forbidCode: SERVER_CODE,
    forbidInputs: SERVER_CHUNKS,
    entry: "packages/typedintl/dist/namespace/index.js",
    exports: [
      "namespaces",
      "hydrateNamespaces",
      "defineNamespace",
      "startNamespace",
      "bundledWords",
    ],
    // Measured 8670 B + ~1%.
    // +~180 B, all of it with `bundledWords`, which this budget imports: a bundled namespace of
    // a browser build holds the main language, so `bundledWords` reads each locale when asked,
    // from what loaded or from what the page carried. Hydration keeps the state a page sent
    // (~12 B); the store is as it was. Measured 8854 B + ~0.5%. +30 B: the store loads a
    // bundled namespace's fallback locales with its locale, and hydration keeps one page's
    // state and its `onLoadError`. Measured 8884 B.
    maxGzipBytes: 8900,
  },
  {
    // What a browser build pays for its first bundled namespace (`{ bundled: true }`): the
    // definition the plugin puts in place of its catalog import. It holds the main language and
    // loads each other language's file, with the retry of a file that failed (again when the
    // browser is back online and with the app's other loads, less often while it keeps failing)
    // and the report of it to the page's `onLoadError`, queued until a page gives one. Measured
    // 1565 B + ~1%; 1404 B before the retry and the report (0.9.0).
    name: "@typedintl/core/namespace (defineBundled)",
    forbidCode: SERVER_CODE,
    forbidInputs: SERVER_CHUNKS,
    entry: "packages/typedintl/dist/namespace/index.js",
    exports: ["defineBundled"],
    maxGzipBytes: 1580,
  },
  {
    // A server renders the hints from the build's chunk map: browser bundles import the stub
    // below instead. Measured 688 B + 1%.
    name: "@typedintl/core/namespace (namespacePreloadLinks)",
    forbidCode: SERVER_CODE,
    entry: "packages/typedintl/dist/namespace/index.js",
    exports: ["namespacePreloadLinks"],
    // 0.4.0 review, +~70 B: `routes` (route ids, for a `head()` that has no router), read through the set's router. Measured 758 B + 1%.
    // 0.5.0, +~48 B, on the server only: a words file's hint is `<link rel="preload" as="fetch"
    // crossorigin>`, a chunk's stays `modulepreload`. Measured 806 B + 1%.
    // 0.6.0, +~240 B, on the server only: a relative `base` (or `renderBuiltUrl`) hints under the
    // URL of the page's own code chunks, and a file the build named by its URL is hinted at it.
    // Measured 1045 B + 1%.
    // +~123 B, on the server only: a page hints the chunks the app loads in its locale as it
    // starts (the map's `eager`: a bundled namespace's words); where it names no locale, in the
    // one its router integration reads, else the request's. Measured 1168 B + 1%.
    // +76 B, on the server only: a regional locale hints its parents' chunks too, and the set's
    // state may hold carried words beside the names. Measured 1244 B + 1%.
    maxGzipBytes: 1257,
  },
  {
    // What an app build adds to the browser for its words files: the loader that fetches a
    // group's file of a locale once and hands each namespace its words. It replaces one
    // `import()` per locale in every definition (~170 B gzip a namespace in a 12-locale app).
    name: "@typedintl/core/namespace (wordsFiles)",
    forbidCode: SERVER_CODE,
    entry: "packages/typedintl/dist/namespace/index.js",
    exports: ["wordsFiles"],
    maxGzipBytes: 935,
  },
  {
    // What a browser bundle gets for an isomorphic `head` that renders the hints: a stub.
    name: "@typedintl/core/namespace/chunks",
    entry: "packages/typedintl/dist/namespace/chunks/index.js",
    maxGzipBytes: 126,
  },
  {
    name: "@typedintl/core/providers/next/proxy",
    entry: "packages/typedintl/dist/providers/next/proxy.js",
    // +~550 B: `preferred` (with its cookie, `no-store` and `Vary`), `ignoredPaths`, `no-store` on negotiated redirects, the cookie check at setup, and the `zh-TW, zh` script rule. Measured 3922 B + 1%.
    // +~122 B: a `preferred` that throws, rejects or answers a non-string falls back to detection and is logged (~90 B), and the cookie check refuses an unknown `sameSite` (~30 B). Measured 4046 B.
    // +71 B: a `preferred` that answers a non-string is logged (the answer check moved into one function).
    // +73 B: an encoded locale prefix and `ignoredPaths` are read with escapes of unreserved characters decoded. Measured 4190 B + 1%.
    // An encoded-spelling redirect is private, and the rest after an encoded locale segment is decoded. Measured 4312 B + ~0.5%.
    maxGzipBytes: 4335,
    allowImports: ["node:*"],
  },
  {
    // Every export of the subpath, as an app that imports `*` (or a bundler that cannot shake it)
    // bundles it.
    name: "@typedintl/core/errors",
    entry: "packages/typedintl/dist/errors/index.js",
    // +~530 B: context params, error namespace lists and `messageKey` (see the client budget).
    // +~210 B: enum params a message only selects on, list counts and `formatters`.
    // +~225 B: the code-list extension readers `codeFromLegacyNumber` and `codeListField`. Measured 18498 B + 1%.
    // +~540 B: generic copy by status with titles, context the message uses (see the client budget).
    // +~130 B: a formatter's `null` hides only that param, unknown time zones, wider context probes.
    // -~45 B: an unknown time zone is retried without it, instead of a cache of known zones.
    // +~45 B: a degraded problem's own message, and a render without the probed params (measured 19182 B).
    // +~35 B: probe renders report nothing, and params named like `Object.prototype` members count as missing. Measured 19217 B.
    // +~295 B: a registry given as a loader (`() => import("./api-errors")`): the load, its shared
    // result, `preload()` and `ready`, and the empty registry before it arrives. Measured 19547 B.
    // +~70 B: `subscribe` on the client (readiness listeners). Measured 19617 B.
    // +~600 B: `errorFacts` and `isKnownCode`, `defineErrors` building each field of the registry on first read, the first-use check of an error client or problem factory. Measured 20218 B.
    // Raised: a loader's client has a held sibling for the server and hydration. Measured 20457 B + 1%.
    // Raised again: the held client's release. Measured 20517 B + 1%.
    // +~340 B: the wire profile options of `createProblems` (instance prefix, always-present
    // members, content type, extension members), `contractHeader`, and per-code `x-code-list`
    // fields. Measured 20861 B + 1%.
    // +~345 B: extension member values checked and copied as JSON (sorted nested keys), an empty
    // prefix or content type read as unset, and onInternal called once per response. Measured
    // 21205 B + 1%.
    maxGzipBytes: 21417,
  },
  {
    name: "typedintl/errors (code-list extensions)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["codeFromLegacyNumber", "codeListField"],
    // Measured 414 B + 1%: `isObj` is shared with the rest of the subpath.
    // +~37 B: a code's own `x-code-list` fields are read first. Measured 451 B + 1%.
    maxGzipBytes: 456,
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
    // +~465 B: context params (and the fallback when one is missing), error namespace lists (first
    // non-empty match wins) and `presentation.messageKey`.
    // +~230 B: an enum param a message only selects on keeps its wire value (told apart by two
    // probe renders), `{<list>Count}` and the `formatters` replacements.
    // +~540 B: generic copy by status (`generic.<status>`) with titles, the support id for a
    // message that falls back, `contextUsed` (probe renders per context param), the fallback for
    // an unsent optional param or list count, a time zone function and `null` from a formatter.
    // +~105 B: a formatter's `null` hides only that param, an unknown time zone is the viewer's,
    // and `contextUsed` probes a number's `=0` case and the current value's select case.
    // -~40 B: an unknown time zone is retried without it, instead of a cache of known zones.
    // +~45 B: a degraded problem's own message, and a render without the probed params (measured 7849 B).
    // +~10 B: same (see core/errors). Measured 7890 B.
    // +~305 B: a registry given as a loader, `preload()` and `ready` (see core/errors). Measured 8211 B.
    // +~60 B: `subscribe` on the client (readiness listeners). Measured 8273 B.
    // +~10 B: the first-use registry check (a development-only call that production leaves empty). Measured 8365 B.
    // +~100 B: the client keeps the registry's `codes` and `enums` instead of reading them through the registry for every problem (a client from a loader follows its registry), which brings `from()` back to its speed before the lazy registry. Measured 8470 B + 1%.
    // Raised: a loader's client has a held sibling that reads as if the registry had not arrived (server renders and hydration). Measured 8585 B + 1%.
    // Raised again: the held client's release. Measured 8638 B + 1%.
    // +~58 B: a differing contract is reported once, not for every response (`createContractCheck`,
    // which `parse` runs). Measured 8701 B.
    // +~19 B: at most 16 contracts are remembered, and never a long header. Measured 8720 B. A value that is
    // not a string is ignored: measured 8724 B + ~0.1%.
    maxGzipBytes: 8735,
    // Vendor data is read by `errorFacts` and the code-list readers only: the client has neither.
    forbidCode: ["x-code-list"],
  },
  {
    // The contract check alone, for an app that reads responses itself: no error client with it.
    name: "typedintl/errors (createContractCheck)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createContractCheck"],
    forbidCode: ["x-code-list", "retry-after"],
    // Measured 277 B + ~10 B, ~42 B of it the cap on what it remembers.
    maxGzipBytes: 287,
  },
  {
    name: "typedintl/errors (contract)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["defineErrors", "p", "validationCodes"],
    // The registry validator is dev-only: esbuild defines NODE_ENV=production (browser + minify).
    // Includes the `validation.{greater_than,less_than,min_date,max_date}` preset codes (~20 B).
    // +~10 B: `extends` merges context params.
    // +~37 B: `defineErrors` marks its registry (a registered symbol, not enumerable), which a loader reads to find it. Measured 1462 B.
    // +~110 B: each field of the registry is built on its first read (and kept), and the definition is remembered for the first-use check. Measured 1572 B.
    maxGzipBytes: 1590,
  },
  {
    name: "typedintl/errors (server)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createProblems", "defineErrors", "p", "validationCodes"],
    // Production wire safety: declared-only encoding, param checks, never-throw rendering.
    // Includes the date / exclusive / bigint issue mapping and the new preset codes (~210 B), and
    // type-checked encoding with `validateParams: false` plus field-path hardening (~100 B).
    // +~15 B: context params in the shared registry helpers.
    // +~50 B: the registry built on first read and the first-use check (see the contract budget). Measured 5708 B.
    // +~315 B: the wire profile options (instance prefix, always-present members, content type,
    // extension members that never override a standard one). Measured 6047 B + 1%.
    // +~350 B: extension member values checked and copied as JSON, an empty prefix or content
    // type read as unset, and onInternal called once per response. Measured 6395 B + 1%.
    maxGzipBytes: 6459,
  },
  {
    // What an app's registry module and the code that reads it synchronously load: the registry
    // object, the facts API and the code-list readers, never the error client, the problem
    // factory, the resolver or the validator.
    name: "typedintl/errors/registry (define + facts)",
    entry: "packages/typedintl/dist/errors/registry/index.js",
    exports: ["defineErrors", "errorFacts", "isKnownCode", "codeFromLegacyNumber", "codeListField"],
    forbidInputs: ["dist/errors/index.js"],
    // Measured 1407 B + 1%. +~25 B: per-code `x-code-list` fields. Measured 1432 B + 1%.
    // +~28 B: `errorFacts` gives a code's own `x-*` fields. Measured 1461 B + 1%.
    maxGzipBytes: 1476,
  },
  {
    // Every export of the subpath, as an app that imports `*` bundles it.
    name: "@typedintl/core/errors/registry",
    entry: "packages/typedintl/dist/errors/registry/index.js",
    forbidInputs: ["dist/errors/index.js"],
    // Measured 2088 B + 1%. +~25 B: per-code `x-code-list` fields. Measured 2128 B + 1%.
    // +~29 B: `errorFacts` gives a code's own `x-*` fields. Measured 2148 B + 1%.
    maxGzipBytes: 2170,
  },
  {
    name: "typedintl/forms (core helpers)",
    entry: "packages/typedintl/dist/forms/index.js",
    exports: ["formatError", "applyTanStackApiErrors"],
    // Includes the non-issue object guard in formatError (~20 B), and `onUntranslated` with the
    // error, code and text it receives (~60 B). Measured 2181 B + 1%.
    // 0.2.1, +~20 B: several translators tried in order (`createFormErrorFormatter([t, tShared])`). Measured 2220 B + 1%.
    // +~30 B: untranslated errors render the generic `<prefix>.invalid` message in production.
    maxGzipBytes: 2300,
  },
  {
    // Every export: the Zod, Valibot, TanStack Form, React Hook Form and Conform helpers.
    name: "@typedintl/core/forms",
    entry: "packages/typedintl/dist/forms/index.js",
    // 0.2.1, +~10 B: several translators tried in order (`createFormErrorFormatter([t, tShared])`). Measured 4692 B + 1%.
    // +~30 B: untranslated errors render the generic `<prefix>.invalid` message in production.
    maxGzipBytes: 4790,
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
    // 0.4.0, +~380 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 5148 B + 1%.
    // 0.4.0 review, +~55 B: a namespace scoped from a scoped translator scopes from the root (its words are at its id). Measured 5203 B + 1%.
    // 0.4.0 review, +~75 B: `use()` on every render (~45 B) and a new controlled locale starting its words before the render (~30 B). Measured 5293 B + 1%.
    // 0.4.0, +~125 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 5462 B + 1%.
    // 0.6.0, +~215 B: the `createIntl` additions (~145 B) and one React context per realm (~80 B). Measured 5691 B + 1%.
    // 0.6.0, runtime safety nets: the default `missing` reads `NODE_ENV` at run time ("" in production), and `t.list()` items fall back along the chain before ""; the development param check (`strictParams`) leaves nothing. Measured 5804 B + 1%.
    // 0.6.0, +~600 B: `t()` keeps the locale and template it found per key, so a repeated call is one check (for the last two locales, so switching back and forth finds nothing again; shared by the views of a locale), and a message with nothing to format skips the syntax (5-7x faster `t()` on plain, nested and fallback keys); `createIntl` reads `NODE_ENV` once and defines its hooks one at a time (~30% faster cold start); the simple syntax finds each template's placeholders once (~2.5x faster `{name}` interpolation). Measured 6408 B + 1%.
    // +~20 B: the shared React 19 wait names the hook it was called from. Measured 6498 B.
    maxGzipBytes: 6520,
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
    // 0.4.0, +~380 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 7474 B + 1%.
    // 0.4.0, +~130 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 7700 B + 1%.
    // 0.6.0, +~140 B: the `createIntl` additions. Measured 7880 B + 1%.
    // 0.6.0, runtime safety nets: the default `missing` reads `NODE_ENV` at run time ("" in production), and `t.list()` items fall back along the chain before ""; the development param check (`strictParams`) leaves nothing. Measured 7994 B + 1%.
    // 0.6.0, +~740 B: the faster `t()` and ICU formatting (see `typedintl (createIntl)` and `@typedintl/core/syntax/icu/precompiled`). Measured 8708 B + 1%.
    maxGzipBytes: 8800,
  },
  {
    // `createIntl` from the ICU entry defaults to its `icuSyntax`: no simple syntax (~0.6 KB less).
    name: "app: createIntl (ICU precompiled)",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    exports: ["createIntl"],
    // +~150 B: the review fixes counted at `typedintl (createIntl)`.
    // 0.2.0 combined (#77 + #78 + #79): measured 6451 B, ~1% headroom.
    // 0.2.1, +~20 B: `t()` hands the syntax a context that reports an argument the call did not pass as `missing-params` (`onMissing`). Measured 6535 B + 1%.
    // 0.4.0, +~300 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 6842 B + 1%.
    // 0.4.0, +~140 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 7087 B + 1%.
    // 0.6.0, +~145 B: the `createIntl` additions. Measured 7257 B + 1%.
    // 0.6.0, runtime safety nets: the default `missing` reads `NODE_ENV` at run time ("" in production), and `t.list()` items fall back along the chain before ""; the development param check (`strictParams`) leaves nothing. Measured 7376 B + 1%.
    // 0.6.0, +~590 B: the faster `t()` and ICU formatting (see `typedintl (createIntl)` and `@typedintl/core/syntax/icu/precompiled`). Measured 7941 B + 1%.
    maxGzipBytes: 8030,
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
    // 0.4.0, +~430 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 9973 B + 1%.
    // 0.4.0 review, +~85 B: `use()` on every render (~55 B) and a new controlled locale starting its words before the render (~30 B). Measured 10135 B + 1%.
    // 0.4.0, -~77 B: development warnings no longer leave code behind in production (the render-load warning, the `errors` and undeclared-locale checks). Measured 10112 B + 1%.
    // 0.4.0, +~140 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 10283 B + 1%.
    // 0.6.0, +~225 B: the `createIntl` additions (~145 B) and one React context per realm (~80 B). Measured 10483 B + 1%.
    // +~370 B: the `defineI18n` additions: `ready()` reads `zh-TW, zh` in Traditional Chinese (~70 B), writes the cookie's `domain`, `path`, `secure` and `sameSite` (~80 B) and checks them at setup as the server does (~220 B). Measured 10852 B + 1%.
    // +~247 B: error namespace lists in `defineI18n` and `useErrorClient`, which waits for, keeps
    // and records every namespace of the list. Measured 11099 B + 1%.
    // 0.6.0, +~600 B: the faster `t()` and ICU formatting (see `typedintl (createIntl)` and `@typedintl/core/syntax/icu/precompiled`). Measured 11538 B + 1%.
    // +~75 B: `useErrorClient` waits for a registry given as a loader and renders again when it arrives. Measured 11708 B.
    // +~130 B: `useErrorClient({ suspense })` (a registry given as a loader is waited for only when asked) and a registry found by its brand. Measured 11838 B.
    // Raised: see `typedintl/providers/react (defineI18n)`. Measured 11896 B + 1%.
    // Raised again: see `typedintl/providers/react (defineI18n)`. Measured 12044 B + 1%.
    maxGzipBytes: 12059,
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
    // 0.4.0, +~430 B: namespace values in every instance: `t.scope(checkout)`, `loadNamespace(checkout)` and the words a `defineMessages` handle carries (merged into the default locale on first use). Measured 10596 B + 1%.
    // 0.4.0 review, +~95 B: `use()` on every render (~60 B) and a new controlled locale starting its words before the render (~35 B). Measured 10759 B + 1%.
    // 0.4.0, -~82 B: development warnings no longer leave code behind in production (the render-load warning, the `errors` and undeclared-locale checks). Measured 10730 B + 1%.
    // 0.4.0, +~135 B: a scoped translator keeps each joined key's value per locale, so `t` of a namespace finds a message with one lookup, as on a whole catalog (it was ~2x slower per call). Measured 10899 B + 1%.
    // 0.6.0, +~230 B: the `createIntl` additions (~145 B) and one React context per realm (~80 B). Measured 11111 B + 1%.
    // +~370 B: the `defineI18n` additions: `ready()` reads `zh-TW, zh` in Traditional Chinese (~70 B), writes the cookie's `domain`, `path`, `secure` and `sameSite` (~80 B) and checks them at setup as the server does (~220 B). Measured 11482 B + 1%.
    // +~236 B: error namespace lists in `defineI18n` and `useErrorClient`, which waits for, keeps
    // and records every namespace of the list. Measured 11718 B + 1%.
    // 0.6.0, +~740 B: the faster `t()` and ICU formatting (see `typedintl (createIntl)` and `@typedintl/core/syntax/icu/precompiled`). Measured 12311 B + 1%.
    // +~75 B: `useErrorClient` waits for a registry given as a loader and renders again when it arrives. Measured 12479 B.
    // Raised: see `typedintl/providers/react (defineI18n)`. Measured 12657 B + 1%.
    // Raised again: see `typedintl/providers/react (defineI18n)`. Measured 12809 B + 1%.
    maxGzipBytes: 12824,
  },
  {
    name: "app: errors client + bindErrors",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["bindErrors", "createErrorClient", "errorMessages"],
    // +~470 B: context params, error namespace lists and `presentation.messageKey`.
    // +~220 B: enum selects, list counts and `formatters` (see the client budget).
    // +~540 B: generic copy by status, `contextUsed` and the fallbacks (see the client budget).
    // +~105 B: per-param `null` from a formatter, unknown time zones, wider probes (see client).
    // -~45 B: unknown time zones retried without the zone (see the client budget).
    // +~40 B: a degraded problem's own message, and a render without the probed params (see client).
    // +~15 B: same. Measured 7934 B.
    // +~320 B: a registry given as a loader, in both `createErrorClient` and `bindErrors` (shared
    // by every client of a binding). Measured 8253 B.
    // +~60 B: `subscribe` on the client (readiness listeners). Measured 8323 B.
    // +~10 B: the first-use registry check (see the client budget). Measured 8411 B.
    // +~100 B: the client keeps the registry's `codes` and `enums` (see the client budget). Measured 8513 B + 1%.
    // Raised: see `typedintl/errors (client)`. Measured 8631 B + 1%.
    // Raised again: see `typedintl/errors (client)`. Measured 8686 B + 1%.
    // +~56 B: a contract skew reported once (see the client budget). Measured 8744 B.
    // +~22 B: its cap (see the client budget). Measured 8770 B + ~0.1%.
    maxGzipBytes: 8780,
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
      `\`defineI18n\` (${size("typedintl (defineI18n)")} with \`glob\`), \`createIntl\` (${size("typedintl (createIntl)")} alone), \`messagesOf\`, \`msg\`, \`composeCatalogs\`, \`simpleSyntax\`, \`createMissingReporter\` (${size("typedintl (createMissingReporter)")}), \`escapingSyntax\` (${size("typedintl (escapingSyntax)")}), \`matchLocale\` and \`canonicalizeLocale\` (${size("typedintl (matchLocale)")}), the locale cookie for the browser or a cookie collector (\`serializeLocaleCookie\`, \`localeCookie\`: ${size("typedintl (locale cookie helpers)")}), types`,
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
      "`detectLocale`, `resolveLocaleRoute`, `createLocaleMiddleware`, `runWithLocale`, `Vary` helpers",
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
    what: (size) =>
      `\`defineLocalizedRoutes\`, \`getSeoMetadata\`, \`getSitemapEntries\`, \`getLocaleInfo\`, \`getLocaleName\`, \`pathLocale\` (the locale of a pathname, browser-safe: ${size("@typedintl/core/seo (pathLocale)")} alone), \`localizeSiteHref\` (a stored link as the locale redirect sends it: ${size("@typedintl/core/seo (localizeSiteHref)")} alone)`,
    gzip: (size) => size("@typedintl/core/seo"),
  },
  {
    path: "@typedintl/core/tabs",
    what: () => "`syncTabs`: a locale the user picks in one tab applies to the site's other tabs",
    gzip: (size) => size("@typedintl/core/tabs"),
  },
  {
    path: "@typedintl/core/syntax/icu",
    what: (size) =>
      `\`icuSyntax\`, \`createICUSyntax\`, \`parseICU\`, \`formatMessage\` (one message, outside an instance); \`createIntl\` and \`defineI18n\` defaulting to \`icuSyntax\`, without the simple syntax (\`createIntl\` precompiled: ${size("app: createIntl (ICU precompiled)")}, vs ${size("app: createIntl + icuSyntax (ICU precompiled)")} from \`@typedintl/core\`)`,
    gzip: (size) => size("@typedintl/core/syntax/icu"),
  },
  {
    path: "@typedintl/core/syntax/icu/runtime",
    what: () =>
      "`registerCompiled`, the registry the Vite and Next.js plugins' catalog modules fill (no ICU parser)",
    gzip: (size) => size("@typedintl/core/syntax/icu/runtime"),
  },
  {
    path: "@typedintl/core/syntax/icu/precompiled",
    what: (size) =>
      `What the Vite and Next.js plugins alias \`@typedintl/core/syntax/icu\` to: the same API, reading messages they precompiled (no ICU parser); \`formatMessage\` (${size("typedintl/syntax/icu/precompiled (formatMessage)")} with the adapter)`,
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
      "`localeMiddleware` and `localeFunctionMiddleware` for TanStack Start requests and server functions, `localeStep` (the same decision as a step between an app's own), for TanStack Start 1.168 or newer; `setupNamespaceHydration` and `routeChunks` for namespaces",
    gzip: (size) => size("@typedintl/core/providers/tanstack-start"),
  },
  {
    path: "@typedintl/core/namespace",
    what: () =>
      "`namespaces()` (namespaces imported from their catalog modules, each loading per locale), `createNamespaceSet`, `hydrateNamespaces`, `namespacePreloadLinks`: SSR hydration and preload hints; `readWordsWith`, `wordsFromAssets`, `wordsFromDirectory`: a server that reads the client build's words files",
    gzip: (size) => `${size("@typedintl/core/namespace")} with \`defineI18n\``,
  },
  {
    path: "@typedintl/core/namespace/chunks",
    what: () =>
      "`namespacePreloadLinks(namespaces)` bound to the build's chunk map, for the server's `<head>`; a stub that returns no links in the browser",
    gzip: (size) => size("@typedintl/core/namespace/chunks"),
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
    path: "@typedintl/core/errors/registry",
    what: (size) =>
      `\`defineErrors\`, \`p\`, \`validationCodes\`, \`errorFacts\`, \`isKnownCode\` and the code-list readers, without the error client or problem factory (${size("typedintl/errors/registry (define + facts)")} for \`defineErrors\` with the facts API): what a generated registry module imports`,
    gzip: (size) => size("@typedintl/core/errors/registry"),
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
      `\`createTranslationMock\` / \`createTypedTranslationMock\` for component tests: echoes keys or fixture messages, renders tags, answers every translator member; \`createTestIntl\` (${size("typedintl/testing (createTestIntl)")}), an instance that records misses; \`failOnMisses\`, a test set-up that fails on a read before its namespace loaded`,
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

/** What a bundle holds that its budget forbids (`forbidInputs`, `forbidCode`), if anything. */
function findLeak(item: SizeBudget, metafile: Metafile, text: string): string | undefined {
  // Only the modules that leave bytes in the bundle: one a bundler loaded and shook out is no leak.
  const inputs = Object.values(metafile.outputs).flatMap((meta) =>
    Object.entries(meta.inputs)
      .filter(([, used]) => used.bytesInOutput > 0)
      .map(([input]) => input),
  );
  const leaked = (item.forbidInputs ?? []).filter((forbidden) =>
    inputs.some((input) => input.includes(forbidden)),
  );
  if (leaked.length > 0) return `BUNDLES FORBIDDEN: ${leaked.join(", ")}`;
  const lower = text.toLowerCase();
  const found = (item.forbidCode ?? []).filter((snippet) => lower.includes(snippet));
  return found.length > 0 ? `BUNDLES SERVER CODE: ${found.join(", ")}` : undefined;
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

  const leak = findLeak(item, result.metafile, output.text);
  if (leak !== undefined) return { ok: false, line: `${item.name.padEnd(40)} ${leak}` };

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
