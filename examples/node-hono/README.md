# typedintl + Hono (Node)

A localized JSON API on Node with Hono and a typed error contract. Guide: [Integrating with Node servers](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Node-Servers) (also covers Express and Fastify).

## What it shows

- `defineI18n` in `src/i18n.ts`, `i18nMiddleware(i18n)` for detection (`?lang=`, cookie, `Accept-Language`), `Vary`, `Content-Language`, `runWithLocale` and `c.var.intl`, and `i18n.forLocale(locale)` for emails.
- Namespaces are catalog modules: `defineI18n({ config, syntax: icuSyntax, load: namespaces() })` holds no catalog, the English module is `export default defineMessages({ ... })` (the German files are `defineMessages({ ... }) satisfies TranslationOf<typeof common>`), code imports the namespace by a name with no language (`import common from "#locales/common"`, from one `imports` entry in `package.json`) and loads it in the request locale (`const t = await c.var.intl.loadNamespace(common)`; emails do the same with `i18n.forLocale(locale)`). The `start`, `dev` and `test` scripts run Node with `--import @typedintl/cli/register`, whose module hooks turn that import into the namespace, with a loader per locale; without the hook it carries English only.
- The error contract from [`../api-contract`](../api-contract), shared with [`react-vite`](../react-vite). Throws are typed: `throw problems.problem("credits.not_found", { id })`, `problems.problem("credits.insufficient", { required, balance })` (a wrong code or param is a compile error), `problems.validation(parsed.error.issues)` for Zod issues, and `problems.validation([problems.field("email", "auth.email_taken", { email })])`.
- `app.onError(problemHandler(problems))`: every thrown problem becomes `application/problem+json` with `code`, `params`, `errors[]` and a `title` and `detail` localized from the `errors` catalog (`createProblems(apiErrors, { localize: i18n })`). `app.notFound` throws `request.not_found`.
- `errorMessages(apiErrors, "icu")` and `bindErrors(apiErrors, { namespace: errors })` check the `errors` namespace against the contract at compile time, and its words load in every locale at startup, so problems are localized synchronously as they are thrown; `errors.registry` in `typedintl.config.ts` makes `typedintl check` do the same for every locale.
- Emails and text rendered with `t()` (ICU plurals); tests with `node:test` against `app.request()`, including typed problem responses per `Accept-Language`.

## Files

```text
typedintl.config.ts
src/{server.ts,app.ts,i18n.ts,emails.ts}
src/locales/<locale>/<namespace>.ts
test/app.test.ts
```

| i18n and error plumbing | Before                                                                                                 | After                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| Files                   | 5 (`i18n/catalogs.ts`, `i18n/index.ts`, `middleware/locale.ts`, `problem.ts`, `typedintl.config.json`) | 2 (`i18n.ts`, `typedintl.config.ts`) |
| Lines                   | 142                                                                                                    | 39                                   |
| Error codes             | untyped strings (`"validation.failed"`)                                                                | typed by the registry                |

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/node-hono dev
curl -si -H "Accept-Language: de" localhost:3000/
curl -s -X POST -H "Content-Type: application/json" -H "Accept-Language: de" \
  -d '{"email":"taken@example.com","password":"long-enough"}' localhost:3000/api/signup
curl -s -H "Accept-Language: de" localhost:3000/api/credits/nobody
```

`pnpm test` runs the tests (`node:test` against `app.request()`, then Playwright's HTTP client in `e2e/` against the real server under `pnpm dev` and `pnpm start`, including a language file edited while `node --watch` runs), `pnpm check` runs the typecheck and `typedintl check --render-errors`, which also renders every error code in every locale with sample params. Node 22.18+ runs the TypeScript sources directly.

## What to copy

`src/i18n.ts` (instance, error binding, problems) and the three lines in `app.ts` that register `i18nMiddleware` and `problemHandler`.
