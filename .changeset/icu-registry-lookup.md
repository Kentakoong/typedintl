---
"typedintl": patch
---

Precompiled ICU messages (`typedintl/syntax/icu/precompiled`, used by the build plugins) format as fast as runtime-parsed ones. The registry lookup on every `t()` call read the realm-global registry with `Reflect.get(globalThis, …)`, which V8 does not inline: it cost about 25 ns per call and made the precompiled path 25–33% slower than the runtime parser on messages with arguments. It now uses a plain property read (under 1 ns). A scale test guards the difference.
