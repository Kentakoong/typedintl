---
"@typedintl/core": patch
---

In tests that render through `act` with fake timers, a component that reads translations and uses a transition or a deferred value (`useDeferredValue`) could stop updating after a few renders. `useTranslations` passed a settled promise to React's `use()` on every render, and under `act` React then held back the rest of a render cut short by time slicing. A loaded namespace now passes nothing to `use()`; `use()` only waits for a namespace that is loading. Browsers were not affected.
