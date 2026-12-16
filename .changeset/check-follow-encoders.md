---
"@typedintl/cli": minor
---

`typedintl check` follows form error codes further, so valid codes are no longer reported as unused:

- A code kept in a `const` string exported by another file (`export const REASON = "reason.required"`, optionally `as const` or `satisfies …`) and passed to an encoder (`error(REASON)`) counts as used in that encoder's namespace. Re-exports, barrels and renamed imports are followed. A constant that cannot be read is still reported as `dynamic-key` (info).
- An encoder passed to a named function (`function photoErrors(raise: typeof error, key: "name" | "photo") { raise(\`field.${key}.invalid\`) }`, called as `photoErrors(createError, "photo")`) makes the codes the function passes to that parameter count as used in the namespace of every encoder its callers pass, in the same file or through imports, including helpers that pass the encoder on to another helper.

`scanSourceFile` results replace `formEncoders`, `formEncoderReExports` and `importedEncoderCalls` with `exports`, `reExports`, `encoderCodes` and `encoderArguments`.
