---
"@typedintl/cli": patch
---

`duplicate-key` also reports a key written twice in one object literal of a TypeScript catalog module (the later one wins). `non-nfc` (warning) reports a key or locale code that is not in Unicode NFC, so a lookup typed in the composed form misses it.
