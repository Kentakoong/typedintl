# api-contract

One error contract for the whole shop: `src/errors.ts` is a `defineErrors` registry that the Hono API ([`node-hono`](../node-hono)) throws from and the React app ([`react-vite`](../react-vite)) decodes and renders. There is no generated TypeScript: both sides import the registry object, and its type is the contract.

```text
src/errors.ts                 the registry (codes, statuses, surfaces, typed params)
errors.registry.json          generated canonical JSON, for other languages and repos
errors.registry.lock.json     its source and sha256, checked in CI
```

## Use it

Import `apiErrors` from `@typedintl-examples/api-contract` on both sides.

- Server: `createProblems(apiErrors)` makes `problems.problem("credits.not_found", { id })` a typed throw.
- Client: `bindErrors(apiErrors)` in `defineI18n` checks the `errors` catalog section against it and gives `i18n.errors.parse(response)`.

## Share it with other languages

```bash
pnpm gen:json         # typedintl contract pull --from src/errors.ts
pnpm contract:check   # typedintl contract check (compares with the lock source, src/errors.ts)
```

`errors.registry.json` follows the JSON Schema shipped as `@typedintl/core/schema/errors-registry-1.json`. A service in Go, Python or any other language can read it to know every code, status and param. `gen:json` also writes `errors.registry.lock.json` (source, name, version and the contract's sha256). `pnpm check` fails when the committed JSON was edited by hand or no longer matches `src/errors.ts`, and prints each change with its compatibility class (patch, minor, major).

`typedintl gen errors --lang go` and `--lang py` are planned but do not exist yet: today the generator supports `--lang ts` and `--lang json` only, so a Go service reads the JSON file with its own code.
