---
"@typedintl/cli": patch
---

A build on Vite 6 or 7 no longer fails at startup with `Cannot access 'w' before initialization` when a bundled namespace's words import another namespace's words and a third namespace's words import the bundled one. The shared runtime chunk now holds only modules that import no words, and a runtime chunk that a chunk it imports imports back fails the build with a clear error. The chunk cycle error now names the option that turns typedintl's chunk groups off: `output.codeSplitting: false` on Vite 8, or an object `output.manualChunks` on Vite 6 and 7.
