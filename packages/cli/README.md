# @typedintl/cli

Stateless CI checker, catalog migrator, ICU precompiler and error-contract toolkit for [typedintl](https://github.com/Kentakoong/typedintl/tree/main/packages/typedintl). It validates catalogs and source code (missing and unused keys, ICU syntax, locale parity, plural categories, hardcoded text, error messages against an error registry), precompiles ICU messages so the parser stays out of your bundle (from the command line or through the Vite and Next.js plugins), converts i18next and next-intl catalogs to ICU, exports and imports PO and XLIFF files, and generates and shares typed error registries across TypeScript, Go and Python.

## Requirements

| Requirement       | Version                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Node.js           | 22.12 or newer; 22.18 or newer to load a `typedintl.config.ts` or a TypeScript registry (type stripping)     |
| Modules           | ESM only                                                                                                     |
| `@typedintl/core` | Peer dependency: the CLI uses the copy your app installs, so `typedintl compile` always matches your runtime |
| Vite              | 6.4+, 7.3+ or 8.4+, only for `@typedintl/cli/vite`                                                           |
| Next.js           | 15.5+ or 16.4+, only for `@typedintl/cli/next`                                                               |

## Install

```bash
pnpm add -D @typedintl/cli
```

The binary is named `typedintl`.

## Commands

```text
typedintl check [--workspace] [options]
typedintl compile [--out <file>] [--check] [--allow-dynamic] [options]
typedintl migrate --from <i18next|next-intl|json> (--out <dir> | --in-place | --dry-run) [options]
typedintl migrate --to namespaces [--workspace] [--dry-run] [--config <file>]
typedintl export --format <json|po|xliff> --in <file> [--source <file>] [--locale <loc>] [--out <file>]
typedintl import --format <json|po|xliff> --in <file> [--out <file>] [--flat] [--include-fuzzy] [--source-fallback]
typedintl gen errors --lang <ts|json|go|py> --registry <file> [--out <file>] [--public] [--check]
typedintl contract pull [--from <path|https URL|git+https URL>] [--from-format <auto|typedintl|code-list-v3>] [--gen <ts|json|go|py>:<file>] [--frozen] [--expect-sha256 <hex>]
typedintl contract check [--against <path|URL>] [--from-format <auto|typedintl|code-list-v3>] [--format <pretty|json|github>] [--path-prefix <dir>]
typedintl contract diff <old> <new> [--require-bump] [--format <pretty|json|github>]
typedintl import-registry --from <code-list-v3|typedintl> <file> [--out <file>]
```

| Command           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`           | Validate catalogs and sources. Output as `pretty`, `json` (led by `"schemaVersion": 1`), `github` annotations or `sarif`; in a monorepo, `--path-prefix` (default: from `GITHUB_WORKSPACE`) makes their paths repository-relative. `--workspace` checks every package of a pnpm or npm workspace that has a typedintl config and reports one result. `--render-errors` renders every error code in every locale.                                                                                                                           |
| `compile`         | Precompile ICU messages for `@typedintl/core/syntax/icu/runtime` so the ICU parser stays out of your bundle (`--check` fails when the output is missing or stale). A catalog value it cannot read without running the module (a computed value, an import from a module that is not a catalog) fails the command, since its messages would be missing; `--allow-dynamic` compiles the rest. No matching catalog, or a `--cwd` that is not a directory, is an error.                                                                        |
| `migrate`         | Convert i18next or next-intl catalogs to ICU (plurals, ordinals, `_male`/`_female` context keys), or generate `as const` TypeScript catalogs. Writes to `--out <dir>` (keeping the `{lng}/{ns}` or `{ns path}/{lng}` layout) or `--in-place`; `--dry-run` previews. Category suffixes become a plural only with an `_other` form, and a plural never replaces an existing key. `--layout auto` tells locale folders from namespaces by the config's `locales` (else by known languages). Every result is checked with the ICU parser.      |
| `export`          | Write a JSON catalog as JSON, PO or XLIFF. With `--source`, keys the catalog lacks are exported untranslated (`msgstr ""`, XLIFF `needs-translation`).                                                                                                                                                                                                                                                                                                                                                                                     |
| `import`          | Read a translated PO, XLIFF 1.2 or JSON file back into a JSON catalog. Untranslated and fuzzy entries are left out (and listed) unless `--include-fuzzy` or `--source-fallback`; so are XLIFF units with inline elements (`<g>`, `<x/>`) and PO plural entries (`msgid_plural`). A file that does not parse (not PO, not XLIFF 1.2, JSON that is no object), PO entries that differ only by `msgctxt`, XLIFF files in several languages and keys that are both a message and a parent (`a` and `a.b`) are refused, and nothing is written. |
| `gen errors`      | Generate code from an error registry: a `defineErrors` TypeScript module, the canonical JSON (`--public` strips internal codes and descriptions), a Go package or a Python module. `--check` fails when `--out` is missing or stale.                                                                                                                                                                                                                                                                                                       |
| `contract pull`   | Copy or fetch an error registry (path, `https://` or `git+https://`), validate it, vendor it with a lock file and generate code from it (`--gen`). A `code-list-v3` registry is converted on the way (`--from-format`).                                                                                                                                                                                                                                                                                                                    |
| `contract check`  | CI drift check of a vendored registry: lock hash, generated files, and (with `--against`) the upstream source.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `contract diff`   | Classify the changes between two registries as patch, minor, major or forbidden; `--require-bump` also checks the version bump. Each `contract` subcommand refuses the options of the others.                                                                                                                                                                                                                                                                                                                                              |
| `import-registry` | Convert an error registry (`code-list-v3`, or `typedintl` to validate and normalize one) to the canonical `typedintl/errors-registry@1` JSON.                                                                                                                                                                                                                                                                                                                                                                                              |

Run `typedintl <command> --help` for every flag. `--allow-outside-root` lets a config or registry module that resolves outside the workspace root load (the CLI imports and runs those modules).

```bash
typedintl check --format github --fail-on-warnings
typedintl compile --check
typedintl migrate --from i18next --to icu --in locales --out locales-icu --dry-run
typedintl migrate --to namespaces --workspace --dry-run
typedintl export --format po --locale fr --in locales/fr.json --source locales/en.json --out fr.po
typedintl import --format po --in fr.po --out locales/fr.json
typedintl check --cwd apps/web --format sarif --path-prefix apps/web
typedintl check --workspace --format github
typedintl gen errors --lang go --package apierrors --registry errors.registry.json --out internal/apierrors/errors_gen.go
typedintl contract pull --from git+https://github.com/acme/api.git#contract/errors.registry.json --gen ts:src/errors.registry.ts
typedintl contract diff base/errors.registry.json errors.registry.json --require-bump
```

### Monorepos

`typedintl check --workspace` reads the packages from `pnpm-workspace.yaml` (or the root `package.json` `workspaces`) and checks each package that has a typedintl config, using that package's own config. The result is the same as running `typedintl check --cwd <package>` in every package, combined into one report:

- file paths are relative to the workspace root, so `github` and `sarif` annotations land on the right files;
- `--format json` adds a `packages` list with each package's counts, which add up to the total: a finding counts once, for the package whose file it is in, at that package's severity (when that one has no config or has the rule off, for the strictest package that reports it: the highest severity, then `failOnWarnings`);
- the run fails when a finding in the report is an error, or a warning of a package with `failOnWarnings`, or when a package matches no source files (unless `--allow-empty`);
- flags such as `--fail-on-warnings` and `--default-locale` apply to every package; `--config` is refused;
- the workspace root is not a package: a config there is not checked by `--workspace` (run `typedintl check` at the root for it);
- a package nested in another (`apps/web/admin` in `apps/web`) is checked only on its own, and a namespace several packages import (from a shared `packages/i18n`) has its findings reported once, its keys reported unused only when no package that imports it uses them, and its module reported as `unused-namespace` only when no package imports it.

Packages are checked one at a time and share one scanner thread pool, so the run costs about the same time as checking each package in turn and peaks at about one package's memory. Use `checkWorkspace()` for the same check from code.

### Moving to namespace values

`typedintl migrate --to namespaces` edits an app split by namespace (string namespaces, `lazyMessages`, `glob` loaders, `mount`, `@typedintl/core/split`) so that it type-checks on namespace values with no edit by hand:

- each project gets the `package.json` entry that code imports its namespaces through: `"imports": { "#locales/*": "./src/locales/*/en.ts" }`, the config's `catalogs` pattern with `{locale}` as the default locale and `{namespace}` as `*`. There is no separate setup command: the codemod writes the entry, and changes only that member, keeping the file's indent and key order. A package whose namespaces another package imports also gets `"exports": { "./locales/*": … }`; every path that resolved before still does. A package with `exports` is only added to: where `"./locales/*"` would hide a path another entry opened, an entry keeps it (`"./locales/*/th"`), and what it closes with `null` stays closed: such a namespace (`"./locales/secret": null`, or its folder's `"./locales/secret/*": null`) is listed, and a package that imports it keeps a relative path. One without `exports` gets `"."` (from `types`, `module` and `main`) and stays open: `"./*"` maps to the file a path names, and to the one TypeScript or a bundler finds without its extension. Node finds only a path with its extension there, so a path the workspace imports without one gets its own entry; a CommonJS `require()` without an extension that nothing in the workspace writes does not resolve. That the package has `exports` now is reported;
- each language file takes the form of its role: the default locale's `export default defineMessages({ … })`, every other one plain words, `export default { … } satisfies TranslationOf<typeof checkout>`, with `import type checkout from "#locales/checkout"`. Words, comments and key order stay; a named export becomes the default and its importers and barrels follow; a JSON catalog becomes a `.ts` language file and the config's pattern ends in `.ts` (an import of the JSON is rewritten to the namespace, and the JSON goes once nothing imports it). When the default locale changed, the two forms swap, and `{ bundled: true }` moves with the main one;
- a record of a namespace's words in every language, each imported from its file by path (`const copy = { en, th }`), becomes `bundledWords(fatal)` (the type written on the record goes: each file has its own check), and the main-language file gets `{ bundled: true }`. A file that reads them another way is listed and left whole, as it was;
- every namespace string becomes the import of its module, `#locales/checkout` (`@acme/ui/locales/button` from another package), the rest of the path the second argument: `useTranslations("checkout.payment")` → `useTranslations(checkout, "payment")`, likewise `t.scope` of the root translator (a scoped translator's `scope` takes a subtree and stays), `loadNamespace`, `getTranslations`, the `translationHooks` and hooks imported or destructured under another name, a `const` holding the namespace, `namespaces.preload` and `createNamespaceSet` lists, and `formErrors` type arguments (`formErrors<LookupPath<Catalog, "checkout.payment">>()` → `formErrors(checkout, "payment")`). `namespacePreloadLinks(namespaces)` in a route's `head()` gets the page's route ids, `{ routes: matches.map((entry) => entry.routeId) }`. An import of a default-locale file (relative, a tsconfig `paths` alias, a package import or a package path) becomes the `#locales` import, reusing a value import the file has. A parent of several modules is resolved by the keys its translator reads, and so is a translator over the whole catalog (`const { t } = i18n.forLocale(locale)`); a namespace whose keys all lie in one nested module (`pages` when every key is under `pages.home`) becomes that module. Every script file below a project's root is converted, the tests its `include` or `exclude` leaves out too, each once, as the file of the deepest package it is in, but not the files git ignores, which are only read for what they import (a language file the config lists is converted, ignored or not);
- `defineI18n` (from `@typedintl/core`; a test's inline whole catalog and another library's stay) gets `load: namespaces()` in place of `messages` and `load`, its options passed on (`load: namespaces(options)` when they are a variable; `SplitNamespacesOptions` becomes `NamespaceRuntimeOptions`), `bindErrors(registry)` gets `{ namespace: errors }`, the config loses `catalogTypes`, `lazy`, `mount` and `namespaces` and its `ignoreUnused` ids of a mounted package become the package-qualified ids the workspace check reads (`kit.forms.email` → `packages/kit:forms.email`), barrels, the catalog-types declaration and the per-locale `splitCatalog` indexes go once nothing imports them, a whole catalogue built by spreading namespace modules is reported with each import of it, and catalog grouping goes from the Vite config (`manualChunks`, `codeSplitting.groups`) when nothing else is in it;
- `--workspace` converts every package with a config, and a package whose catalogs an app mounts is converted under its own config; the app imports them by package name when the importing file's package depends on the package, else by relative path (reported). A run that stopped part way resumes: a namespace whose `mount` entry is already gone is found in the packages the project depends on.

Files it does not rewrite are read too: every script of the workspace, its package with a typedintl config or without (a service, a script Node runs). What one imports is never deleted. Listed under "left to review", by file and line, are:

- each place a main-language file is read as plain words (`expect(words()).toEqual(en)`, `en.title`, through a barrel or a `const`, `typeof en`, `import("./locales/checkout/en")`): its default export is a namespace now, and nothing fails until the code runs. Read the words with `defaultWords(checkout)` from `@typedintl/core`, every language's with `bundledWords(checkout)`, their type with `WordsOf<typeof checkout>`. A barrel that re-exports one, in any form (`export { default as checkout } from`, `export * as`, an import exported again), is listed too, with what reads the words through it. This is listed by the run that converts the file, not by a later one;
- an import of a name that is the file's default export now, or of a path that names another file;
- a JSON catalog left next to the `.ts` file that has its words, because something still imports it. This is listed on every run until the JSON is gone.

What it cannot tell it leaves as it is and lists as `file:line: why`: keys of several modules, `preload(locale)` with no namespaces (which loads nothing in 0.4), a namespace built at run time (a template literal, `+`, a conditional, a `string` parameter) or passed with another argument, a translator passed on, an import through an alias it cannot resolve (a bundler alias; the files it may import are kept), a bundler rule that groups more than catalogs, and `msg("checkout.title")` and `<T id="checkout.title">`, which read the whole catalog and have no namespace form (translate with a translator of the namespace instead). An app that keeps a whole catalog (`defineI18n({ messages })` with whole-locale loaders) is left as it is. `--dry-run` prints the diff and writes nothing; a second run changes nothing and reports nothing new.

### Exit codes

Every command exits `2` on a usage error (unknown command or flag, bad value, `migrate` without `--out`, `--in-place` or `--dry-run`) or a runtime error (for example an unreadable file or an invalid config). Otherwise:

| Command            | `0`                      | `1`                                                                                                                                                                                                               |
| ------------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check`            | No errors                | Errors (including no catalog for the default locale, or a `catalogs` pattern that matches no file), warnings with `--fail-on-warnings`, or **no source files matched** (pass `--allow-empty` if that is expected) |
| `compile`          | Written, or up to date   | An invalid ICU message, an unparsable catalog, a catalog value that cannot be read statically (unless `--allow-dynamic`); with `--check`, output missing or stale                                                 |
| `migrate`          | Converted (warnings too) | Never                                                                                                                                                                                                             |
| `export`, `import` | Written                  | Never                                                                                                                                                                                                             |
| `gen errors`       | Generated, or up to date | The registry fails validation; with `--check`, output missing or stale                                                                                                                                            |
| `contract pull`    | Vendored                 | The registry fails validation, or its hash differs from `--frozen` / `--expect-sha256` (nothing is written)                                                                                                       |
| `contract check`   | No drift                 | Any finding: lock hash mismatch, generated files missing or stale, or a difference from `--against`                                                                                                               |
| `contract diff`    | Compatible changes       | A forbidden change, or with `--require-bump` a version bump smaller than the changes                                                                                                                              |
| `import-registry`  | Written                  | The converted registry fails validation                                                                                                                                                                           |

## Build plugins

Both plugins precompile the ICU messages of every catalog module (the `catalogs` globs of your config) at build time, report an invalid message at its `file:line:column`, and point `@typedintl/core/syntax/icu` at `@typedintl/core/syntax/icu/precompiled`: the same API without the ICU parser. Importers in `node_modules` keep the parser (they may format templates no catalog glob lists; on Turbopack this needs Next 16). A catalog key named `__proto__`, `constructor` or `prototype` fails the build, naming the key and the file; the plugins then mark JSON catalogs and catalog modules whose default export is a plain object literal (or `defineMessages({ ... })` of one) with `trustedCatalog` from `@typedintl/core`, so loading them skips the runtime key scan (about 0.5 ms for an 8k-key locale). Catalogs from `fetch` or other runtime sources keep the scan. Removing a plugin keeps the app working, with the parser bundled. Options: `root`, `configPath`, `exclude` (more importers that keep the parser) and `precompile`: `false` checks catalogs only, and `"client"` precompiles the browser build only. With `"client"`, server builds (Vite's SSR and other server environments such as a Cloudflare Worker, Next.js's server compilations) keep the parser and register no IR, so they do not carry the precompiled messages of every locale; their catalogs are still checked and marked trusted, and each message is parsed the first time the server formats it. Use it when a server bundle has a size cap, as edge runtimes and Workers do. Turbopack needs Next 16 for it (Next 15 precompiles every compilation).

```ts
// vite.config.ts (vitest.config.ts takes the same plugin)
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [typedintl(), react()] });
```

```ts
// next.config.ts
import { withTypedintl } from "@typedintl/cli/next";
import type { NextConfig } from "next";

const config: NextConfig = { reactStrictMode: true };

// webpack and Turbopack, server and client compilations alike.
export default withTypedintl(config, { root: import.meta.dirname });
```

### Namespaces with Vite

In an app on the namespace runtime (`defineI18n({ config, load: namespaces() })`), a namespace is the default-locale catalog module a component imports by a name that holds no language (`import checkout from "#locales/checkout"`, then `useTranslations(checkout)`). The name comes from one entry in the package's `package.json`, `"imports": { "#locales/*": "./src/locales/en/*.ts" }` (`"./src/locales/*/en.ts"` for `{namespace}/{locale}.ts` catalogs): the `catalogs` pattern with the default locale filled in. The Vite plugin does the rest, with nothing written to disk and nothing to configure:

- **Resolution.** An import of a default-locale catalog module whose default export is `defineMessages({ ... })` (from `@typedintl/core`), from code that is neither a catalog nor in `node_modules`, resolves to the namespace: a handle built in memory as `defineNamespace(id, { en: () => import("./en/checkout.ts?typedintl-words"), de: () => import("../de/checkout.ts?typedintl-words") })`, one chunk per locale. A words module (`?typedintl-words`) imports nothing: its words are plain data, and what the catalog transform registers (precompiled messages, trusted catalogs) is exported and registered by the definition's loader, so the runtime stays in the entry chunk instead of a chunk of its own that every page would load first. Every other import resolves as it is: another locale's module, a catalog's `import type` of the default locale, and the catalogs of an app with a whole catalog. A namespace's default locale must be such a `.ts` module, since TypeScript types a JSON import as its data; its other locales may be JSON.
- **Bundled namespaces.** A main-language file that default-exports `defineMessages({ ... }, { bundled: true })` becomes `defineBundled(id, locales, { en, de })`, which imports each locale's words statically: no words chunk, no preload and nothing sent with the page, and one copy that the entry and every lazy chunk share. `bundledWords(ns)` from `@typedintl/core/namespace` reads them in any locale with no instance. The option is read from the source, so only a literal `{ bundled: true }` counts (`typedintl check` reports anything else, and the option in another language's file). Every importer gets every language, so keep such namespaces small. An edited file of one updates the modules that import it, like code. `withTypedintl` and the Node register hook do the same.
- **Hoisting** (builds, the browser's code in development, and Vitest). Each `import("./literal")` whose module graph imports namespaces statically starts loading them, in the active locale, beside the chunk: `lazy(() => import("./chart"))` requests the chart's words with the chart, not after it ran. Computed from the module graph on every build, and in development from the modules as the server serves them, again after each file change (the server's own code is not hoisted while serving: it awaits each import). Under Vitest every environment is hoisted, so a test that renders a screen through `lazy()` finds its words loading as the browser does; each module reached through an `import()` is then transformed when the importer is, once per run (a generated suite of 50 test files over 100 lazy screens ran about 4% longer). The importer's code becomes, in all of them:

  ```js
  import { preloadNamespaces as __typedintl_preload } from "@typedintl/core/namespace";
  import __typedintl_ns0 from "\0typedintl-def:/app/src/locales/en/chart.ts";
  const Chart = lazy(() => (__typedintl_preload([__typedintl_ns0]), import("./chart")));
  ```

  One `__typedintl_nsN` per namespace, numbered in import order, and the `import()` itself unchanged inside the parentheses, so its value and its chunk are the same. This shape is stable: tools that read the output (bundle analyzers, a router's own transform after the plugin) may rely on it.

- **Words files** (app builds for the browser). The words of the namespaces used by the same entry and lazy chunks are written as data, one JSON file per locale (`assets/typedintl-<locale>-<group>.json`), so a page's words arrive in one request per locale and no words are code. The `<group>` is a hash of the group's words in every locale, so a namespace's definition is its id and that one name (`files("src:checkout", "typedintl-*-1a2b3c4d")`), whatever the number of locales, and the browser fetches `typedintl-<locale>-1a2b3c4d.json` from beside its chunks. A file holds each namespace's words, the ids of the ones not checked against the default locale, and their precompiled messages; a message's text is stored once (the precompiled form points at it in the words). Words that are more than plain data (a file that imports from the app, a value JSON has no form of) stay code, in a chunk per locale: on Vite 8 a Rolldown `codeSplitting` group (`codeSplitting: false` turns it off), on Vite 6 and 7 `manualChunks` (an app's own `manualChunks` function is wrapped; an object is left alone, with a warning). Library builds, development and tests keep the words as modules.
- **Words out of the server** (`typedintl({ serverWords: "client" })`). A server build then holds no words either: each definition names the client build's words files, and the server reads them when a request first needs them, through the reader the app sets once, `readWordsWith(...)` from `@typedintl/core/namespace`. `wordsFromAssets(env.ASSETS)` reads them from a Cloudflare Worker's assets binding (or any `(url) => Response` function), `wordsFromDirectory("dist/client")` from disk in Node. A file is read once per process or isolate, shared by the requests that wait for it; a read that fails is tried again by the next request. The server needs the client build's output at run time, so this is opt-in: the default, `"bundled"`, keeps the words in the server's code. A namespace no client code imports stays code in the server, as does every namespace when the server is built with no client build to read (with a warning).
- **Development.** An edited locale file updates its namespace in place, wherever it had loaded: no page reload, no state lost. A catalog file added or removed lists the catalogs again and reloads the page. Under Vitest, a module that imports a namespace depends on each of its locales' files, so `vitest related <file>` and watch mode run the tests whose words changed.
- **Chunk map.** The client build records, for each locale and namespace, the files holding its words, and for each code chunk the namespaces it imports. The entry's chunk lists the entry's own namespaces (what the app's root renders, an error page in the entry); a route definition in the entry that reads its page's namespace (a `head()` or loader beside the page's `import()`, or one part of a TanStack Start route file split from its component) leaves it to the page's chunk, so a page never hints another page's words. It hands this to the server build in memory (an app build of both environments, such as TanStack Start) and in Vite's cache folder (`node_modules/.vite/typedintl/`, for a server built by a separate command, which names the client's output with `typedintl({ clientOutDir: "dist/client" })`): never into source, and never into the client's output, so nothing about the build is served. A server build resolves `@typedintl/core/namespace/chunks` to it, so `namespacePreloadLinks(set, { code, locale })` from that module returns the hints of the namespaces a request used and, through `code` (a route's chunks: `routeChunks(router)` in TanStack Start), of those its chunks import, also on a cold server's first request: `{ rel: "preload", as: "fetch", crossOrigin: "anonymous", href }` for a words file, `{ rel: "modulepreload", href }` for words that stayed code. Spread each onto a `<link>`. In development and in the browser the module is a stub that returns no links. A relative `base` or `experimental.renderBuiltUrl` gives no hints, with a build warning.
- **Workspaces.** The plugin reads the app's config and the config of every workspace package that has one (the packages of `pnpm-workspace.yaml`, or the root `package.json` `workspaces`). Each package's catalogs are named by its own config and precompiled like the app's, and an app imports a package's namespaces like its own (`import button from "@acme/ui/locales/button"`). A namespace's id is `<package path>:<namespace>` (`packages/ui:button`), so two packages may both have a `common`. A package whose config does not load, or whose catalogs do not list, is left out with a warning.

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
});

// src/i18n.ts
import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu"; // ICU without the simple syntax
import config from "../typedintl.config";

export const i18n = defineI18n({ config, load: namespaces() });
```

### Namespaces with Next.js

`withTypedintl` resolves namespaces as the Vite plugin does: an import of a default-locale catalog module whose default export is `defineMessages({ ... })` (from `@typedintl/core`), from code that is not a catalog, becomes the namespace, built in memory as `defineNamespace(id, { en: () => import("./en/checkout.ts"), de: () => import("../de/checkout.ts") })`. A loader resolves each import with the bundler's own resolver (aliases included) and marks it (`?typedintl-ns`); the modules the mark names are built by the loader, never written. Every locale's words are a chunk of their own, loaded when a render needs them. An App Router route segment (`page`, `layout`, `template` or `default` under `app/` or `src/app/`, a Server Component) whose Client Components import namespaces through its static imports is wrapped so that it renders their words, in the request's locale (the request scope's, else the `[locale]` param), into its RSC payload, less those a layout or template around it, at or below `[locale]`, sends: the browser renders those components before hydration and after a client navigation without requesting their words.

