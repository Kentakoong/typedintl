# @typedintl/cli

The command line and build tools for [typedintl](https://github.com/Kentakoong/typedintl/tree/main/packages/typedintl).

- **Check** catalogs and code in CI: missing and unused keys, ICU syntax, plurals, hardcoded text.
- **Precompile** ICU messages at build time with the Vite and Next.js plugins, so the parser stays out of your bundle.
- **Migrate** from i18next and next-intl.
- **Exchange** catalogs with translators as PO or XLIFF.
- **Share** typed error registries across TypeScript, Go and Python.

## Install

```bash
pnpm add -D @typedintl/cli
```

The binary is named `typedintl`.

| Requirement       | Version                                                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js           | 22.12 or newer. 22.18 or newer to load a `typedintl.config.ts` or a TypeScript registry                                                                                            |
| Modules           | ESM only                                                                                                                                                                           |
| `@typedintl/core` | Peer dependency of the same version: both packages always release together, so upgrade them together. The plugins use your app's copy, so their output always matches your runtime |
| Vite              | 6.4+, 7.3+ or 8.4+, only for `@typedintl/cli/vite`                                                                                                                                 |
| Next.js           | 15.5+ or 16.4+, only for `@typedintl/cli/next`                                                                                                                                     |

## Commands

| Command           | What it does                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `check`           | Validates catalogs and source code                                                               |
| `explain`         | Prints every key's params and tags as JSON: the contract call sites must meet                    |
| `migrate`         | Converts i18next, next-intl or JSON catalogs to namespace modules, or moves an app to namespaces |
| `export`          | Writes a locale's namespace modules (or one catalog) as JSON, PO or XLIFF                        |
| `import`          | Merges a translated PO, XLIFF 1.2 or JSON file into the language files, key by key               |
| `gen errors`      | Generates TypeScript, JSON, Go or Python code from an error registry                             |
| `contract pull`   | Fetches an error registry, vendors it with a lock file and generates code from it                |
| `contract check`  | Checks a vendored registry for drift in CI                                                       |
| `contract diff`   | Classifies the changes between two registries as patch, minor, major or forbidden                |
| `import-registry` | Converts an error registry to the canonical `typedintl/errors-registry@1` JSON                   |

Run `typedintl <command> --help` for every flag. The [CLI reference](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference) covers each command in full.

**Exit codes:** `0` means success, `1` means findings, and `2` means a usage or runtime error. `migrate`, `export` and `import` never exit `1`.

## Check

```bash
typedintl check                        # readable output
typedintl check --format github        # pull request annotations
typedintl check --format sarif         # code scanning
typedintl check --workspace            # every package of a pnpm or npm workspace
```

- `check` fails when no source files match. Pass `--allow-empty` if that is expected.
- `--fail-on-warnings` fails on warnings too. `--strict` reports five rules as errors (see [Rules](#rules)).
- `--workspace` checks each package with its own config and prints one report. `checkWorkspace()` does the same from code.

See [Monorepos](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#monorepos) and [CI](https://github.com/Kentakoong/typedintl/wiki/CI).

### Git hooks, task caches and reports

```bash
typedintl check --files src/app.ts locales/en/home.ts   # report only these files
typedintl check --catalogs-only                         # catalogs only, no source scan
typedintl check --print-inputs                          # the globs the check reads
typedintl check --report-file report.txt                # also write the report to a file
```

- `--files` reports, and fails on, only the findings in the files you name, for a pre-commit or pre-write hook. The whole project is still read. A catalog also reports its namespace's files in the other languages (a changed English file puts missing keys in them) and the sources that read the namespace (a removed key is undefined there). A source file also reports the catalogs of the namespaces it reads (a key it stopped reading is unused); one that reads no key now (it may have read some) reports every catalog its project loads. A catalog that other packages load (`catalogs: "../web/locales/..."`) counts for each of them, so its readers there are reported too. A catalog path that no longer exists counts as one, so its other languages are checked. A directory names its files; a path that matches nothing, or lies outside the project, is warned about on stderr. Findings that name no file are left out. Paths are relative to `--cwd`, or to the workspace root with `--workspace` (each package expands as it does alone). A catalog layout given as a per-locale map is matched by the files it lists only.
- `--catalogs-only` scans no source file and turns off the rules that read sources. It is for a package that holds only copy (a docs or legal site's text), or a hook where translators edit catalogs.
- `--print-inputs` prints the config files (and the configs they extend), the files the error registries and the `customRules` module import, the tsconfig files key types read (and what they `extends` or `references`), `package.json`, the workspace root's `package.json` and `pnpm-workspace.yaml`, the catalogs and the sources the check reads, then the excluded globs as `!` entries, one per line (`--format json` for a list). Paths are relative to `--cwd`, or the workspace root with `--workspace`. Without `--workspace`, the workspace packages the project lists as dependencies follow, written `../../packages/ui/...`: their catalogs are what it checks against. A config file that a package brought (in `node_modules`) is listed, and no exclusion drops it.

  `--print-inputs=turbo` prints the entries of a `turbo.json` task's `inputs`, ready to paste: paths in the project stay plain and paths outside it are anchored at the root (`$TURBO_ROOT$/packages/ui/...`), since turbo takes no `../` path. A persistent result cache is the task runner's job: keyed on these inputs, a changed catalog or source reruns the check and an unchanged one is replayed.

- `--report-file <file>` writes the report as printed (the same `--format`, no colors), whether the check passes or fails.

`typedintl explain` prints `{ defaultLocale, locales, keys: { key: { params, tags } } }`: the call contract of every key, from the default language's message, for a script that must not parse catalogs.

## Migrate

```bash
typedintl migrate --from i18next --in public/locales --out src/locales --dry-run
typedintl migrate --to namespaces --workspace --dry-run
```

`--from i18next`, `--from next-intl` and `--from json` write one namespace module per file in one run, even in a fresh project: `defineMessages` for the default locale, `satisfies TranslationOf<typeof ns>` for the others. They convert plurals, ordinals and `_male`/`_female` context keys to ICU, and note keys that look like other context variants (`greeting_formal` and `greeting_casual` beside `greeting`), which stay plain keys. A whole-locale file (`en.json`) becomes one namespace per top-level object. `migrate` prints the `catalogs` pattern and the `"#locales/*"` import to set. A language file that exists is left as it is (`--force` overwrites it). `--to icu` writes ICU JSON instead, and leaves a JSON file that exists as it is too, but rewrites its inputs with `--in-place`. `--dry-run` previews the result. See [Migrating](https://github.com/Kentakoong/typedintl/wiki/Migrating-to-typedintl).

typedintl loads catalogs from TypeScript or JavaScript modules only. `check` reports each JSON catalog (a JSON file named for a locale where the `catalogs` globs look) with the command that converts it, and the build plugins fail on one. Other JSON, such as `tsconfig.json` or fixtures, is not a catalog. Once the language files are written and `check` passes, delete the JSON files.

An app that loads whole catalogs (`messages: en`, a `load` of whole locales) also moves its code to namespaces: `load: namespaces()` from `@typedintl/core/namespace`, and `useTranslations(homePage)` with `import homePage from "#locales/HomePage"` in place of `useTranslations("HomePage")`. `--to namespaces` does this for an app that already reads string namespaces.

`--to namespaces` moves an app to namespace imports with no edits by hand:

- It adds the `"#locales/*"` entry to each `package.json`.
- It rewrites each language file into its form: `defineMessages` for the main language, `satisfies TranslationOf<typeof ns>` for the others.
- It turns namespace strings into imports: `useTranslations("checkout.payment")` becomes `useTranslations(checkout, "payment")`.
- It replaces `messages` and `load` with `load: namespaces()`.
- It lists what it cannot convert, as `file:line: why`, and what you should review.

A second run changes nothing.

## Translation files

```bash
typedintl export --locale fr --out fr.po
typedintl import --in fr.po --locale fr
```

The format is `po`, `xliff` or `json`; without `--format`, the extension of the file names it (`.po`, `.xliff` or `.xlf`, `.json`). `import` refuses a file whose extension names none of them until you pass `--format`, and `export` to stdout writes PO.

`export` reads the locale's namespace modules, every key below its namespace (`checkout.title`), with the default locale as the source. A locale with no files yet exports the source keys, untranslated. A value it cannot read without running the module, such as a spread of an import, is left out with a warning.

`import` merges each namespace's words into its language file of that locale, key by key: it replaces the string literals of the keys that changed and adds the missing keys. Keys the file holds and the import lacks stay, and so do comments, quotes and formatting. The words take the default locale's shape, so lists stay lists and flat JSON keys nest where the default locale nests them. In another locale, keys the default locale lacks are left out with a warning. It refuses, and writes nothing, when a changed key is not a literal, a file does not parse or cannot be read, or a file cannot be written there. A new file goes where the `catalogs` pattern puts it. `--in` and `--out` take one language file or a JSON file instead. A file that names its language (PO `Language:`, XLIFF `target-language`) must name the locale it goes into, `--locale` or that of the `--out` language file: the match ignores case and reads `_` as `-`, so `pt_BR` goes into `pt-BR`. A target with no region also takes a region of its language: a PO `Language: de_DE` goes into `de` or `de.ts`, but not into `pt-BR` from `pt_PT`, and a header script must be the language's own (`zh_Hans_CN` goes into `zh`, `zh_Hant_TW` does not).

To port a branch's translation file into the language files, pass the revision the branch forked from with `--base`. The import compares three versions: the file now, its copy at that revision, and the language files. It imports only the keys the branch changed, so text the target changed since stays. A key both sides changed is a conflict, and the import stops and writes nothing. That includes a key the target deleted or rewrote as another type, from a message to an object or back. Pass `--on-conflict ours` to keep the language files' version, or `--on-conflict theirs` to take the branch's. A list is one value: the import takes it whole, or not at all. A list the branch holds with an untranslated item is never taken: it changes nothing when its translated items are as they were, and is a conflict otherwise, which `--on-conflict theirs` refuses with a warning. When `--in` itself was not at that revision, every key counts as added, and the import says so. A path given after the revision must name a file there.

`--prune` also removes the keys the file held at that revision and lacks now, unless the target changed their text since then. A key the file still lists without a translation is not removed: a fuzzy or empty PO entry, an XLIFF unit to translate or review, or a JSON `null`. An object left empty goes too. Keys the target added below a removed object stay, with a warning. A namespace the branch removed is named, and you delete its files. A key removed from the default locale that other locales still hold is reported.

To port one namespace from a branch checked out in another worktree, give the base copy's path from the repository root after the revision. The first `:` outside a reflog date `@{...}` splits the revision from the path:

```bash
typedintl import --format json \
  --in ../app-feature/locales/en/editor.json --out locales/editor/en.ts \
  --base "$(git merge-base main feature):locales/en/editor.json" --prune
```

## Build plugins

The plugins precompile ICU messages at build time and report a bad message at its line. Remove a plugin and the app still works, with the parser bundled.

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

On Node without a bundler, `@typedintl/cli/register` resolves namespaces the same way (Node 22.15 or newer):

```json
{ "scripts": { "start": "node --import @typedintl/cli/register src/server.ts" } }
```

| Option            | What it does                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`            | The project root                                                                                                                                                            |
| `configPath`      | The config file to read                                                                                                                                                     |
| `exclude`         | More importers that keep the ICU parser                                                                                                                                     |
| `precompile`      | `false` only checks catalogs. `"client"` precompiles the browser build only, for size-capped servers                                                                        |
| `serverWords`     | `"auto"` (default): a Workers build reads its words from its assets binding, others keep them as code. `"client"`: always read the client's files. `"bundled"`: always code |
| `clientOutDir`    | The client's output folder, for a server built by a separate command                                                                                                        |
| `loaderFunctions` | Functions the app hands a module loader to (`["createModuleLoader", "React.lazy"]`): an `import()` in their arguments resolves once its words loaded too                    |

A catalog key named `__proto__`, `constructor` or `prototype` fails the build. See [Build plugins](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#build-plugins-typedintlclivite-and-typedintlclinext).

### What the plugins do with namespaces

- **Resolve.** `import checkout from "#locales/checkout"` becomes a handle that loads each language on demand. Nothing is written to disk.
- **Bundle.** A namespace marked `{ bundled: true }` ships with the code that imports it: every language on a server, and in a browser build the main language, with each other language a file of its own. A server-rendered page carries its own language's words in its HTML (`set.dehydrate()`, compiled messages included), so the browser requests no file for them. Where a page carried none, a render waits for the language's file like any namespace, and its fallback languages show (the main one last) only when that file could not be fetched. With `precompile: "client"` a server has no compiled messages to send: the browser requests the file as it starts, and `namespacePreloadLinks(set, { locale })` hints it.
- **Hoist.** `lazy(() => import("./chart"))` requests the chart's words together with the chart, in builds, in the browser and under Vitest. With `typedintl({ loaderFunctions: ["lazy"] })`, that `import()` also resolves only once those words loaded, as `loadWithWords` does: list the functions your code hands a loader to (`createModuleLoader`, `React.lazy`, by the name it calls them by). A listed call with no `import("...")` in its arguments (`createModuleLoader(load)`) cannot wait, and the plugin warns of it with its file and line. An `import()` of a variable cannot be followed: its module is known only at run time.
- **Routes.** (Vite) A TanStack Router or Start route's `beforeLoad`, `loader` and `head`, and a React Router route module's loaders, actions and `meta`, find their words loaded: the plugin loads what that code imports before it runs (from a helper module, only the exports it imports), in builds, in development, on the server and under Vitest. Components are left out (`useTranslations` waits). `TYPEDINTL_DEBUG_ROUTES=1` logs each route's reads. See [Routes load what they read](https://github.com/Kentakoong/typedintl/tree/main/packages/typedintl#routes-load-what-they-read).
- **Words files.** In app builds, the words a page uses are one JSON file per locale that the browser fetches. No words are code. In an app that can import at least 100 namespaces (its own, and those of the workspace packages its `package.json` depends on), code that loads a lazy page's words ahead (a hoisted `import()`, a route) names a group of those files, not the page's namespaces, so the entry holds no definition of a namespace that only lazy pages read. The file names are in a chunk of their own that the browser fetches when it is idle, or with the first page that needs it.
- **Words out of the server.** With `typedintl({ serverWords: "client" })` the server build holds no words and reads the same files through `readWordsWith(...)` (see [`@typedintl/core`](https://github.com/Kentakoong/typedintl/tree/main/packages/typedintl#namespaces)).
- **Cloudflare Workers, no code.** The default, `serverWords: "auto"`, does that by itself in a build for Workers (`@cloudflare/vite-plugin`, or any environment that resolves the `workerd` condition) whose Wrangler config names an assets binding (`"assets": { "binding": "ASSETS" }`). The Worker reads each words file from that binding once per isolate, under the path of `base` (or at the root, where the Cloudflare plugin stores the client build). It imports `cloudflare:workers` only to read, so the built Worker still loads in Node with a `readWordsWith(...)` of your own, which always wins. The build fails if the config the plugin resolved (`wrangler.json`) names another binding. A Worker whose config names no binding, or whose `base` is a full URL, keeps its words as code and says so. Node builds keep their words as code.
- **Build order.** On Vite 7 and later, the client is built just before the first server that reads its files, whatever the builder's order, and after other plugins' `buildApp` steps (Nitro's). Vite 6 has no `buildApp` hook: build the client first in `builder.buildApp`.
- **Build-output check.** A server build that read the client build fails when a file it reads or hints is missing from the client's output (or from below its base path there), naming the file, its locale and namespaces, and the cause. The same goes for `serverWords: "client"` with no client build to read. Nothing the build only needs for itself lands in the client's output: the record of the client build stays in Vite's cache folder.
- **Preload hints under any `base`.** With a relative `base`, or an `experimental.renderBuiltUrl` that decides URLs at run time, `namespacePreloadLinks(set, { code, locale })` hints each file under the URL of the page's own code chunks. A URL that `renderBuiltUrl` names is hinted as it is.
- **Hot update.** In development, an edited language file updates in place, with no reload.
- **Next.js.** Each page sends its Client Components' words with its RSC payload. On Turbopack, namespaces need Next 16.

## Configuration

The CLI and the plugins read the first of `typedintl.config.ts`, `typedintl.config.mts`, `typedintl.config.json` and `.typedintlrc.json`, or `--config <file>`. Your app imports the same TypeScript config.

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "de"], // the first is the default locale
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
  ignoreUnused: ["legal."],
  rules: { "unused-key": "off", "extra-key": "error" },
});
```

- A TypeScript config defaults to the simple syntax. A JSON config, or no config, defaults to `defaultLocale: "en"` and `syntax: "icu"`.
- `catalogs` takes globs, a map from locale to globs, or a pattern with `{locale}` and `{namespace}`.
- A shared package keeps its own config. Apps import its namespaces as `@acme/ui/locales/button`, through its `"./locales/*"` export. A project that only reads another package's namespaces (a UI package checked against its own sources) sets `catalogs: []`.

### One base for every package

A workspace states its locales and rules once and each package extends them. In a TypeScript config, `extendConfig` combines the base object with the package's own fields, so the app and the CLI read the same result:

```ts
// typedintl.base.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "de"],
  requiredLocales: ["en", "de"], // the floor: a package adds locales, never drops one
  syntax: "icu",
  rules: { "unused-key": "off" },
});
// typedintl.config.ts
import { extendConfig } from "@typedintl/core/config";
import base from "./typedintl.base.ts";

export default extendConfig(base, {
  locales: ["en", "de", "fr"],
  catalogs: "src/locales/{locale}/{namespace}.ts",
});
```

A JSON config, or a TypeScript one the CLI alone reads, names its bases with `"extends"`: a path relative to the file, or a package's file (`"@acme/i18n/typedintl.json"`). Later bases win over earlier ones, and the config over all of them. Values are replaced, except `rules` and `errors` (merged key by key), `overrides` (the base's first, so the config's win) and `requiredLocales` (united). Paths in a base (`catalogs`, `include`) are relative to the package that extends it, not to the base file. A base may sit anywhere inside the workspace; one outside it needs `--allow-outside-root`. A base from a package (a specifier that is no `./` or `../` path, a path into `node_modules`, also through a symlink, and any file such a base extends) cannot name a module for the CLI to import: `customRules` and an `errors` registry are refused there, and so is an `extends` of a `.ts`, `.mjs` or other script config, each with an error that says to name it in your own config. Extending a package's JSON config therefore runs none of its code. A `.ts` or `.mjs` base is imported to be read, so one from a package runs only when your own config names it in `extends`. A base named by a relative path is your own file and may set both. Keys named `__proto__`, `constructor` or `prototype` are dropped when configs are combined.

```json
{ "extends": "../../typedintl.base.json", "locales": ["en", "de", "fr"] }
```

In a TypeScript config, `defineConfig({ extends: "./typedintl.base.ts", catalogs: "..." })` may leave `locales`, and any other field, to its bases. Only the CLI reads `extends`, so the app's runtime cannot use such a config: `defineI18n({ config })` takes one with its own `locales`, as `extendConfig` gives. Without `extends`, a config that names no `locales` is a type error.

`requiredLocales` is a floor: a config whose `locales` omit one is an error (`locales omits "de", which requiredLocales lists`), and a config that names no `locales` takes its base's. The Vite dev server watches the bases named by `extends` and restarts when one changes, and Next reloads its setup on the newest of them. A base a TypeScript config imports (`extendConfig(base, ...)`) is not tracked: restart the dev server after editing it, or name it with `extends` too.

### Dependencies that miss a locale

When an app imports another package's namespace (`@acme/ui/locales/button`) and that package has no catalog for one of the app's locales (nor for a parent of it, so `pt` covers `pt-BR`), `check` reports `dependency-locale-missing` at the import, naming the locales. It is `info` by default, so an upgrade changes no exit code; set `rules: { "dependency-locale-missing": "error" }` to enforce coverage.

### Copy that is not UI text

A docs site's developer copy, a legal site's terms and an app's marketing blurbs are messages like any other: put each document in its own namespace (`legal/terms`, `developers/quickstart`), mark the big ones `lazy`, and let `typedintl check` hold every language to the same keys, params and tags. Rich text goes through tags (`<link>read the terms</link>`) and long documents through `t.list` of paragraphs. A package that holds only such copy has no sources to scan: run `typedintl check --catalogs-only`. What typedintl does not check is the structure of MDX pages (headings, components and code blocks matching across languages): that is documentation content, not messages, so keep a parity script of your own for it.

See [Configuration](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#configuration) for every key.

### Client context for a pulled error registry

A registry from `contract pull` or `import-registry` is the server's, so it declares no context params (values only the client knows, such as a product name, a limit or whether the screen holds unsaved work). Declare them in a client registry that extends it, and point `errors.registry` at that module, so the error client and `typedintl check` read the same params:

```ts nocheck
// src/errors/client-errors.ts
import { defineErrors, p } from "@typedintl/core/errors/registry";
import { apiErrors } from "./api-errors"; // contract pull --gen ts:src/errors/api-errors.ts

export const clientErrors = defineErrors({
  name: apiErrors.name,
  version: apiErrors.version,
  domains: [],
  extends: [apiErrors],
  codes: {},
  context: { productName: p.string(), unsavedWork: p.boolean() },
});
// typedintl.config.ts: errors: { registry: "src/errors/client-errors.ts", namespace: "errors" }
```

Context params are not part of the contract hash, and a registry that extends one other keeps its `extensions`, so the client registry has the server's name, version, extensions and hash: `contract check`, `contract diff` and the `Typedintl-Contract` skew check still match.

### knip and other unused-file tools

Only the main language's file is imported by code. The plugins import the other languages at build time, so tools like [knip](https://knip.dev) report them as unused. List your catalogs as entries:

```json
{ "entry": ["src/main.tsx!", "src/locales/**/*.ts!"] }
```

## Error contract code for Go and Python

`gen errors --lang go` writes the registry file at `--out` (codes, params structs, `Registry` and the `New<Code>` / `Field<Code>` constructors) and the problem runtime next to it (`problem.go`, `problem_strict.go` and `problem_release.go`, with `Problem`, `FieldError`, `WriteProblem` and `RenderProblem`); `--lang py` writes one module with both. A service that already has its own error types and problem writer can take the contract data alone:

```sh
typedintl gen errors --lang go --runtime none --code-type Code --package apierr \
  --registry errors.registry.json --out internal/apierr/contract_gen.go
typedintl gen errors --lang py --runtime none --registry errors.registry.json --out app/contract.py
```

`--runtime none` writes one file: the code constants, enums, params structs (`TypedDict`s in Python), `Registry` / `REGISTRY` and the contract name, version, type base and header value (`ContractHeader`, `CONTRACT_HEADER`). There is no runtime file and no constructor, so the package's own `Problem`, `FieldError`, `WriteProblem`, `WriteOptions`, `RenderProblem` and `New<Code>` / `Field<Code>` fit beside it. The Go file declares exactly these package-level names:

| Declared                                                                                                                 | Unless                                                                      |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `Code<Name>` constants, the enum types and their values                                                                  |                                                                             |
| `Code`                                                                                                                   | `--code-type <Name>`                                                        |
| `<Code>Params` and `<Code><Param>Item` structs                                                                           | `--params none`                                                             |
| each of `DateTime`, `Date` and `DateOf`, `DurationSeconds`, `Money`, `Bytes`, `Currency`                                 | no param of that type, `--params none`, or the type mapped with `--go-type` |
| `Registry`, `Enums`, `Meta`, `ParamSpec`, `Deprecation`, `ContractName`, `ContractVersion`, `TypeBase`, `ContractHeader` |                                                                             |
| unexported `typedintlEnumError`                                                                                          | no enums                                                                    |
| unexported `typedintlIsCurrency`                                                                                         | no `Money` or `Currency`                                                    |

`--code-type <Name>` (Go only) types the constants and the `Registry` keys with a type the package already declares, instead of declaring `type Code string`. `contract pull` takes the same choices as `--gen go:<file>,package=apierr,runtime=none,code-type=Code` and `--gen py:<file>,runtime=none`, records them in the lock, and lists only the one file under `generated`. A pull deletes what the previous lock's targets generated and it no longer does, such as the runtime files after a switch to `runtime=none`: only a file that still holds what was generated (its hash in that lock, and the generated header), never one this pull writes, never outside the project root (even with `--allow-outside-root`), under `.git` or through a symlink. Anything else is left in place with a warning. Paths are compared ignoring case and Unicode normalization, as macOS and Windows name files, so renaming a target only in case (`internal/ApiErr` to `internal/apierr`) never deletes what the pull just wrote; on a case-sensitive filesystem the old files stay, to be deleted by hand. `contract check` reports a generated runtime file left next to such a target (`contract-generated-stray`).

`Enums` (Go, `map[string][]string`) and `ENUMS` (Python, `Mapping[str, tuple[str, ...]]`) give the values of each enum by its registry name, the name `ParamSpec.Enum` / `ParamSpec.enum` holds, in the contract's (sorted) order, in both modes. Python's `MoneyWire` comes only with a money param when there is no runtime. A generated Go enum type's `MarshalJSON` refuses a value that is not one of the enum's and returns a known one's JSON as a constant, in one allocation.

A Go service with params types of its own goes further. `--params none` leaves out the params structs and the param types (`DateTime`, `Money`, ...), so the package declares its own `AuthEmailTakenParams` and `New<Code>`; `Registry` still describes every param. `--go-type` keeps the params structs and types their fields with the service's own types instead, by registry param type (`datetime`, `date`, `duration_seconds`, `money`, `bytes`, `currency`, `integer`, `number`, `string`, `boolean`):

```sh
typedintl gen errors --lang go --runtime none --package apierr \
  --go-type datetime=time.Time,duration_seconds=time.Duration,money=example.com/acme/types.MoneyMinor \
  --registry errors.registry.json --out internal/apierr/contract_gen.go
```

A type is a name the package declares (`MoneyMinor`), a predeclared one (`int64`, `string`) or an import path and an exported type (`time.Time`, `example.com/acme/types.MoneyMinor`). Imports are added in goimports order; a package outside the standard library is always imported under a name (its last path element, or the one before a `/v2`, numbered when taken), which is the same for the same mapping in any order. A mapped param type's own Go type is not generated. Each type must encode as the wire type when the service writes it: `time.Duration`, for one, encodes in nanoseconds, where `duration_seconds` is sent in seconds. Both flags need `--runtime none`: the generated problem writer sends typedintl's own types. In `contract pull` they are `params=none` and `go-type=<type>=<Go type>`, with `;` between mappings or the option repeated (`--gen "go:<file>,runtime=none,go-type=datetime=time.Time;money=int64"`), and the lock records them.

Go names keep initialisms upper case (`userId` gives `UserID`, `qr_code` gives `QRCode`), plurals of them too (`user_ids` gives `UserIDs`).

Each `Meta` row carries the code's params (`Params []ParamSpec` / `params: tuple[ParamSpec, ...]`, with name, type, enum, optional and the nested `of` / `fields`) and its `x-*` vendor fields as JSON (`Extensions map[string]json.RawMessage` / `extensions: Mapping[str, object]`), so a writer can read both without parsing the registry. Every generated file starts with `Code generated by typedintl gen errors. DO NOT EDIT.`.

A service that uses the generated writer with an established problem profile sets it once, and the TypeScript `createProblems` takes the same options:

```go
opts := apierrors.WriteOptions{
	InstancePrefix: "urn:acme:request:", // instance = prefix + request id
	EmptyMembers:   true,                // params {}, errors [], retryAfter null
	ContentType:    "application/problem+json; charset=utf-8",
	Members: func(p *apierrors.Problem) map[string]any { // RFC 9457 extension members
		return map[string]any{"legacyCode": legacyCode(p.Code)}
	},
}
apierrors.WriteProblem(w, r, err, opts) // or RenderProblem(err, requestID, opts)
```

Python: `problem_response(error, instance_prefix=..., empty_members=True, content_type=..., members=..., field_members=...)`. An empty prefix or content type is the default in every language. Extension members follow the standard ones in name order; a name that is a standard member, or not 3+ ASCII letters, digits and underscores starting with a letter, is dropped. Values must be JSON (`null`, booleans, strings, finite numbers, lists and objects). A hook that fails or returns anything else (`NaN`, a date, a function) turns the response into `internal.unexpected` without extensions, logged once through `onInternal` with the response's request id: a profile that needs a member fails closed, at the cost of a 500 for what would have been a 4xx. On a 5xx the hooks see the whole problem, `detail` and `cause` included, which the body withholds; do not copy them into a member. Flat members are the same bytes in all three languages, and nested objects are sent with their keys in name order; they are equal as JSON, though number spelling (`1.0`) and escapes (`\u2028`) may differ. Without the options the output is unchanged, and so is the Go writer's allocation count.

A code may hold `x-*` vendor fields (`"x-acme": { "legacyCode": 4020 }`). They pass through like `extensions`: they are left out of the contract hash and the `--public` projection, and `contract diff` reports a change to one as a patch. In TypeScript, `errorFacts(registry, code)?.extensions["x-acme"]` reads one, typed from the generated module. `import-registry --from code-list-v3` puts the code-list fields typedintl has no field for on each code's `x-code-list`, and `--type-base <uri>` sets the registry's `typeBase`.

## Rules

Set a rule to `off`, `info`, `warning` or `error` in `rules`. `overrides` sets rules for some files only. `strict: true` reports `dynamic-key`, `key-types-unread`, `hardcoded-text`, `hardcoded-zod-message` and `translator-escape` as errors.

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  strict: true,
  overrides: [{ files: ["src/admin/**"], rules: { "hardcoded-text": "warning" } }],
});
```

A rule with options takes `[severity, options]` in `rules`: `untranslated` (`allow`, `ignore`, `minWords`), `hand-formatted-value` (`locales`, `pluralUnits`, `ignore`), `cjk-latin-spacing` (`style`, `locales`, `allow`, `latinArgs`, `ignore`), `key-case` (`style`, `ignore`), `namespace-size` (`max`) and `language-file-form` (`wordsOnly`). A misspelt option is an error. `overrides` set a severity only. A key glob of `ignore` that matches no key is reported by `stale-config-entry`.

`hand-formatted-value` reads the default locale only, as a translation copies its message; `locales` lists the ones to read. Thai units, the `น.` clock suffix and the `พ.ศ.` era are read wherever Thai is read: when `th` is listed, or is the default locale. A plural branch that agrees an English unit word with its count (`# minutes`) is fine unless `pluralUnits` is set, for a project that passes every duration and relative time formatted. In `cjk-latin-spacing`, `latinArgs` names the placeholders whose value is always a Latin word (a product name, a code, an address): under `words` they take a space like a Latin word (`{appName} の`), where other placeholders take none. A digit inside a Latin word is part of the word (`3D`, `360p`, `slate-900`), and a word that ends in a digit meets the CJK text after it as a number does, with no space needed (`h6に`, `UTF-8で`).

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "ja"],
  rules: {
    untranslated: ["warning", { allow: ["GitHub", "OK"], ignore: ["legal.*"] }],
    "cjk-latin-spacing": [
      "warning",
      { style: { ja: "words", zh: "space" }, latinArgs: ["appName"] },
    ],
    "hand-formatted-value": ["info", { locales: ["en", "th"] }],
    "key-case": "warning",
  },
});
```

`// typedintl-ignore-next-line -- reason` (or `{/* typedintl-ignore-next-line -- reason */}` in JSX) silences the source findings on the next line: `hardcoded-text`, `hardcoded-zod-message`, `translator-escape`, `dynamic-key`, `undefined-typed-key` and `space-joined-translations`. A translation call written over several lines is silenced by a comment above its first line or above the line of its key. Catalog findings are not silenced by comments; use `rules`, `overrides` or a rule's options. The directive opens the comment (a JSDoc-style `*` may come first), so a comment that only mentions it silences nothing. Give the reason after `--`; other text after the directive is not read as a reason. A comment without one is reported (`suppression-without-reason`), and so is one that silences nothing (`stale-suppression`), such as one above a key the TypeScript types now resolve.

See [Rules](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#rules) for what `check` reads and how each rule works.

### Keys built from variables

A key that is not written out in the call is resolved by the TypeScript type of its variables. When the type is a finite set of strings, every key it gives counts as used and is checked against the catalog:

```ts
const FEATURES = [
  { titleKey: "features.search.title" },
  { titleKey: "features.share.title" },
] as const;

type Translate = (key: string) => string;

function labels(
  t: Translate,
  kind: "active" | "inactive",
  messageKey: "billing.plan" | "billing.seat",
) {
  return [
    ...FEATURES.map((feature) => t(feature.titleKey)), // both keys are used
    t(`status.${kind}`), // status.active and status.inactive
    t(`${messageKey}.title`), // billing.plan.title and billing.seat.title
  ];
}
```

Unions, template literal types, `keyof typeof` a const object, indexed access, generics with a constraint and function return types are all followed. `check` reads your project's own `typescript` (5, 6 or 7) and your `tsconfig.json`. TypeScript 7 starts when the run begins, so its compiler opens your projects in its own process while the files are scanned and the other rules run; `check` waits for the types only to resolve these keys. On a real app, TypeScript 7 adds about a second to a run, and no measurable time to a package whose keys are all written out, though its process still uses CPU and memory beside the check. TypeScript 5 and 6 run in the check's own process, so they load only once a scan finds a key built from variables: a project without such keys never loads them.

- A key the type allows that the catalog lacks is `undefined-typed-key`, an error: the call can ask for it. It is a rule of its own, so `rules` can set it apart from `undefined-key`, and `// typedintl-ignore-next-line -- reason` above the call, or above its key in a call written over several lines, silences it for a key the app adds another way.
- A translator handed in has the caller's namespace, so its keys are not read by type: a parameter or prop (`function Row({ t, kind })`, `props.t(kind)`, `const { t } = props`), a class's `this.t`, or the `t` of what a function other than a translation hook or a typedintl factory returns, held in a local variable or not. ``t(`color.${c}`)`` counts every key under `color.` as used, as a template does without types. The root translator's keys are read by type: the `t` of anything at the top of a module (`export const { t } = createIntl(…)`), of an imported or module-level object (`intl.t`), and of what a typedintl factory makes, in a function too (`const intl = createIntl(…); intl.t(key)`, `defineI18n(…).intl.t`), when it is imported, renamed or not or read off `import * as`, from typedintl or from a file of the app that re-exports it. A local copy of an imported or module-level object (`const { intl } = i18n`) holds the root translator too.
- When the types cannot be read (a `tsconfig` that does not exist, a compiler that fails or exits), the keys are resolved by their syntax alone and `key-types-unread` is reported in each file that has such a key (so `--files` keeps it for a listed one), a warning: `failOnWarnings` and `strict` (where it is an error) fail the run.
- A plain `string`, or a variable that can be any key at all (a helper that passes its `key` parameter on), stays `dynamic-key`. A template with static text before the variable (`` `status.${name}` ``) still counts every key under that text as used.
- A key under such a template that the types never give (a `status.archived` above) is `unused-dynamic-key`, at info.
- `dynamicPrefixes` still marks every key under a prefix as used. An entry the types now cover is `redundant-dynamic-prefix`, at info.

`keyTypes: false` (or `--no-key-types`) turns the types off. `tsconfig` names a tsconfig other than the nearest `tsconfig.json`. When the types cannot be read (no `typescript` installed, a named tsconfig that does not exist), `check` says so once on stderr and resolves keys by their syntax alone.

Known limits of key types:

- On TypeScript 7, a file that no project of the tsconfig includes (its `include` leaves it out) is not read by type: its keys built from variables are resolved by their syntax alone. `check` names such files in one notice on stderr, but the notice is not a finding, so such a file never fails a run and a key it asks for that the catalog lacks goes unreported. Add the file to the tsconfig's `include`.
- On TypeScript 7, key types use the compiler's `typescript/unstable/async` API, which TypeScript does not yet promise to keep. They are tested on TypeScript 7.0.2; another 7.x release may change the API. When it cannot be loaded, the fallback above applies: `key-types-unread` and keys resolved by syntax.

### Custom rules

`customRules` names a module of your own message rules, relative to the config. Only the CLI imports it (an ES or CommonJS module, TypeScript through Node's type stripping), so the rules never reach your app's bundle, though the app imports the same config. `check` calls each rule with every message: its locale, key, namespace, text, arguments, the default locale's message and its position. `check` is synchronous: it returns nothing, a message, a list of them, or `{ message, severity, match }`. A rule's ID is `scope/name`; set it in `rules` and `overrides` like a built-in one. `locales` limits the locales it reads; to skip keys, test `key` in `check`, or list them in `allow`: each entry gives keys (exact, a prefix ending in `.` or `*`, or a glob), optionally the finding `match`es it lets through, and a reason, which is required. A key glob that lets no finding through any more is reported by `stale-config-entry`, so the list never outlives the copy. A base from a package cannot set `customRules`; set it in your own config (see [One base for every package](#one-base-for-every-package)).

```ts
// typedintl.config.ts
import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "de"],
  customRules: "./typedintl.rules.ts",
});
```

```ts
// typedintl.rules.ts
import type { CustomCheckRule } from "@typedintl/core/config";

const SIGNED_OFF = new Set(["promo.banner"]); // marketing copy

export default [
  {
    id: "app/no-exclamation",
    severity: "warning",
    check: ({ key, text }) =>
      text.includes("!") && !SIGNED_OFF.has(key) ? "drop the exclamation mark" : undefined,
  },
  {
    id: "app/no-vendor-names",
    allow: [
      { keys: ["billing.connect*"], matches: ["Stripe"], reason: "The account they connect." },
    ],
    check: ({ text }) =>
      [...text.matchAll(/\b(?:Stripe|PayPal)\b/gu)].map(([name]) => ({
        message: `names ${name}: say what happens, not who does it`,
        match: name,
      })),
  },
] satisfies CustomCheckRule[];
```

A rule that throws is reported once, at the first message it threw on, with its stack and the rule's severity, and does not run again in that check. A rule that returns a promise is reported once: `check` must be synchronous. A `rules` entry for a `scope/name` the module does not declare is a config error.

<details>
<summary>All rules</summary>

<!-- cli-rules:start -->

- `missing-key`: A default-locale key is missing in another locale.
- `extra-key`: A key exists in another locale but not in the default locale.
- `undefined-key`: Source code uses a key the default-locale catalog does not define.
- `undefined-typed-key`: A key built from variables (status.${status}, t(item.labelKey)) is one their TypeScript types allow and the default-locale catalog does not define.
- `unused-key`: A default-locale key is not referenced from source code.
- `dynamic-key`: A translation call's key (or its translator's namespace, or a form error encoder's catalog) cannot be resolved, by its syntax or by the TypeScript type of its variables, so it is not checked; type the variable as a union of keys, or list its prefix in dynamicPrefixes or its keys in ignoreUnused. Info by default.
- `unused-dynamic-key`: A default-locale key is under a key built from variables (status.${status}) whose TypeScript types never give it. Without the types it counts as used, so this is not unused-key. Info by default.
- `redundant-dynamic-prefix`: A dynamicPrefixes entry is no longer needed: every key under it is read from source without it, such as through a variable whose TypeScript type gives its keys. Under check --workspace, a shared package's entry counts the reads of the packages that import its keys. Info by default.
- `key-types-unread`: The TypeScript types that keys built from variables need could not be read (a missing named tsconfig, a compiler that failed or exited), so those keys were resolved by their syntax alone. An error under strict.
- `indirect-namespace`: A namespace argument (of useTranslations, getTranslations, t.scope, loadNamespace, formErrors, bindErrors or preload) is not the default import of a default-locale namespace module: a string, a re-export from a barrel, a variable or an expression. Projects with namespace modules only.
- `unused-namespace`: A default-locale namespace module (one that default-exports defineMessages) is not imported by any checked source file.
- `namespace-member-read`: Words are read off a namespace import (checkout.title): a namespace is a handle; read its words through a translator.
- `locale-imports-entry`: A project with namespace modules lacks the package.json imports entry #locales/* that follows its catalogs pattern (or the entry points at another locale), or a workspace package whose namespaces another package imports lacks the matching exports entry ./locales/*.
- `dependency-locale-missing`: A workspace package whose namespaces the project imports has no catalog for one of the project's locales (nor for a parent of it), so that locale reads the fallback language there. Reported as info; set it to a warning or error to enforce coverage.
- `language-file-import`: A source file imports a language file by its path (./locales/en/checkout, @acme/ui/locales/en/button) instead of the namespace's name (#locales/checkout, @acme/ui/locales/button).
- `language-file-form`: A language file departs from its role's form: the main language default-exports defineMessages({ ... }) with no check (and no options but a literal { bundled: true }), every other one default-exports plain words with satisfies TranslationOf<typeof ns> against its own namespace, imported as a type; or a default-locale catalog module mentions defineMessages but is not read as a namespace. Every language file holds its words and nothing that runs: no function, class or method (among the words too), let, destructuring const or other statement, side-effect import, value the check cannot read without running it (a call, also in a constant the words do not use, a computed key, a template with values, a constant that refers to itself) or key `__proto__`, `constructor` or `prototype`. With { wordsOnly: true } it holds only type imports, defineMessages from @typedintl/core and its words written inline in the default export, all strings: no named const, spread, as const, other value import, number, boolean or null.
- `orphan-language-file`: A language file of another locale checks itself against its namespace (satisfies TranslationOf) but the namespace has no main-language file: nothing loads or checks its words.
- `duplicate-key`: A catalog defines the same key twice (a dotted key next to the nested one, or two files for one namespace); one message is lost. Also a namespace's key that lies where a deeper namespace is (payment in checkout beside checkout.payment), whose words export and import cannot tell apart.
- `icu-syntax`: A message is not valid ICU MessageFormat.
- `icu-parity`: A translation's placeholders or tags differ from the default locale.
- `plural-completeness`: A plural message lacks CLDR categories the locale uses.
- `plural-invalid-category`: A plural uses a category the locale does not have (few in English), so that branch is never chosen.
- `plural-parity`: The default locale's message uses plural (or selectordinal) on an argument and a translation prints it as a plain value, though its locale has plural forms.
- `count-without-plural`: Off by default. A count (count, max, min, total, n, num, *Count) is printed as a plain number beside a word in a locale with plural forms, so the word cannot agree with it; a translation is reported only where its default-locale message is.
- `empty-message`: A translation is empty or whitespace only, so it renders as blank text.
- `untranslated`: A translation's text is the same as the default locale's, so readers of that locale see the default language. Info; rule options allow texts (brand names, codes) and keys, and set the fewest words reported (2).
- `hand-formatted-value`: A default-locale message writes a value by hand that a format argument should render for the locale: a range of two dates or times joined by a dash, a currency sign or common code beside an amount, a unit after a number, a relative time (days ago), a year after a copyright sign, a literal date, time or grouped number. Info; rule options read more locales, plural branches, and ignore keys.
- `cjk-latin-spacing`: Japanese or Chinese text spaces Latin words, numbers or placeholders against the style set for its locale (words, the default: one space beside a Latin word only; space: beside each; none: no space). Off by default; latinArgs names the placeholders spaced like a Latin word.
- `key-case`: A key segment is not in the configured case (camelCase by default); the namespace part of a key is not read. Off by default.
- `namespace-size`: A namespace (or a catalog file, without namespaces) holds more messages than the configured maximum (300). Off by default.
- `duplicate-value`: Several default-locale keys share the same text.
- `hardcoded-text`: User-visible text is written inline instead of through a catalog.
- `hardcoded-zod-message`: A zod validation message is written inline instead of coming from a catalog.
- `zod-check-params`: A zod built-in check (.min, .max, .length, ...) is given a params option, which zod drops: its message never sees those values.
- `translator-escape`: A translator is passed on as a value, so the calls made through it are not checked.
- `space-joined-translations`: A translation is joined to another sentence with a typed space (another translation, or prose such as a note or description, with +, in a template, in an array joined by a space or between JSX children; or appended as ` ${t(x)}`), which is wrong where sentences take no space between them (Chinese, Japanese); join them with joinSentences from @typedintl/core/intl. Reported only when the project has such a locale, and not in test files. Info.
- `suppression-without-reason`: A typedintl-ignore-next-line comment gives no reason (write it after two dashes: // typedintl-ignore-next-line -- why). Info.
- `stale-suppression`: A typedintl-ignore-next-line comment silences no finding on its next line. Info.
- `stale-config-entry`: A config entry matches nothing: an ignoreUnused or dynamicPrefixes entry no default-locale key falls under, a rule option's key glob (an ignore list) that matches no key, or a custom rule's allow entry that lets no finding through. Info.
- `missing-param`: A call does not pass a param the message uses.
- `unknown-param`: A call passes a param the message does not use.
- `invalid-catalog`: A catalog file could not be parsed, or is a JSON file (convert it with `typedintl migrate`).
- `source-parse-error`: A source file has a syntax error, so its translation calls were not (all) checked.
- `no-files`: No source files matched the include patterns.
- `error-registry-invalid`: The configured error registry cannot be loaded or is invalid.
- `error-message-missing`: An error code has no message in a locale.
- `error-message-orphan`: An error message exists for a code that is not in the registry.
- `error-param-undeclared`: An error message uses a param its code does not declare.
- `error-param-optional-in-message`: An error message uses an optional param.
- `error-param-type-mismatch`: An error message formats a param in a way its declared type does not allow.
- `error-enum-label-missing`: A registry enum that a locale's error messages print has no label for one of its values there.
- `error-generic-missing`: The generic error copy (generic.client/server/network.message, support) is missing.
- `error-title-has-params`: An error title, action or generic copy uses a placeholder other than a context param.
- `error-action-parity`: An error action exists in some locales but not in the default locale.
- `error-render-failed`: An error message failed to render with sample params (check --render-errors).

<!-- cli-rules:end -->

#### The plural and empty-message rules

`plural-completeness` gives the same result on every Node version. It compares the categories the running Node's `Intl.PluralRules` reports with a fixed list of what Node 22.13 reports: a message must write the categories both have, and may write any that either has. So a catalog that passes on one Node passes on the others, and a newer Node that adds a category asks for nothing new. Italian, Spanish and French ask for `many` (the form for millions), a branch most catalogs never write: add it, or turn the rule down for those locales in `overrides`.

The first three are warnings by default, so they never fail a correct app on a reading they cannot be sure of; raise one to an error in `rules` once your catalogs pass it.

- `empty-message` (warning): an empty or whitespace-only translation, in any locale and syntax. A blank string can be meant (a suffix a locale leaves out): turn the rule off for that file with `overrides`.
- `plural-invalid-category` (ICU only, warning): a branch the locale never picks (`zero` or `few` in English: the author meant a form that never shows, so use `=0`; a dead `one` in Japanese). The accepted categories are those of the running Node or of the fixed Node 22.13 list, so a branch only a newer Node knows (Vietnamese `one`, Galician `many`) is reported on an older one, as a warning. An exact `=N` branch is always allowed. A locale code the runtime has no plural data for (`jp`, `cn`) is skipped.
- `plural-parity` (ICU only, warning): the default locale's message uses `plural` or `selectordinal` on an argument and a translation prints it as a plain `{count}` right next to a word (`{count} Artikel`). A noun with one form for every count (German `Fehler`) is still reported: only a reader can tell. Not reported: a locale with only the `other` category (ja, zh, th, ko; for ordinals also ru, de, ar), a language whose nouns stay singular after a number (tr, az, kk, ky, uz, tk, hu, ka), an ordinal indicator after the number (`{n}º`), a rephrase that drops the noun (`Элементов: {count}`), a dropped argument (that is `icu-parity`), and an unknown locale code.
- `count-without-plural` (ICU only, **off by default**; enable with `rules: { "count-without-plural": "warning" }`): a heuristic. The argument is named `count`, `max`, `min`, `total`, `n`, `num` or ends in `Count` (`itemCount`, not `account`), is a plain `{arg}` or `{arg, number}` with no style, and a word follows it directly, in a locale with more than one plural category. Not reported: a language whose nouns stay singular after a number (as for `plural-parity`), the word before a number (`Page {n}`), an argument inside a `plural` or `selectordinal` branch, an argument the message or the default locale's message already pluralises, units and qualifiers after it (`MB`, `USD`, `x`, `percent`, `more`, `or less`, `in stock`, `new`, `found`, `done`, `failed`, `active`, `off`), an English participle (`{count} selected`, `{count} missing`), `{n} of {total}`, and a translation whose default-locale message is not reported (it follows that message: `{count} ausgewählt` for `{count} selected`). Expect some false positives even then.

</details>

## GitHub Action

[`Kentakoong/typedintl-action`](https://github.com/Kentakoong/typedintl-action) runs `typedintl check` and turns findings into pull request annotations. It can also write SARIF for code scanning.

```yaml
- uses: Kentakoong/typedintl-action@v1
  with:
    fail-on-warnings: "true"
```

Without the action, run the CLI directly:

```yaml
- run: pnpm exec typedintl check --format github
```

See [CI](https://github.com/Kentakoong/typedintl/wiki/CI) for a full workflow.

## Programmatic API

The package exports the functions behind each command, such as `checkProject`, `checkWorkspace` and `migrateCatalogs`. The binary and the plugins are the supported interface. See [Programmatic use](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#programmatic-use).

`loadCatalogs` reads a project's catalogs, or every package's in a workspace, as one message per key and locale, and `readIcu` reads an ICU message's arguments, params, tags and visible text. Use them for your own reports and scripts:

```ts
import { loadCatalogs, readIcu } from "@typedintl/cli";

const { messages } = await loadCatalogs({ workspace: true });
for (const entry of messages) {
  const { args } = readIcu(entry.message);
  if (args.some((arg) => arg.kind === "date" && arg.style === undefined)) {
    console.log(`${entry.file}:${entry.line} ${entry.key} (${entry.locale})`);
  }
}
```

## Learn more

- [CLI reference](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference) and [CI](https://github.com/Kentakoong/typedintl/wiki/CI)
- [Organizing translations](https://github.com/Kentakoong/typedintl/wiki/Organizing-Translations): file layouts, namespaces, working with translators
- [Message syntax](https://github.com/Kentakoong/typedintl/wiki/Message-Syntax): ICU, plurals and precompiling
- [Error contract](https://github.com/Kentakoong/typedintl/wiki/Error-Contract): registries, `gen errors` and `contract`
- [Migrating](https://github.com/Kentakoong/typedintl/wiki/Migrating-to-typedintl) from next-intl, i18next, react-i18next and react-intl
- [Examples](https://github.com/Kentakoong/typedintl/tree/main/examples), including an error contract shared with a Go service

## License

MIT
