---
"@typedintl/cli": patch
---

- `check --print-inputs` keeps `!**/node_modules/**` when the tsconfig extends an installed package (`@tsconfig/strictest`, a framework preset), and no longer lists that package's tsconfig.
- `zod-check-params` no longer warns on data passed to the function forms `z.parse`, `z.safeParse`, `z.parseAsync`, `z.safeParseAsync`, the `encode` and `decode` families, `z._default`, `z.prefault` and `z.catch`.
- `import` takes a file that declares a region of the target's language (a PO `Language: de_DE`) into `--locale de` or a `de` language file. Another language, another region than the target names, or a script the language is not written in (`zh_Hant_TW` into `zh`) is still refused.
- When `import --base --prune` cannot remove a key a spread also supplies, the refusal says to remove the key from what the spread supplies (and from the object, if written there); doing that, then importing again, succeeds.