```tsx nocheck
// src/i18n/index.ts: no `messages`, each namespace is its catalog module
export const i18n = defineI18n({ config, syntax: icuSyntax, load: namespaces() });
export const { getTranslations, useTranslations, IntlProvider } = createNextIntl(i18n, options);

// app/[locale]/checkout/page.tsx (Server Component)
import checkout from "#locales/checkout";
const t = await getTranslations(checkout); // or getTranslations(checkout, "summary")

// components/checkout-form.tsx ("use client")
const t = useTranslations(checkout); // suspends until the words of the provider's locale loaded
```

Webpack (`next build --webpack`, Next 15 and 16) and Turbopack with Next 16 (its `query` and `content` rule conditions). With Next 15, Turbopack has no rule conditions: the import stays the module itself, so a namespace carries the default locale only (`withTypedintl` warns when it runs under `--turbopack` there). Each App Router segment (`page`, `layout`, `template`, `default`) whose Client Components import namespaces sends their words, in the request's locale, with its RSC payload, so the browser renders them before hydration and after a client navigation with no request of its own. The loader finds them by following the segment's static imports through the app's code; it does not follow `import()` or modules under `node_modules`, so a Client Component from an installed package loads its namespaces when it renders. A segment sends its words again with each payload of it, as React Server Components do with any prop. Not done for Next.js (the Vite plugin does them): hoisting a namespace's load beside the `import()` that loads its reader, and grouping a page's words in one chunk per locale. A namespace module added while `next dev` runs is picked up after a restart.

