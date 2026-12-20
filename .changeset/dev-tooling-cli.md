---
"@typedintl/cli": minor
---

Checker tooling: new flags, a command and config keys.

- `check --files`, `--catalogs-only`, `--report-file` and `--print-inputs[=turbo]` (inputs for task-runner caches). `--print-inputs` lists the files the check reads, including what an error registry imports (its `extends` parents), the `customRules` module and what it imports, and the tsconfig files and `.d.ts` files that key types read, with the ones they `extends` and `references`. When the tsconfig extends an installed package (`@tsconfig/strictest`, a framework preset), the list keeps `!**/node_modules/**` and does not name that package's tsconfig.
- `explain` prints every key's params and tags as JSON.
- Configs take `extends` and `requiredLocales`, in the CLI and in the Vite, Next and Node plugins. The Vite dev server restarts, and Next reloads, when a base changes. An error a TypeScript or JavaScript config throws, such as `locales omits "th", which requiredLocales lists`, prints `[typedintl]` once.
- New rule `dependency-locale-missing` reports an imported package namespace that misses an app locale. It is `info` by default, so existing checks show a new informational diagnostic and no exit code changes.

`extends` and `extendConfig` drop keys named `__proto__`, `constructor` and `prototype`. A base from a package (an `extends` that is no `./` or `../` path, a path into `node_modules`, also through a symlink, and any file such a base extends) cannot name a module for typedintl to import: `customRules`, which `typedintl check` runs, an `errors` registry, which `check` and `gen` import when it is a script, and an `extends` of a `.ts`, `.mjs` or other script config, which is imported to be read. The CLI refuses such a base and says to name the module in your own config. Extending a package's JSON config runs none of its code; a package's `.ts` or `.mjs` base runs only when your own config names it in `extends`. Bases named by a relative path are unchanged.
