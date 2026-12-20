---
"@typedintl/cli": minor
---

`typedintl()` from `@typedintl/cli/vite` takes `loaderFunctions`: the functions your code hands a module loader to, by the name it calls them by (`["createModuleLoader", "React.lazy"]`). An `import()` with a literal specifier written anywhere in the arguments of such a call resolves only once the words of the namespaces its module reaches have loaded, as if it were wrapped in `loadWithWords`, so code that renders or reads the module right after the load finds its words. Every other `import()` still only starts those words beside the chunk. It applies in the browser and under Vitest; on a server it stays the plain `import()`. An `import()` of a variable cannot be followed, since its module is known only at run time. The new importer shape is `__typedintl_loadWithWords(() => (__typedintl_preload([...]), import("./x")))`.