### Node servers

`node --import @typedintl/cli/register server.js` registers module hooks (`module.registerHooks`, Node.js 22.15 or later) that do the same for a server run without a bundler: the config of the working directory (or `TYPEDINTL_ROOT`) is loaded and its catalogs, and those of the workspace's other projects, listed once at startup. Then `await i18n.forLocale(locale).loadNamespace(checkout)` loads German as it does English. Without the hook the import is the module itself, which carries the default locale only.

```json
{ "scripts": { "start": "node --import @typedintl/cli/register src/server.ts" } }
```

## Configuration

The CLI and the plugins read the first of `typedintl.config.ts`, `typedintl.config.mts`, `typedintl.config.json` and `.typedintlrc.json` in the project root (or `--config <file>`). A TypeScript config is the one your app imports too, through `defineConfig` from `@typedintl/core/config`:

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "fr"], // the first is the default locale
  syntax: "icu",
  catalogs: "locales/{locale}.json",
  include: ["src/**/*.{ts,tsx}"],
  ignoreUnused: ["legal."],
  rules: { "unused-key": "off", "extra-key": "error" },
});
```

The defaults differ by file type. A TypeScript or JavaScript config follows `defineI18n`: the default locale is the first of `locales` and the syntax is `"simple"`. A JSON config, or no config at all, defaults to `defaultLocale: "en"` and `syntax: "icu"`. Every key of a JSON config is optional, and an unknown key (or a `rules` key that is not a rule ID) is an error that suggests the closest name:

```json
{
  "defaultLocale": "en",
  "locales": ["en", "fr"],
  "catalogs": ["locales/**/*.{json,ts,mts,js,mjs}"],
  "include": ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
  "exclude": ["**/node_modules/**", "**/dist/**", "**/.tsbuild/**", "**/*.d.ts"],
  "syntax": "icu",
  "dynamicPrefixes": ["errors."],
  "ignoreUnused": ["legal."],
  "allowedStrings": ["OK"],
  "failOnWarnings": false,
  "workers": true,
  "compileOut": "src/i18n/icu.compiled.ts",
  "errors": { "registry": "errors.registry.json" },
  "rules": { "unused-key": "off", "extra-key": "error" }
}
```

### Catalog layouts

`catalogs` is a list of globs, a map from locale to globs, or a pattern with `{locale}` and `{namespace}`. With `{locale}` first (`locales/{locale}/{namespace}.ts`), the namespace is the file name. With `{namespace}` first (`locales/{namespace}/{locale}.ts`), it is the folder path: `locales/pages/auth/en.ts` holds the `pages.auth` namespace. A list of `{ pattern }` entries combines several layouts; where entries overlap, a later one wins.

A shared package (a UI kit's words) keeps its own config naming its own catalogs, and an app imports its namespaces like its own: `import button from "@acme/ui/locales/button"`, through the package's `exports` entry `"./locales/*"` (the same target as its `imports` entry). `typedintl check` in the app resolves the import to the package's catalog module, by the package's `exports`, a relative path, or a path alias, and checks the namespace in the app's locales only.

`index` files in the namespace position are barrels and are skipped. `typedintl migrate --from json --to ts` converts the namespace-first layout too (detected per file, or `--layout namespace-first`) and writes `locales/index.ts`, the default locale's catalog nested by namespace, to pass as `messages`. In a project of namespace modules (its default-locale catalog modules default-export `defineMessages`), it writes each catalog as a language file of the namespace the config's `catalogs` pattern names at its path, in the form of its siblings (`defineMessages({ … })` for the main language, `{ … } satisfies TranslationOf<typeof ns>` for the others), and no `index.ts`: nothing would import it.

### Unused-file tools (knip)

Only the main language's file of a namespace is imported by code (through `#locales/...`); the other languages' files are imported by the loaders the plugin writes at build time. A static import-graph tool such as [knip](https://knip.dev) does not see those loaders, so it reports every other language's file as unused. Make the catalog files entries, with the same glob as `catalogs`, next to the entries you already list:

