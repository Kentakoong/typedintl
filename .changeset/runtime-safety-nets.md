---
"@typedintl/core": minor
"@typedintl/cli": patch
---

Runtime safety nets for data TypeScript can't vouch for. New public API: the `strictParams` option, the `ParamKind` and `StrictParams` types, `SyntaxAdapter.paramKinds`, and the `invalid-param` reason.

Outside production, `createIntl` checks each param against what its message needs, and flags only values that render wrong: a missing param, `null` or `undefined`; anything but a number, bigint or numeric string for `plural`, `selectordinal` and `number`; anything but a valid `Date`, a number or a date string for `date` and `time`; an object or function where text goes. A bad value still renders as before, is reported to `onMissing` with `reason: "invalid-param"` (with `param` and `expected`) or `"missing-params"`, and warns once per message. `strictParams` is `"warn"` by default, `"throw"` or `false`; `createTestIntl` defaults to `"throw"`. Production builds drop the check whole. The Vite plugin and `withTypedintl` (Next.js, through `compiler.define`) define `__TYPEDINTL_DEV__` on their dev servers, so the check also runs in the browser there.

When an app sets no `missing`, a message no language has now renders `""` in production (`NODE_ENV=production`) instead of its key. The main language's text is still used when it has the message, `onMissing` still hears every miss, and development keeps the key. An app that sets `missing` keeps what it set; a `missing` function that throws answers what the default would (`""` in production, the key elsewhere). Production must say it is production: set `NODE_ENV=production` or have your bundler replace `process.env.NODE_ENV` (watch unbundled Cloudflare Workers with `nodejs_compat`, and Bun). Where there is no `process` and nothing replaced `process.env.NODE_ENV` (it is read as written, so bundlers do), or reading it throws (Deno without `--allow-env`), the default `missing` counts as production and renders `""`, the same rule form errors follow, so a browser bundle and the server it hydrates from agree. The server's `NODE_ENV` must match the client build's, or hydration fails on a miss.

Behaviour change: `MissingTranslationEvent["reason"]` has a new member, `"invalid-param"`: an exhaustive `switch` over it no longer compiles until it handles the new case.

Behaviour change: outside production, `onMissing` and `createTestIntl().missing` receive new events: `invalid-param`, and `missing-params` from the simple and i18next syntaxes too. Code that counts or asserts these events sees more.

Behaviour change: outside production, a bad param logs a new `console.warn` (once per message), and in tests `createTestIntl` throws on one. Pass `strictParams: "warn"` or `false` to keep a test that passes bad params on purpose.

Behaviour change: in production, a miss with no `missing` set renders `""`, not the key.

Behaviour change: Deno without `--allow-env` now runs as production for typedintl's development warnings (they threw) and for the default `missing` (`""` for a miss).

Behaviour change: the development warnings for two loaded versions (React provider) and for `formatMessage` share the param check's guard: they show in a Vite dev browser, and never in Deno.
