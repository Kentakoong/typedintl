# typedintl + React + Vite

A client-side React app with typed i18n, namespaces imported from their catalog modules, ICU precompiled by the Vite plugin for a parser-free bundle, forms, and a typed error contract shared with the backend. Guide: [Integrating with React and Vite](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React-and-Vite).

## What it shows

- `defineI18n({ config, load: namespaces() })` and `ready()`: one `src/i18n/index.ts` and no catalog in it. `ready()` activates the stored or browser locale before the first render and stores every later choice.
- Namespaces are catalog modules: `src/i18n/locales/en/<namespace>.ts` is `export default defineMessages({ ... })`, `de` is plain words, `export default { ... } satisfies TranslationOf<typeof home>` (with `import type home from "#locales/home"`), and a component imports the namespace by a name with no language (`import home from "#locales/home"`, from one `imports` entry in `package.json`) and passes it (`useTranslations(home)`). `typedintl()` turns each import into a handle that loads the words of the active locale: `de` loads only when chosen. `checkout` is a component behind `lazy(() => import(...))` and `Suspense`; the plugin starts loading its words beside the chunk, and groups the words of each locale by the code that uses them (one `de` chunk for the shell's namespaces, one for the checkout's).
- The error contract from [`../api-contract`](../api-contract), shared with [`node-hono`](../node-hono). `errorMessages(apiErrors, "icu")` types each code's English copy where it is written, `bindErrors(apiErrors, { namespace: errors })` checks the `errors` namespace again and gives `useErrorClient()`, and `errors.registry` in `typedintl.config.ts` lets `typedintl check` check every locale against the contract.
- `src/api.ts` stands in for the backend with `createProblems(apiErrors)`: no bare code strings (`auth.email_taken` and its `email` param are typed).
- Forms with React Hook Form and Zod: `createZodV4ErrorMap({ registry })` maps Zod issues to the same `errors.validation.*` codes the server uses (the separate `validation` namespace is gone), `errors.parse` + `toFormErrors` + `applyRHFApiErrors` apply API errors, and `formatFieldError(error, errors.t)` re-translates what is on screen when the locale changes. Try `taken@example.com`, a short password, or the password `server-error`.
- ICU precompiled by `typedintl()` from `@typedintl/cli/vite` in `vite.config.ts`: each words file holds its own parsed messages (the German files carry the German IR) and `@typedintl/core/syntax/icu` resolves to its parser-free build, so the parser stays out of the bundle (`pnpm build` runs `scripts/assert-no-icu-parser.mjs`, which also checks that the `de` words are in two JSON files, each with its own IR). Nothing is generated or committed, and an invalid ICU message fails the build or shows in the dev overlay.
- `de-CH` is a sparse locale: it has only `home`, and every other namespace comes from `de`, its parent (the browser loads `de-CH` and `de` words, never `en`).
- Components of [`../shared-ui`](../shared-ui), a workspace package with namespaces of its own: `OrderSummary` on the home page, `AddressFields` (a nested namespace) in the lazy checkout, and the package's `order` namespace imported by the app as `@typedintl-examples/shared-ui/locales/order`, through the package's `exports`.
- Where ICU is named, and why: `syntax: "icu"` in `typedintl.config.ts` is for the CLI and the plugin, which never run app code; `defineI18n` from `@typedintl/core/syntax/icu` uses the runtime adapter `icuSyntax` by default, without bundling the simple syntax (a mismatch with the config is a compile error). `"icu"` in `errorMessages(apiErrors, "icu")` is optional: `defineI18n({ errors })` checks the errors section with the instance's syntax anyway, and the wrapper only moves the error to the catalog line.

## Files

```text
typedintl.config.ts
vite.config.ts
src/i18n/{index.ts,locales/<locale>/<namespace>.ts}
src/components/{home,checkout,signup-form,locale-switcher}.tsx
src/{main.tsx,App.tsx,api.ts}
scripts/assert-no-icu-parser.mjs
```

| i18n setup (excluding catalogs) | Before                                                                                    | After                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------- |
| Files                           | 5 (`catalogs.ts`, `index.ts`, `loaders.ts`, `locale-storage.ts`, `typedintl.config.json`) | 2 (`index.ts`, `typedintl.config.ts`) |
| Lines                           | 154                                                                                       | 37                                    |

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/react-vite dev
```

`pnpm check` runs the typecheck and `typedintl check --render-errors` (which also renders every error code in every locale with sample params). `typedintl.rules.ts` holds a custom rule of the app's own (`customRules` in the config): the CLI loads it, the bundle never does. There is no compile step: the Vite plugin parses ICU messages during `vite dev` and `vite build`.

`pnpm test` runs the browser tests in `e2e/` (Playwright, Chromium) against `vite` and the built app: words in English, German and Swiss German, the console free of warnings, only the active locale's words files, the lazy checkout's words requested beside its code, form errors, and hot updates of edited language files.

## What to copy

`typedintl.config.ts`, `vite.config.ts` and `src/i18n/index.ts` (the whole setup), the `main.tsx` bootstrap, a component importing its namespace (`components/home.tsx`, and `components/checkout.tsx` behind `lazy`), and the error path of `signup-form.tsx`. Replace `src/api.ts` with a real `fetch`.
