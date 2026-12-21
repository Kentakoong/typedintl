---
"@typedintl/core": patch
---

An error whose params did not arrive now renders its own message when the missing params do not change the text. A message that only selects on a missing enum param (`{fileKind, select, heic {…} other {…}}`) renders its `other` case, as it does for an unknown value, instead of the generic status copy; a param the message does not print, such as a list, no longer matters. A message that prints the missing param, selects on it with no `other` case, or picks between plural or ordinal cases by it still falls back. Behaviour change: such an error shows its own `other` case where it showed the generic copy.
