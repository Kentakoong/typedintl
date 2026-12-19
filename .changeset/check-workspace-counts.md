---
"@typedintl/cli": patch
---

`typedintl check --workspace` passes or fails by the findings it reports. It exited 1 with "0 error(s)" when a package's only error was a shared key that another package uses: the finding was dropped from the report, and the package still counted as failed. `passed` and the counts, for the workspace and for each entry of `packages`, now come from the merged findings, with each package's own `failOnWarnings`. Each finding counts once, for the package whose file it is in, so the packages' counts add up to the total.

When several packages report one finding of a shared file, the severity of the package that owns the file now wins, whether it is the higher or the lower one. In 0.4.0 every package's own severity counted, so an app with the rule at `error` failed the run on a file whose own package has it at `warning`; set the rule where the file is to decide for everyone. When the owning package does not report the finding (it has no typedintl config, or has the rule off), the strictest package that does decides: the highest severity, then `failOnWarnings`. The order of the packages never changes the result.
