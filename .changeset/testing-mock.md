---
"@typedintl/core": minor
---

`@typedintl/core/testing`: `createTranslationMock` for component tests.

- Stand in for the translator `useTranslations` / `getTranslations` returns: each call returns the key relative to `namespace` (or a fixture from `messages`), with `{name}` placeholders filled in, so tests assert on keys rather than copy.
- Accepts keys, `msg()` descriptors (their params included) and selectors; `.rich` renders tags with the given renderers, `.has` and `.scope` work as on `t`.
- `resolveTranslationMockPath(input, namespace)` exposes the key resolution for hand-written mocks.
- A separate subpath (under 1 KB gzip), kept out of app bundles by the size check.
