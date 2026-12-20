---
"@typedintl/core": minor
---

`pathLocale(pathname, { locales, basePath })` from `@typedintl/core/seo`: the locale a pathname's first segment after the base path names, read as the server's routing reads it (ignoring case, escapes of unreserved characters decoded, an alias tag as the tag it stands for: `/iw` is `he`), or `undefined`. It is browser-safe and small (under 0.5 KB gzip alone): no route table, no server code.
