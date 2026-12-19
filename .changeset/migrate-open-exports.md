---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` keeps open every path into a package it gives a `"./locales/*"` export. A package with no `exports` got a closed map, so `import "@acme/ui/src/string/parse.ts"` in a Node script failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`; it now has `"./*"` as well, and its `types` in `"."`. In a package with `exports`, the new entry hid language files an existing pattern opened (`@acme/ui/locales/checkout/en`); they keep their own entries, and no entry it had goes.
