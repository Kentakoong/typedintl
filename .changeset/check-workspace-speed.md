---
"@typedintl/cli": patch
---

`typedintl check --workspace` runs faster on monorepos whose packages mount one shared catalog, with the same output byte for byte.

- Each catalog file is parsed once per run, and each ICU message once: a package that mounts a catalog another package already read reuses that parse while the file's content is unchanged.
- Catalog keys share one string across locales, so the cross-locale checks compare references.
- Listing files no longer calls `path.relative` for every entry of the walk.
- Packages with 64 source files or more scan on the shared worker pool instead of the main thread, which is then free for the catalog checks. `scanSourceFiles` with a `pool` uses the same 64-file threshold; without one it stays at 500.
