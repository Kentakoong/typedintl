---
"typedintl": minor
---

Runtime support for bundler-precompiled ICU messages.

- New subpath `typedintl/syntax/icu/precompiled`: the same exports and types as `typedintl/syntax/icu`, but `icuSyntax` / `createICUSyntax()` format IR from a realm-global registry and no ICU parser is bundled (about 3.9 KB gzip instead of 11.2 KB). The typedintl build plugins alias `typedintl/syntax/icu` to it, so app code is unchanged. Unregistered templates throw `ICUNotCompiledError`, which `t()` reports as a `"format-error"`. `parseICU` throws a clear error that points to the plugin's `exclude` option.
- `typedintl/syntax/icu/runtime` exports `registerCompiled(messages, version)` and `hasCompiled(template)`. The registry is shared through `globalThis` under `Symbol.for("typedintl.icu.compiled")`, keyed by template, and rejects IR from another version.
- Compact packed format for build-plugin output. New Node-only subpath `typedintl/syntax/icu/build` exports `packCompiled(entries)`, which returns `{ source, version }` for `registerCompiled(<source>, <version>)`: flat positional tuples with numeric opcodes, defaults omitted, and literal text stored as offsets into the template (or the template replaced by a `ref` expression). About 2x smaller gzip per message than verbose IR, 5-6x with `ref`. `registerCompiled` accepts both verbose IR (`ICU_COMPILED_VERSION`, unchanged, so `typedintl compile` output keeps working) and packed arrays (`ICU_PACKED_VERSION`), decoding packed messages lazily on first lookup. A malformed packed message is reported by `t()` as a `"format-error"`. The decoder adds about 0.9 KB gzip to `typedintl/syntax/icu/precompiled`.
