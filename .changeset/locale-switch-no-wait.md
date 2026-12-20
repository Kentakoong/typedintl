---
"@typedintl/core": patch
---

A render in a new locale no longer waits when that locale's words have loaded already. `<IntlProvider locale>` starts the loads of a switch when it renders in another locale, and a render does not join those loads for namespaces that are complete, so the tree does not suspend and show the Suspense fallback (or, in a transition, keep the earlier locale's text) until the next tick (in a test, until an awaited `act`). A render and a route's reads wait only for a load that brings words still missing, so a failed reload of loaded words does not reach an error boundary either. A render that suspended on a load still replays with the same promise until its words can be read. A namespace now counts as complete only once its words are merged: a render that comes between the end of an import another path started (`i18n.preload`, `intl.loadNamespace`) and the merge waits for it, and no longer reads the earlier locale's words for one render.
