---
"@typedintl/core": minor
"@typedintl/cli": minor
---

`typedintl compile` is gone, with everything that only served it. It wrote a module of precompiled ICU messages, a generated file to keep in sync. The runtime parser formats just as fast, so the module saved nothing at runtime.

Behaviour change: `typedintl compile` now exits 2 and says it was removed. The `compileOut` config key, `compileProject` (and its `CompileOptions`, `CompileResult`, `CompileError` and `CompiledFile` types) from `@typedintl/cli`, and `createICURuntimeSyntax` with `ICURuntimeSyntaxOptions` from `@typedintl/core/syntax/icu/runtime` are removed. A config that still sets `compileOut` fails to load with an error that says to delete it. To upgrade, delete the generated module (`src/i18n/icu.compiled.ts` by default), the `compile` and `compile --check` steps, and `compileOut`. Then pass `icuSyntax` from `@typedintl/core/syntax/icu` where you passed `createICURuntimeSyntax({ compiled })`. The Vite and Next.js plugins still precompile catalogs at build time and keep the parser out of the browser bundle. `@typedintl/core/syntax/icu/runtime` stays as the registry their catalog modules import (`registerCompiled`, `hasCompiled`), so it is now smaller.
