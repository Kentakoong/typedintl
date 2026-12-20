---
"@typedintl/core": patch
---

Behaviour change: a degraded problem (a required param missing or of the wrong type) now shows its code's own message when the missing or invalid params don't change it, for example a message `{reason, select, quota {…} other {This room is fixed.}}` renders its `other` case. A message that prints the param, or picks different cases for it, still falls back to the title or the generic copy, and `invalid-params` is still reported. The message that shows reports a miss as any render does (one served from the fallback locale reports it once); the renders that only test it report nothing. This applies to `message()`, `present()`, field errors and `toFormErrors()`.
