---
"@typedintl/cli": patch
---

`import`, `export` and `migrate` never lose or corrupt a translation file.

- A language file that cannot be read (no permission) is no longer taken for a missing one and replaced: `import` stops, and `migrate` leaves it as it is, with a warning.
- `import` and `migrate` write their files as one change: each goes to a temporary file next to it, and they are renamed over their targets only once all are written. A file that is refused (a symlink, outside the root) or cannot be written (a read-only directory) writes nothing.
- An imported JSON number or boolean is refused, naming its key, and so is a key written both dotted and nested (`"checkout.title"` beside `checkout: { title }`). `null` counts as untranslated. `migrate` writes a number or a boolean as its text and leaves out `null`, with a note. Before, both wrote values that fail the type check. Behaviour change: an import with such a value now stops with an error, where it was written.
- `import` gives the words the default locale's shape: an object keyed `0`, `1` stays an object and a list stays a list, so an unchanged PO or XLIFF round trip of either leaves the file as it is. A list translated in part is completed from the language file, or left out of a new one with a warning. Flat JSON keys (`"checkout.title"`) go where the default locale nests them.
- In a locale other than the default, `import` leaves out keys the default locale lacks, with a warning: the file's `satisfies TranslationOf` would reject them.
- `import --locale` refuses a locale the config does not declare. `migrate` fails when no JSON catalog matches. Behaviour change: `import` used to accept any locale, and `migrate` with nothing to convert used to succeed. JSON with a byte order mark is read.
- `constructor` and `prototype` are imported like any other key. Only `__proto__` is dropped.
- `export` reads a catalog module whose default export is `export { words as default }`, and so does `check`. Before, it read another export or nothing.
- A namespace's key that lies where a deeper namespace is (`payment` in `checkout` beside the namespace `checkout.payment`) makes `export` and `import` stop, since an exchange file cannot tell their words apart. `check` reports it as `duplicate-key`. It is an error where the two collide: the app merges both namespaces into one tree, so a message where the other has words, or a key both define, shows whichever loaded last. Keys beside each other (`payment.foo` in `checkout`, `bar` in `checkout.payment`) both survive, so `check` warns.
- XLIFF keeps a carriage return in a message, as `&#13;`.

Behaviour change: `typedintl check` newly fails, with `duplicate-key`, on a namespace's message where a deeper namespace of the same locale has words, or below one of its messages; a key beside the deeper namespace's keys is a new warning, which fails `failOnWarnings`. Move the key into that namespace, or rename it.
