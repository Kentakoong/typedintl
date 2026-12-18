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
typedintl gen catalog-types [--out <file>] [--check] [--config <file>]
typedintl contract pull [--from <path|https URL|git+https URL>] [--from-format <auto|typedintl|code-list-v3>] [--gen <ts|json|go|py>:<file>] [--frozen] [--expect-sha256 <hex>]
typedintl contract check [--against <path|URL>] [--from-format <auto|typedintl|code-list-v3>] [--format <pretty|json|github>] [--path-prefix <dir>]
typedintl contract diff <old> <new> [--require-bump] [--format <pretty|json|github>]
typedintl import-registry --from <code-list-v3|typedintl> <file> [--out <file>]
```

| Command             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`             | Validate catalogs and sources. Output as `pretty`, `json` (led by `"schemaVersion": 1`), `github` annotations or `sarif`; in a monorepo, `--path-prefix` (default: from `GITHUB_WORKSPACE`) makes their paths repository-relative. `--workspace` checks every package of a pnpm or npm workspace that has a typedintl config and reports one result. `--render-errors` renders every error code in every locale.                                                                                                                           |
| `compile`           | Precompile ICU messages for `@typedintl/core/syntax/icu/runtime` so the ICU parser stays out of your bundle (`--check` fails when the output is missing or stale). A catalog value it cannot read without running the module (a computed value, an import from a module that is not a catalog) fails the command, since its messages would be missing; `--allow-dynamic` compiles the rest. No matching catalog, or a `--cwd` that is not a directory, is an error.                                                                        |
| `migrate`           | Convert i18next or next-intl catalogs to ICU (plurals, ordinals, `_male`/`_female` context keys), or generate `as const` TypeScript catalogs. Writes to `--out <dir>` (keeping the `{lng}/{ns}` or `{ns path}/{lng}` layout) or `--in-place`; `--dry-run` previews. Category suffixes become a plural only with an `_other` form, and a plural never replaces an existing key. `--layout auto` tells locale folders from namespaces by the config's `locales` (else by known languages). Every result is checked with the ICU parser.      |
| `export`            | Write a JSON catalog as JSON, PO or XLIFF. With `--source`, keys the catalog lacks are exported untranslated (`msgstr ""`, XLIFF `needs-translation`).                                                                                                                                                                                                                                                                                                                                                                                     |
| `import`            | Read a translated PO, XLIFF 1.2 or JSON file back into a JSON catalog. Untranslated and fuzzy entries are left out (and listed) unless `--include-fuzzy` or `--source-fallback`; so are XLIFF units with inline elements (`<g>`, `<x/>`) and PO plural entries (`msgid_plural`). A file that does not parse (not PO, not XLIFF 1.2, JSON that is no object), PO entries that differ only by `msgctxt`, XLIFF files in several languages and keys that are both a message and a parent (`a` and `a.b`) are refused, and nothing is written. |
| `gen errors`        | Generate code from an error registry: a `defineErrors` TypeScript module, the canonical JSON (`--public` strips internal codes and descriptions), a Go package or a Python module. `--check` fails when `--out` is missing or stale.                                                                                                                                                                                                                                                                                                       |
| `gen catalog-types` | Write the declaration of the Vite plugin's `virtual:typedintl/catalogs` (see [Build plugins](#build-plugins)) to the config's `catalogTypes` (`--out` overrides it): its loaders keyed by the config's locales, and `Catalog`, the type of the `defaultLocale`'s catalog files at their namespaces, mounts included, selected namespaces only. `--check` fails when the file is missing or stale.                                                                                                                                          |
| `contract pull`     | Copy or fetch an error registry (path, `https://` or `git+https://`), validate it, vendor it with a lock file and generate code from it (`--gen`). A `code-list-v3` registry is converted on the way (`--from-format`).                                                                                                                                                                                                                                                                                                                    |
| `contract check`    | CI drift check of a vendored registry: lock hash, generated files, and (with `--against`) the upstream source.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `contract diff`     | Classify the changes between two registries as patch, minor, major or forbidden; `--require-bump` also checks the version bump. Each `contract` subcommand refuses the options of the others.                                                                                                                                                                                                                                                                                                                                              |
| `import-registry`   | Convert an error registry (`code-list-v3`, or `typedintl` to validate and normalize one) to the canonical `typedintl/errors-registry@1` JSON.                                                                                                                                                                                                                                                                                                                                                                                              |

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
typedintl gen catalog-types --check
typedintl contract pull --from git+https://github.com/acme/api.git#contract/errors.registry.json --gen ts:src/errors.registry.ts
typedintl contract diff base/errors.registry.json errors.registry.json --require-bump
```

### Monorepos

`typedintl check --workspace` reads the packages from `pnpm-workspace.yaml` (or the root `package.json` `workspaces`) and checks each package that has a typedintl config, using that package's own config. The result is the same as running `typedintl check --cwd <package>` in every package, combined into one report:

- file paths are relative to the workspace root, so `github` and `sarif` annotations land on the right files;
- `--format json` adds a `packages` list with each package's counts;
- the run fails when any package fails, or when a package matches no source files (unless `--allow-empty`);
- flags such as `--fail-on-warnings` and `--default-locale` apply to every package; `--config` is refused;
- the workspace root is not a package: a config there is not checked by `--workspace` (run `typedintl check` at the root for it);
- a package nested in another (`apps/web/admin` in `apps/web`) is checked only on its own, and a namespace several packages import (from a shared `packages/i18n`) has its findings reported once, its keys reported unused only when no package that imports it uses them, and its module reported as `unused-namespace` only when no package imports it.

Packages are checked one at a time and share one scanner thread pool, so the run costs about the same time as checking each package in turn and peaks at about one package's memory. Use `checkWorkspace()` for the same check from code.

### Moving to namespace values

`typedintl migrate --to namespaces` edits an app split by namespace (string namespaces, `lazyMessages`, `glob` loaders, `mount`, `@typedintl/core/split`) so that it type-checks on namespace values with no edit by hand:

- each default-locale catalog module becomes `export default defineMessages({ … })` (a named export becomes the default, and its importers follow; a JSON one becomes a `.ts` module, and the config gets its `{ pattern }`), and every other locale `export default { … } satisfies LocaleShape<typeof en>`;
- every namespace string becomes the import of its module, the rest of the path the second argument: `useTranslations("checkout.payment")` → `useTranslations(checkout, "payment")`, likewise `t.scope`, `loadNamespace`, `getTranslations`, the `translationHooks`, `namespaces.preload` and `createNamespaceSet` lists and `formErrors` type arguments. A parent of several modules is resolved by the keys its translator reads, and so is a translator over the whole catalog (`const { t } = i18n.forLocale(locale)`);
- `defineI18n` loses `messages` and `load`, `bindErrors(registry)` gets `{ namespace: errors }`, the config loses `catalogTypes`, `lazy`, `mount` and `namespaces`, barrels and the catalog-types declaration go once nothing imports them, and catalog grouping goes from the Vite config (`manualChunks`, `codeSplitting.groups`) when nothing else is in it;
- `--workspace` converts every package with a config, and a package whose catalogs an app mounts is converted under its own config; the app imports them by package name when the package exports them, else by relative path.

What it cannot tell (keys of several modules, a dynamic namespace, a translator passed on, a bundler rule that groups more than catalogs) it leaves as it is and lists as `file:line: why`. An app that keeps a whole catalog (`defineI18n({ messages })` with whole-locale loaders) is left as it is. `--dry-run` prints the diff and writes nothing; a second run changes nothing.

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

Both plugins precompile the ICU messages of every catalog module (the `catalogs` globs of your config) at build time, report an invalid message at its `file:line:column`, and point `@typedintl/core/syntax/icu` at `@typedintl/core/syntax/icu/precompiled`: the same API without the ICU parser. Importers in `node_modules` keep the parser (they may format templates no catalog glob lists; on Turbopack this needs Next 16). A catalog key named `__proto__`, `constructor` or `prototype` fails the build, naming the key and the file; the plugins then mark JSON catalogs and catalog modules whose default export is a plain object literal with `trustedCatalog` from `@typedintl/core`, so loading them skips the runtime key scan (about 0.5 ms for an 8k-key locale). Catalogs from `fetch` or other runtime sources keep the scan. Removing a plugin keeps the app working, with the parser bundled. Options: `root`, `configPath`, `exclude` (more importers that keep the parser) and `precompile`: `false` checks catalogs only, and `"client"` precompiles the browser build only. With `"client"`, server builds (Vite's SSR and other server environments such as a Cloudflare Worker, Next.js's server compilations) keep the parser and register no IR, so they do not carry the precompiled messages of every locale; their catalogs are still checked and marked trusted, and each message is parsed the first time the server formats it. Use it when a server bundle has a size cap, as edge runtimes and Workers do. Turbopack needs Next 16 for it (Next 15 precompiles every compilation).

```ts
// vite.config.ts
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [typedintl(), react()] });
```

The Vite plugin also records which client chunks hold each catalog module, by locale and namespace, with the chunks they import, and writes the record to `.vite/typedintl-namespace-chunks.json` in the client output. A server build resolves `@typedintl/core/split/chunks` to it, so `namespacePreloadLinks(namespaces)` from that module returns the `<link rel="modulepreload">` hints of the namespaces a request preloaded. An app build of both environments (TanStack Start) needs no option; a server built by a separate command names the client's output with `typedintl({ clientOutDir: "dist/client" })`. Namespaces are named as the `catalogs` of your config name them, so keep that in step with the pattern `splitNamespaces` reads. The file is emitted with the client build's assets and holds only the public paths of its chunks, nothing a browser could not already request. In development and in the browser the module is a stub that returns no links. A relative `base` or `experimental.renderBuiltUrl` gives no hints, with a build warning.

The Vite plugin also serves `virtual:typedintl/catalogs`, the per-locale namespace indexes of split loading, from the `catalogs` of your config: its default export maps each of the config's `locales` to a loader of that locale's index, for `splitNamespaces`. Each index is its own chunk, made of one `() => import()` per catalog file of its locale (listed by the plugin, not by `import.meta.glob`), so every namespace module stays its own chunk, a page loads only the namespaces it preloads, and the chunk map above lists each index under its locale. There is no index file per locale to keep, in the client build, the server build (TanStack Start loads the same catalogs) and Vitest with `plugins: [typedintl()]`. In development, a catalog file added or removed lists them again and reloads the page; an edit hot-updates like any module.

Its settings live in the config, one source for the plugin, `typedintl gen catalog-types` and `typedintl check`:

- `catalogTypes` is where the module's declaration goes (relative to the config's root, inside a folder your `tsconfig.json` includes). The plugin writes it on every build and dev server start, and again when a catalog file is added or removed; `typedintl gen catalog-types` writes it too, and `--check` fails in CI when it is missing or stale (line endings aside). It holds the loaders keyed by your locales, and `Catalog`: the `defaultLocale`'s catalog files at their namespaces, each typed as the module the runtime reads (the export named like its namespace, else the default export, with `as const` keys and texts), mounted catalogs of other packages included. `lazyMessages<Catalog>()` then types every key with no catalog index to write. JSON catalogs need `resolveJsonModule` in the app's `tsconfig.json`; the declaration imports them with `with { type: "json" }`, which `module: "nodenext"` requires and the other `module` settings accept in a type. `.js` catalogs need `allowJs`. The declaration says so in a comment when it has either. The file starts with `// @generated` and `/* eslint-disable */` / `/* oxlint-disable */`, and is printed as Prettier prints it with its defaults (keys quoted only where they must be, one alias per catalog file), so formatters leave it as it is and `--check` stays byte-stable; at another `printWidth` only a very long catalog path can reflow (ignore the file in the formatter then). Without `catalogTypes`, `"types": ["@typedintl/cli/vite/client"]` in your `tsconfig.json` types the module loosely (any locale, no `Catalog`); use one or the other.
- `namespaces` on a `catalogs` entry selects the namespaces of its files the app reads, for a shared package with more than the app needs: the others would be chunks no page loads. Names are dotted and carry the entry's `mount` (`"ui.forms"`). A listed namespace keeps the files that hold its keys (its own, its parents' and its children's). Everything else drops out of the indexes, of `Catalog` (so code reading an unselected namespace fails to type-check) and of `typedintl check`. A listed name no file holds is an error of the build, `gen catalog-types` and `check`, with a hint when the mount is missing; an empty list, or a key an entry does not have (`namespace:`), is a config error. The runtime `glob()` of `@typedintl/core` does not read `namespaces`: it loads every module its bundler glob matched.
- Modules merge in config order: a later `catalogs` entry wins over an earlier one, and within an entry a namespace's module wins over its parent's. `Catalog` merges the same way, so the type and the runtime agree on every overlapping key.
- `typedintl({ freezeCatalogs: false })` turns off what is on by default: deep-freezing what each catalog module exports when it loads, so a mutation of a catalog every request shares throws where it happens. A re-exported module namespace (`export * as name from`) is walked, not frozen.

