---
"@typedintl/cli": patch
---

`import` no longer writes a file into the wrong locale, and `migrate` no longer overwrites JSON.

- `import` reads the file's language (PO `Language:`, XLIFF `target-language`) and refuses, with an error naming both, when it is not the locale it writes into, `--locale` or that of the `--out` language file. `pt_BR` and `pt-br` count as `pt-BR`. A file that declares a region of a bare language target, written in the same script, is taken (a PO `Language: de_DE` or `de_AT` into `--locale de` or a `de` language file, `zh_CN` into `zh`). Another language, another region than the target names, or a region or script the language is not written in (`zh_TW`, `zh_HK` or `zh_Hant_TW` into `zh`) is refused. Behaviour change: a French PO imported into the German file used to overwrite it and exit 0.
- `import --format` is inferred from the extension of `--in` (`.po` or `.pot`, `.xliff` or `.xlf`, `.json`), and `export` from that of `--out`. Behaviour change: `export --out file.json` and `--out file.xliff` used to write PO and now write JSON and XLIFF. Behaviour change: `import` of a file whose extension names none of them used to read it as PO, and now asks for `--format`.
- `import --base --prune` keeps a key that a spread in its object, or a computed key, still supplies, and refuses instead of removing it. The refusal says to remove the key from what the spread supplies (and from the object, if written there); doing that, then importing again, succeeds.
- `migrate --to icu --out` leaves a JSON file that exists as it is, with a warning, unless `--force`, also when `--out` is the inputs' own directory. Behaviour change: it used to overwrite it. `--in-place` still rewrites its inputs.
- The build and dev plugins insert their imports after a hashbang and after `"use client"` or `"use server"`, not before them, where they broke the build.
- `contract` keeps the port of an https remote in the lock, and its success line no longer starts with "Error". Behaviour change: a remote on `https://host:8443/repo.git` used to be locked as `https://host/repo.git`.
