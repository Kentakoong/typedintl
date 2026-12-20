---
"@typedintl/core": patch
---

`t()` is faster, with the same output. A translator keeps the locale and message it found for each key until the locale or a catalog changes, so a repeated call skips the lookup, and a message with nothing to format is returned as written (5 to 7 times faster on plain, nested and fallback keys), also when switching between two locales. ICU messages are formatted from their parsed form without building a list of parts first, with plain arguments read directly (about 1.8 times faster for arguments, plural, select and rich text), and the default syntax finds a message's `{name}` placeholders once (about 2.5 times faster). `createIntl` does less when it starts, and the views of one locale (time zones) share what `t()` keeps per key, scoped translators included, which also fixes a memory leak with many views. The core grows by about 580 B gzipped and the ICU syntax by about 150 to 190 B.

`t()` keeps what it found for up to 8,192 keys in one scope (4,096 before, after which it dropped them all at once and each call took about 110 ns instead of 40 ns), and still holds a bounded amount.

Behaviour change: `t()` and `t.has()` can disagree for a catalog changed in place after it was handed to `createIntl`. `t()` keeps what it found per key until a load changes a catalog, so a key added to one locale's object afterwards (`th.onlyEn = "..."`) is not seen by `t()` while `t.has()` reads the catalog as it is now. 0.5.0 read flat keys as they were at each call. Give a changed catalog to a load (`loadNamespace`, a `load` function) instead of changing the object.
