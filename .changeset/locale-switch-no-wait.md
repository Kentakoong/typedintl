---
"@typedintl/core": patch
---

A render in a new locale no longer waits when that locale's words have loaded already. `<IntlProvider locale>` starts the loads of a switch when it renders in another locale, and since route reads landed a render joined those loads even for namespaces that were complete, so the tree suspended and kept the earlier locale's text until the next tick (in a test, until an awaited `act`). A render and a route's reads now wait only for a load that brings words still missing, so a failed reload of loaded words no longer reaches an error boundary either. A render that suspended on a load still replays with the same promise until its words can be read.
