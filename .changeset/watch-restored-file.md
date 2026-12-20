---
"@typedintl/cli": patch
---

`vite build --watch` now rebuilds when a language file that was deleted is written back on its own, as a git branch switch does. After the delete, no module imports the file, so the bundler stopped watching it, and the output lacked that language until some other watched file changed. The plugin now watches the removed file until it is back. Each build in the meantime warns that it lacks that language: `src/locales/de/home.ts was removed: this build has no "de" words of namespace "home" until it is back.` Dev servers were not affected.
