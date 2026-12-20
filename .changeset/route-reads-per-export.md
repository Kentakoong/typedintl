---
"@typedintl/cli": patch
---

A route's reads follow the exports it imports. `import { siteHead } from "./head"` in a route's `head`, `loader` or `beforeLoad` (or a React Router loader or `meta`) loads the namespaces `siteHead` reaches, through the functions and modules it calls, and not those of the module's other exports. The words a route's component uses, which start with the route, are worked out the same way. Code a module runs as it is imported, and the code each module it imports runs, still counts for every export of it, as does an import another Vite plugin adds to the module (its served or built code is compared with its source). A module that cannot be read by name still counts whole: a namespace import, a side-effect import, an `import()`, a file that is not JavaScript or TypeScript, a module using `import.meta.glob`, or an export the plugin cannot find.

Behaviour change: a route that imports one function from a helper module no longer loads, or sends with its page, the namespaces of that module's other exports. Code that reaches words in a way the plugin cannot follow by name (a function handed around through a registry) keeps loading them itself (`await intl.loadNamespace(...)`).
