---
"@typedintl/cli": patch
---

`typedintl check` reads TypeScript types alongside the rest of the check. TypeScript 7 starts opening every package's project in its own process when the run begins, and TypeScript 5 and 6 load while each package's files are scanned. The check waits for the types only where it resolves the keys built from variables. `check --workspace` also scans the packages ahead of their checks and goes on with each package's check as soon as its types are in, so a package waiting for its project leaves the main thread to the others. The findings, their order and the notice when types cannot be read are unchanged. On a real app's workspace (8,900 files in seven packages, TypeScript 7, a 14-core machine at load average about 13), turning types on now adds about 1.2 s instead of about 3.1 s.