A catalog file whose path does not tell its namespace (a glob map entry such as `other/*-messages.json`), with `?` or `#` in its path, or on another drive than `catalogTypes` fails the build with its name. Importing `virtual:typedintl/catalogs/<locale>` for a locale the config does not list fails too. Each locale's index chunk is named `typedintl-catalogs-<locale>-<hash>.js`. An app that groups chunks (`manualChunks`, chunk groups) tells a locale index from other modules with `catalogIndexLocale(id)` (its locale, or `undefined`) or `isCatalogIndexId(id)` from `@typedintl/cli/vite`, not by its id, which is not a public contract: keep each index out of a group shared across locales, so its locale loads only its own namespaces. An index chunk that imports a chunk shared across locales still gets its preload hints.

The catalogs of a shared package belong in the config's `catalogs`, as a pattern outside the root with a `mount`, as they do for `typedintl check`: the plugin precompiles them, hints them, indexes and types them from there.

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: [
    { pattern: "src/locales/{namespace}/{locale}.ts" },
    {
      pattern: "../../packages/ui/locales/{namespace}/{locale}.ts",
      mount: "ui",
      namespaces: ["ui.forms"],
    },
  ],
  catalogTypes: "src/typedintl-catalogs.d.ts",
});
```

```ts
// vite.config.ts (vitest.config.ts takes the same plugin)
import { typedintl } from "@typedintl/cli/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [typedintl()] });
```

```ts nocheck
// src/i18n.ts
import { defineI18n, lazyMessages } from "@typedintl/core";
import { splitNamespaces } from "@typedintl/core/split";
import catalogs, { type Catalog } from "virtual:typedintl/catalogs";