```json
{
  "$schema": "https://unpkg.com/knip@5/schema.json",
  "entry": ["src/main.tsx!", "src/locales/**/*.ts!"]
}
```

The `!` keeps them entries in `knip --production`. In a monorepo, put the glob in each workspace that has catalogs (`"workspaces": { "packages/ui": { "entry": ["src/locales/**/*.ts!"] } }`). `typedintl check` still reports keys no code reads (`unused-key`), which knip cannot see.

### Rules

`check` reads `t()` calls, the namespaces of `useTranslations` and `getTranslations` (including `getTranslations({ namespace })`), `messagesOf` views, and keys built from conditionals, `||` / `??` and `const` strings; `.js`, `.mjs` and `.cjs` files are parsed as JSX. A key it cannot resolve is reported as `dynamic-key` (info) instead of being checked.

**Namespaces passed by value.** In `useTranslations(checkout)`, `useTranslations(checkout, "steps")`, `t.scope(checkout)`, `loadNamespace(checkout)`, `getTranslations(checkout)`, the hooks in `translationHooks`, `formErrors(checkout)`, `bundledWords(checkout)` (a use of every key) and `bindErrors(registry, { namespace: errors })`, `check` follows `checkout` to the catalog module its default import names: a module of the project's own `catalogs`, or of a workspace package's own config (found by the package's name and `exports`, or a relative path). An import path that is neither relative nor a workspace package (`@/locales/checkout/en`, `~/…`) is read as a path alias and matched against the end of the catalog modules' paths, when one alone matches; a tsconfig `paths` entry that maps to another folder name is not read. The keys read through the translator are checked against that module, and a template marks only its own shape used: ``t(`steps.${id}.title`)`` uses `steps.*.title` of that namespace, not the rest of `steps`. In a project whose default-locale catalog modules default-export `defineMessages(…)`, three rules apply: `indirect-namespace` (error) reports a namespace argument that is not such a default import (a string, a re-export from a barrel, a variable, the module of another locale), `unused-namespace` (warning) a namespace module no checked file imports, and `namespace-member-read` (error) words read off the import (`checkout.title`). A function's parameter passed on where a namespace goes is not followed: passed to a call that only loads (`intl.loadNamespace(namespace)`, `namespaces.preload(locale, [namespace])`, as in `loadNamespace: (namespace, locale) => intl.loadNamespace(namespace, locale)`), it is fine, since no keys are read through it; passed to `useTranslations`, it is `indirect-namespace`, unless the function is named in `translationHooks` (`function useUiWords(namespace: Namespace<W>) { return useTranslations(namespace) }`), and then the namespaces its callers pass are checked. A project with a whole catalog (`defineI18n({ messages })` and string scopes) checks as before.

**Importing namespaces by name.** Code imports a namespace by a name that holds no language: `#locales/checkout` for the project's own (through the `imports` of the importing file's nearest `package.json`, a `*` entry standing for one or more path segments, `pages/checkout` for `pages.checkout`), and `@acme/ui/locales/button` for a workspace package's (through that package's `exports`). The main language's file default-exports `defineMessages({ … })`, and every other language's file default-exports its words as a plain object, `{ … } satisfies TranslationOf<typeof checkout>`, with `import type checkout from "#locales/checkout"`. Namespaces loaded with `import("#locales/checkout")` count as imported. Three rules (errors) keep this form; none rewrites a file:

