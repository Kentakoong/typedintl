---
"@typedintl/core": patch
---

`t()` is faster, with the same output. A translator keeps the locale and message it found for each key until the locale or a catalog changes, so a repeated call skips the lookup, and a message with nothing to format is returned as written (5 to 7 times faster on plain, nested and fallback keys), also when switching between two locales. ICU messages are formatted from their parsed form without building a list of parts first, with plain arguments read directly (about 1.8 times faster for arguments, plural, select and rich text), and the default syntax finds a message's `{name}` placeholders once (about 2.5 times faster). `createIntl` does less when it starts, and the views of one locale (time zones) share what `t()` keeps per key, scoped translators included, which also fixes a memory leak with many views. The core grows by about 580 B gzipped and the ICU syntax by about 150 to 190 B.
