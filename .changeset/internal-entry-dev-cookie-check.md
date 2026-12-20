---
"@typedintl/core": patch
---

- `@typedintl/core/internal` is the runtime the CLI and the build plugins import. It is not public API and is exempt from semver: do not import it.
- The locale cookie's setup check in `defineI18n({ persist: { storage: "cookie" } })` runs in development only on the client, so production bundles are about 220 B (gzip) smaller. The server's cookie presets still check in every build.
