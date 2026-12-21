---
"@typedintl/core": patch
---

A bundled namespace's load no longer fails because of another file's report. When several language files had failed before a page gave an `onLoadError`, and that `onLoadError` threw while it was told of an earlier file, the throw rejected the load of a later file. Now only a throw about the file being loaded fails its load; the other files are told with the next loads, as before.

The README says when a failed file is asked for again: at each load in the file's own language without a limit, and at loads in other languages at most once a second.
