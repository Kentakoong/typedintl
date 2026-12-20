---
"@typedintl/core": patch
"@typedintl/cli": patch
---

`typedintl check` fixes:

- `zod-check-params` no longer warns on `z.object({ params: … })` or on `z.pick(schema, { params: true })`: a shape, a mask or enum values are data, and only a schema's options object is read.
- A type assertion on a key built from a variable (``t(`status.${kind}` as Key)``, `<Key>`, `satisfies Key`) is accepted again, as in 0.5.0. A template key with no assertion is still checked against the catalog.
- A boolean code param printed as a plain `{flag}` is reported by the CLI and by the types alike, worded the same way: write `{flag, select, true {…} false {…} other {…}}`. Behaviour change: this applies to the context params a code's title and action print too.
- When key types cannot be read for a file because no project of the tsconfig includes it, `check` now says so and names the files, instead of resolving them silently from their syntax. A `tsconfig` that names a directory reads the `tsconfig.json` inside it, as `tsc -p` does.
- `--print-inputs` also lists what an error registry imports (its `extends` parents), what the `customRules` module imports, and the tsconfig files key types read with the ones they `extends` and `references`, a tsconfig above the project included. A path is no longer printed as `./typedintl.rules.ts`.
- Behaviour change: `--print-inputs=nx` is removed; `--print-inputs=turbo` stays.
- Behaviour change: the `untranslated` rule's `keys` option is now `ignore`, as in every other rule with a key list.
- Behaviour change: `@typedintl/cli` no longer exports `scanSourceFiles`, and its `CheckOptions` no longer carries `keyTypeSession`, `scanned`, `pool` or `customRules`. Custom rules come from the `customRules` module of the config.
