---
"@typedintl/cli": patch
---

The Vite plugin no longer loads modules the browser's code never imports. When it finds the namespaces a route's code reads, it follows an import only if the importing module's transformed code still has it. A TanStack Start route that calls a server function now builds for the browser even when that function's module imports a server-only module (`@tanstack/react-start/server-only`): the framework strips the function's body and those imports, and the plugin used to load them anyway, which tripped the framework's import protection. Routes without such imports hoist the same namespaces as before.
