---
"@typedintl/cli": patch
---

`typedintl check` reads TypeScript types alongside the rest of the check. TypeScript 7 starts opening every package's project in its own process when the run begins; TypeScript 5 and 6 load in the check's process only once a scan finds a key built from variables. The check waits for the types only where it resolves those keys. `check --workspace` also scans the packages ahead of their checks and goes on with each package's check as soon as its types are in, so a package waiting for its project leaves the main thread to the others; a failing package fails the run without waiting for the packages after it, and their notices are not printed. `--catalogs-only` no longer starts the compiler. The findings, their order and the notice when types cannot be read are unchanged.
