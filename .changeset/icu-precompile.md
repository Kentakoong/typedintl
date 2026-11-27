---
"typedintl": minor
"@typedintl/cli": minor
---

Build-time ICU precompilation and call-site param checks.

typedintl:

- New subpath `typedintl/syntax/icu/runtime` with `createICURuntimeSyntax({ compiled, parse?, styles?, cacheSize? })`: formats messages precompiled by `typedintl compile` without bundling the ICU message parser (about 2.7 KB gzip instead of 11.2 KB). Same `"icu"` syntax id and parameter types as `icuSyntax`, so catalogs keep their inferred params. Templates missing from the map throw `ICUNotCompiledError`, which `t()` reports as a `"format-error"`; pass `parse: parseICU` to parse them at runtime instead.
- `typedintl/syntax/icu` also exports `ICU_COMPILED_VERSION` and the `ICUCompiledMessages` type.
- `TYPEDINTL_VERSION` is now read from package.json at build time and typed as `string`.

@typedintl/cli:

- New `typedintl compile [--out <file>] [--check]` command and `compileOut` config option. `--check` exits 1 when the generated module is stale, for CI.
- New `check` rules `missing-param` (error) and `unknown-param` (warning) compare the params of `t("key", { … })`, scoped `t`, and `<T id="key" params={{ … }} />` calls with the placeholders of the default-locale message (ICU arguments and tags, simple `{name}`, i18next `{{name}}` and `count`), covering JSON catalogs that TypeScript cannot check. `check` now also counts `<T id="key" />` as a key reference.
- i18next placeholder extraction understands `{{- name}}` and `{{name, format}}`.
- `TYPEDINTL_CLI_VERSION` is now read from package.json at build time.