export const i18n = defineI18n({
  config,
  messages: lazyMessages<Catalog>(),
  load: splitNamespaces(catalogs),
});
```

```ts
// next.config.ts
import { withTypedintl } from "@typedintl/cli/next";
import type { NextConfig } from "next";

const config: NextConfig = { reactStrictMode: true };

// webpack and Turbopack, server and client compilations alike.
export default withTypedintl(config, { root: import.meta.dirname });
```

### Namespaces with Next.js

`withTypedintl` resolves namespaces as the Vite plugin does: an import of a default-locale catalog module whose default export is `defineMessages({ ... })` (from `@typedintl/core`), from code that is not a catalog, becomes the namespace, built in memory as `defineNamespace(id, { en: () => import("./en/checkout.ts"), de: () => import("../de/checkout.ts") })`. A loader resolves each import with the bundler's own resolver (aliases included) and marks it (`?typedintl-ns`); the modules the mark names are built by the loader, never written. Every locale's words are a chunk of their own, loaded when a render needs them.

```tsx nocheck
// src/i18n/index.ts: no `messages`, each namespace is its catalog module
export const i18n = defineI18n({ config, syntax: icuSyntax });
export const { getTranslations, useTranslations, IntlProvider } = createNextIntl(i18n, options);

// app/[locale]/checkout/page.tsx (Server Component)
import checkout from "@/i18n/locales/en/checkout";
const t = await getTranslations(checkout); // or getTranslations(checkout, "summary")

