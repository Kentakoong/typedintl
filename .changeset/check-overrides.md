---
"@typedintl/cli": patch
"@typedintl/core": patch
---

The config takes `overrides`, rule severities for the findings in some files: `overrides: [{ files: ["src/admin/**"], rules: { "hardcoded-text": "off" } }]`. `files` are globs relative to the root, matched against the source or catalog file a finding is in; the last entry that matches and names a rule wins over `rules` and `strict`. An unknown key or rule ID in an entry is an error, as in `rules`. `defineConfig` (`@typedintl/core/config`) types it.