- `locale-imports-entry` reports, at `package.json`, a missing or wrong `"#locales/*"` entry (one that points at another locale or does not follow `catalogs`), and a workspace package whose namespaces another package imports but whose `exports` lack `"./locales/*"` with the same target. The message gives the line to add, such as `"imports": { "#locales/*": "./src/locales/*/en.ts" }`. Until it is added, `check` resolves `#locales/…` as that entry would.
- `language-file-import` reports a source file that imports a language file by its path (`./locales/checkout/en`, `@acme/ui/locales/button/en`) and names the specifier to import instead. A path to another package's namespace that the package closes with a `null` export (`"./locales/secret": null`) is accepted: no name reaches it, and `typedintl migrate` keeps that path.
- `language-file-form` reports a language file out of its form: the main one without `defineMessages` or with a check (checking itself is circular), `defineMessages` options other than a literal `{ bundled: true }`, another that calls `defineMessages`, lacks its check, is checked against another namespace or imports its namespace as a value (`import type` keeps the main language's words out of its words). When the default locale changed (`de` now, `en` before), it reports the namespace once: `de.ts` becomes `defineMessages({ … })` with no check, `en.ts` plain words with one, and `typedintl migrate --to namespaces` swaps them. It also reports a default-locale catalog module that mentions `defineMessages` but is not read as a namespace (the runtime and the bundler plugins read it as plain words).
- `orphan-language-file` reports a language file of another locale that checks itself against its namespace (`satisfies TranslationOf<typeof ns>`) while the namespace has no main-language file, removed or renamed: nothing loads or checks its words. Restore the main-language file, or delete the orphan.

A regional locale may be sparse: with `de` and `de-CH`, a key or a whole namespace file `de-CH` lacks is not `missing-key` when `de` has it, as at run time. A key no locale in the chain has is reported at the file of the locale that lacks it (or the file it would have), so `overrides` for that locale's files apply. Another project's namespace (a workspace package's, or a nested project's whose sources the `include` also scans) is compared only in that project's own locales, and its findings land on its own files. Its keys are reported as `unused-key` only by a run that checks every workspace project (`typedintl check --workspace` without `--package`), where a key is unused when no project that imports the namespace reads it; `typedintl check` in one app, or a run of some packages, cannot see every reader and leaves them out. Such a key is `packages/ui:button.ok` (its project's directory, then the key); an `ignoreUnused` entry matches it written either way, `packages/ui:button.*` or `button.*`.