// components/checkout-form.tsx ("use client")
const t = useTranslations(checkout); // suspends until the words of the provider's locale loaded
```

Webpack (`next build --webpack`) and Turbopack with Next 16 (its `query` and `content` rule conditions). With Next 15, Turbopack has no rule conditions: the import stays the module itself, so a namespace carries the default locale only. Not done for Next.js (the Vite plugin does them): hoisting a namespace's load beside the `import()` that loads its reader, grouping a page's words in one chunk per locale, and the server's list of namespaces a page used (the client loads each namespace it renders, suspending during hydration until its words arrived). A namespace module added while `next dev` runs is picked up after a restart.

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

A shared package (a UI kit's words) keeps its own config naming its own catalogs, and an app imports its namespaces like its own: `import button from "@acme/ui/locales/button/en"`. `typedintl check` in the app resolves the import to the package's catalog module, by the package's `exports` (or a path in it), a relative path, or a path alias, and checks the namespace in the app's locales only.

`index` files in the namespace position are barrels and are skipped. `typedintl migrate --from json --to ts` converts the namespace-first layout too (detected per file, or `--layout namespace-first`) and writes `locales/index.ts`, the default locale's catalog nested by namespace, to pass as `messages`.

### Rules

`check` reads `t()` calls, the namespaces of `useTranslations` and `getTranslations` (including `getTranslations({ namespace })`), `messagesOf` views, and keys built from conditionals, `||` / `??` and `const` strings; `.js`, `.mjs` and `.cjs` files are parsed as JSX. A key it cannot resolve is reported as `dynamic-key` (info) instead of being checked.

**Namespaces passed by value.** In `useTranslations(checkout)`, `useTranslations(checkout, "steps")`, `t.scope(checkout)`, `loadNamespace(checkout)`, `getTranslations(checkout)`, the hooks in `translationHooks`, `formErrors(checkout)` and `bindErrors(registry, { namespace: errors })`, `check` follows `checkout` to the catalog module its default import names: a module of the project's own `catalogs`, or of a workspace package's own config (found by the package's name and `exports`, or a relative path). An import path that is neither relative nor a workspace package (`@/locales/checkout/en`, `~/…`) is read as a path alias and matched against the end of the catalog modules' paths, when one alone matches; a tsconfig `paths` entry that maps to another folder name is not read. The keys read through the translator are checked against that module, and a template marks only its own shape used: ``t(`steps.${id}.title`)`` uses `steps.*.title` of that namespace, not the rest of `steps`. In a project whose default-locale catalog modules default-export `defineMessages(…)`, three rules apply: `indirect-namespace` (error) reports a namespace argument that is not such a default import (a string, a re-export from a barrel, a variable, the module of another locale), `unused-namespace` (warning) a namespace module no checked file imports, and `namespace-member-read` (error) words read off the import (`checkout.title`). A project with a whole catalog (`defineI18n({ messages })` and string scopes) checks as before.

**What counts as a translator.** Any function named `t` (a global, an import, a parameter such as a component's `{ t }` prop), an import renamed from one (`import { t as translate }`), any object's `.t` (`intl.t`, `useTranslations("auth").t`), the names in `translationFunctions` and the results of the hooks in `translationHooks`. The rule is by name, so another library's translator called `t` (`i18next.t`, `req.t` from an i18next middleware) is checked against your catalogs too: rename it, or exclude its files. A translator re-exported under another name from a module (`export { t as translate }`) is followed only when that name is in `translationFunctions`. `.vue` and `.svelte` files are not parsed: `include` patterns that match them get one error per extension.

**Form error codes count as used.** A code passed to a `formErrors<…>()` encoder from `@typedintl/core/forms` (`error("required")`, `error.rendered(code, shape)`, `error.raw(code, values)`) is a use of the full key, so codes need no `ignoreUnused` entry. The key prefix comes from the encoder's type argument: `LookupPath<Catalog, "error.form">` (codes under `error.form.`), `Catalog["error"]["form"]`, `typeof en.signup`, or a type alias of one of these declared in the same file. `check` follows an encoder exported from one file and imported in another, by relative path, path alias (`@/lib/forms`, matched against the end of the file path) or barrel re-export. It also follows a code kept in a `const` string another file exports (`error(REASON)`, with `export const REASON = "reason.required"`, optionally `as const` or `satisfies`), and an encoder passed to a named function (`function photoErrors(raise: typeof error) { raise("photo.invalid") }`): the codes the function passes to that parameter are used in the namespace of every encoder its callers pass, in the same file or through imports. A code there that cannot be resolved is reported as `dynamic-key`. An encoder whose type argument is not one of these (an imported alias, say) is reported as `dynamic-key`, and the codes passed through it are not checked.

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
