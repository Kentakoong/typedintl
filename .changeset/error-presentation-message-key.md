---
"@typedintl/core": minor
---

`present()` now says which catalog key its message came from: `presentation.messageKey` (without the namespace: `<code>.message`, `<code>.title` or `generic.<class>`) and `presentation.namespace`, both absent for the registry title or the built-in fallback. A UI can give advice that depends on the screen from it, such as offering to save before a message that asks the user to reload. `present().message` is always what `message()` renders.
