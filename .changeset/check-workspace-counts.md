---
"@typedintl/cli": patch
---

`typedintl check --workspace` passes or fails by the findings it reports. It exited 1 with "0 error(s)" when a package's only error was a shared key that another package uses: the finding was dropped from the report, and the package still counted as failed. `passed` and the counts, for the workspace and for each entry of `packages`, now come from the merged findings, with each package's own `failOnWarnings`. Each finding counts once, for the package whose file it is in, so the packages' counts add up to the total; when several packages report it, that package's severity is the one used.
