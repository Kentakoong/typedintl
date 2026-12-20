---
"@typedintl/cli": patch
---

`typedintl migrate --from json` in a project of namespace modules no longer writes an aggregate `index.ts` that nothing imports, and no longer writes the new namespace in the old form. Each catalog becomes a language file of the namespace the config's `catalogs` pattern names at its path, like its siblings: `export default defineMessages({ … })` for the main language, and `export default { … } satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/<namespace>"` for the others. A project with a whole catalog still gets `index.ts`, its catalog to pass as `messages`.
