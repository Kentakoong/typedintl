---
"@typedintl/cli": patch
---

Every parse of a catalog module (`check`, `loadCatalogs`, `readCatalogFile`, the bundler plugins' namespace detection) now goes through a gate that refuses input the parser would recurse on deep enough to crash the process. Deep nesting crashed it with no error to catch, with brackets or without them (`!!!…`, `1+1+…`, `x.a.a…`, `1?1:1?…`, `new new …`, and call, arrow and assignment chains). The gate reads strings, templates and comments exactly, and bounds the depth by the brackets plus the operators since the last `,` or `;` inside each.

Behaviour change: a catalog module is refused, as a catalog that does not parse, with a `SyntaxError` naming the file and position, when it nests more than 1,000 levels by that bound, holds a `/` outside a string or comment (a regex or a division), has a string that does not end on its line, or, in a file read with JSX, has a `<` that may open an element. A catalog holds none of these. The bundler plugins no longer read such a file as a namespace.