**What counts as a translator.** Any function named `t` (a global, an import, a parameter such as a component's `{ t }` prop), an import renamed from one (`import { t as translate }`), any object's `.t` (`intl.t`, `useTranslations("auth").t`), the names in `translationFunctions` and the results of the hooks in `translationHooks`. The rule is by name, so another library's translator called `t` (`i18next.t`, `req.t` from an i18next middleware) is checked against your catalogs too: rename it, or exclude its files. A translator re-exported under another name from a module (`export { t as translate }`) is followed only when that name is in `translationFunctions`. `.vue` and `.svelte` files are not parsed: `include` patterns that match them get one error per extension.

**Form error codes count as used.** A code passed to a `formErrors<…>()` encoder from `@typedintl/core/forms` (`error("required")`, `error.rendered(code, shape)`, `error.raw(code, values)`) is a use of the full key, so codes need no `ignoreUnused` entry. The key prefix comes from the encoder's type argument: `LookupPath<Catalog, "error.form">` (codes under `error.form.`), `Catalog["error"]["form"]`, `typeof en.signup`, or a type alias of one of these declared in the same file. With namespaces it is the namespace's: `formErrors(payment)`, `formErrors(payment, "billing")` (codes under `billing.`; a sub-path that is not a static string is `dynamic-key`), `formErrors<typeof payment>()` and `formErrors<LookupPath<WordsOf<typeof payment>, "billing">>()`, the last two with a value or a type-only import of the namespace. `check` follows an encoder exported from one file and imported in another, by relative path, path alias (`@/lib/forms`, matched against the end of the file path) or barrel re-export. It also follows a code kept in a `const` string another file exports (`error(REASON)`, with `export const REASON = "reason.required"`, optionally `as const` or `satisfies`), and an encoder passed to a named function (`function photoErrors(raise: typeof error) { raise("photo.invalid") }`): the codes the function passes to that parameter are used in the namespace of every encoder its callers pass, in the same file or through imports. A code there that cannot be resolved is reported as `dynamic-key`. An encoder whose type argument is not one of these (an imported alias, say) is reported as `dynamic-key`, and the codes passed through it are not checked.

```ts nocheck
// src/forms/errors.ts
export const error = formErrors<LookupPath<CatalogContract, "error.form">>();

// src/signup/schema.ts
import { error } from "@/forms/errors";
z.string().min(1, error("required")); // uses error.form.required
```

**Strict preset.** `"strict": true` in the config (or `typedintl check --strict`) reports `dynamic-key`, `hardcoded-text`, `hardcoded-zod-message` and `translator-escape` as errors, so every key is checked and every string a user reads comes from a catalog. Entries in `rules` still win.

- `hardcoded-zod-message` finds literal messages in zod's message slots: `.min(1, "Required")`, `{ message: "…" }` / `{ error: "…" }` on checks and `refine`, `ctx.addIssue({ message: "…" })`, `z.string({ error: "…" })`. Catalog keys and lowercase codes (`"errors.required"`, `"too_short"`) and `msg()` descriptors are left alone. A warning by default, like `hardcoded-text`; set either with `rules`.
- `translator-escape` finds a translator from `useTranslations` / `getTranslations` used as a value: passed as an argument or prop, returned, or put in an object or array. The calls made through it elsewhere are not checked, so call it where it is created and pass the strings or `msg()` descriptors instead. Calls, `t.has` / `t.scope`, aliases and React dependency arrays are fine, and so is a translator passed to a form helper imported from `@typedintl/core/forms` (`createFormErrorFormatter(t, options)`, `createFormErrorFormatter([t, tShared])`, `createZodV4ErrorMap({ t })`): it translates the codes of `formErrors<…>()` encoders, which are checked where they are raised. Info by default.

`rules` sets a rule to `off`, `info`, `warning` or `error`. `overrides` sets them for the findings in some files only: each entry's `files` are globs relative to the root, matched against the source or catalog file a finding is in, and the last entry that matches and names a rule wins over `rules` and `strict`:

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  strict: true,
  overrides: [{ files: ["src/admin/**"], rules: { "hardcoded-text": "warning" } }],
});
```

The full reference is in [CLI reference](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#rules).

<!-- cli-rules:start -->

- `missing-key`: A default-locale key is missing in another locale.
- `extra-key`: A key exists in another locale but not in the default locale.
- `undefined-key`: Source code uses a key the default-locale catalog does not define.
- `unused-key`: A default-locale key is not referenced from source code.
- `dynamic-key`: A translation call's key (or its translator's namespace, or a form error encoder's catalog) cannot be resolved statically, so it is not checked; list its prefix in dynamicPrefixes or its keys in ignoreUnused. Info by default.
- `indirect-namespace`: A namespace argument (of useTranslations, getTranslations, t.scope, loadNamespace, formErrors, bindErrors or preload) is not the default import of a default-locale namespace module: a string, a re-export from a barrel, a variable or an expression. Projects with namespace modules only.
- `unused-namespace`: A default-locale namespace module (one that default-exports defineMessages) is not imported by any checked source file.
- `namespace-member-read`: Words are read off a namespace import (checkout.title): a namespace is a handle; read its words through a translator.
- `locale-imports-entry`: A project with namespace modules lacks the package.json imports entry #locales/* that follows its catalogs pattern (or the entry points at another locale), or a workspace package whose namespaces another package imports lacks the matching exports entry ./locales/*.
- `language-file-import`: A source file imports a language file by its path (./locales/en/checkout, @acme/ui/locales/en/button) instead of the namespace's name (#locales/checkout, @acme/ui/locales/button).
- `language-file-form`: A language file departs from its role's form: the main language default-exports defineMessages({ ... }) with no check (and no options but a literal { bundled: true }), every other one default-exports plain words with satisfies TranslationOf<typeof ns> against its own namespace, imported as a type; or a default-locale catalog module mentions defineMessages but is not read as a namespace.
- `orphan-language-file`: A language file of another locale checks itself against its namespace (satisfies TranslationOf) but the namespace has no main-language file: nothing loads or checks its words.
- `duplicate-key`: A catalog defines the same key twice (a duplicate JSON key, a dotted key next to the nested one, or two files for one namespace); one message is lost.
- `icu-syntax`: A message is not valid ICU MessageFormat.
- `icu-parity`: A translation's placeholders or tags differ from the default locale.
- `plural-completeness`: A plural message lacks CLDR categories the locale uses.
- `duplicate-value`: Several default-locale keys share the same text.
- `hardcoded-text`: User-visible text is written inline instead of through a catalog.
- `hardcoded-zod-message`: A zod validation message is written inline instead of coming from a catalog.
- `translator-escape`: A translator is passed on as a value, so the calls made through it are not checked.
- `missing-param`: A call does not pass a param the message uses.
- `unknown-param`: A call passes a param the message does not use.
- `invalid-catalog`: A catalog file could not be parsed.
- `source-parse-error`: A source file has a syntax error, so its translation calls were not (all) checked.
- `no-files`: No source files matched the include patterns.
- `error-registry-invalid`: The configured error registry cannot be loaded or is invalid.
- `error-message-missing`: An error code has no message in a locale.
- `error-message-orphan`: An error message exists for a code that is not in the registry.
- `error-param-undeclared`: An error message uses a param its code does not declare.
- `error-param-optional-in-message`: An error message uses an optional param.
- `error-param-type-mismatch`: An error message formats a param in a way its declared type does not allow.
- `error-enum-label-missing`: A registry enum value has no label in a locale.
- `error-generic-missing`: The generic error copy (generic.client/server/network, support) is missing.
- `error-title-has-params`: An error title or action uses a placeholder (they render without params).
- `error-action-parity`: An error action exists in some locales but not in the default locale.
- `error-render-failed`: An error message failed to render with sample params (check --render-errors).

<!-- cli-rules:end -->

## GitHub Action

[`Kentakoong/typedintl-action`](https://github.com/Kentakoong/typedintl-action) runs `typedintl check` with the CLI version your project installs or locks, turns findings into pull request annotations, writes a job summary and can write SARIF for code scanning.

```yaml
# .github/workflows/i18n.yml
name: i18n
on: [pull_request]
permissions:
  contents: read
jobs:
  typedintl:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version-file: package.json
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: Kentakoong/typedintl-action@v1 # or pin a commit SHA
        with:
          fail-on-warnings: "true"
          # sarif-file: typedintl.sarif  # for github/codeql-action/upload-sarif
```

Inputs: `working-directory`, `config`, `format` (default `github`), `sarif-file`, `fail-on-warnings`, `args` (one argument per line) and `version`. Outputs: `cli-version`, `exit-code`, `error-count`, `warning-count` and `sarif-file`. See the [action's README](https://github.com/Kentakoong/typedintl-action#readme) for the full reference and the code scanning example.

Without the action, run the CLI directly:

```yaml
- run: pnpm exec typedintl check --format github
- run: pnpm exec typedintl compile --check
```

See [CI](https://github.com/Kentakoong/typedintl/wiki/CI) for details.

## Guides and integrations

- [Organizing translations](https://github.com/Kentakoong/typedintl/wiki/Organizing-Translations): file layouts the CLI understands, namespaces, working with translators (`export` and `import`)
- [Message syntax](https://github.com/Kentakoong/typedintl/wiki/Message-Syntax): ICU, plural categories per locale, precompiling with `compile` and the build plugins
- [Error contract](https://github.com/Kentakoong/typedintl/wiki/Error-Contract): registries, `gen errors` and `contract`
- [CLI reference](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference) and [CI](https://github.com/Kentakoong/typedintl/wiki/CI)
- [Migrating](https://github.com/Kentakoong/typedintl/wiki/Migrating-to-typedintl): from next-intl, i18next and react-i18next, react-intl
- Integrations: [React](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React), [React with Vite](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React-and-Vite), [Next.js App Router](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Next.js), [TanStack Start](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-TanStack-Start), [Node servers](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Node-Servers), [Forms](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Forms), [API errors](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-API-Errors)

## Examples

Runnable apps in the repository: [`nextjs-app-router`](https://github.com/Kentakoong/typedintl/tree/main/examples/nextjs-app-router), [`tanstack-start`](https://github.com/Kentakoong/typedintl/tree/main/examples/tanstack-start), [`react-vite`](https://github.com/Kentakoong/typedintl/tree/main/examples/react-vite), [`node-hono`](https://github.com/Kentakoong/typedintl/tree/main/examples/node-hono), and the error contract shared with a Go service: [`api-contract`](https://github.com/Kentakoong/typedintl/tree/main/examples/api-contract) and [`go-api`](https://github.com/Kentakoong/typedintl/tree/main/examples/go-api).

## Programmatic API

The package root exports only the functions behind the commands (`checkProject`, `checkWorkspace`, `scanSourceFiles`, `compileProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `generateErrors`, `pullContract`, `checkContract`, `diffRegistries`, `importRegistry`), `formatDiagnostics`, `loadCliConfig`, `parseCliConfig`, `runCli`, in-memory and disk `SourceProvider`s, `CHECK_RULE_IDS` and their types. The scanner, transforms, formatters and other internals are not exported. The `typedintl` binary and the plugins are the supported interface.

## License

MIT
