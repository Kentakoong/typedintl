# typedintl + Hono (Node)

A localized JSON API on Node with Hono. Guide: [docs/integrations/node-servers.md](../../docs/integrations/node-servers.md) (also covers Express and Fastify).

## What it shows

- Locale middleware for Hono (`detectLocaleDetails`, `runWithLocale`, `Vary`, `Content-Language`, `Set-Cookie` only for an explicit `?lang=`).
- A per-request `intl` and error resolver on the Hono context.
- Localized RFC 9457 `application/problem+json` errors with `createErrorResolver` (Zod issues, HTTP statuses, your own codes).
- Emails and text rendered with `t()` (ICU plurals).
- Catalogs: `src/i18n/locales/<locale>/<namespace>.ts` (TypeScript `as const`; shared `common`, `errors`, `fields`; feature `emails`; `de` checked with `LocaleShape<typeof en>`).
- Tests with `node:test` against `app.request()`.

## Files

```text
src/{server.ts,app.ts,problem.ts,emails.ts}
src/middleware/locale.ts
src/i18n/{catalogs.ts,index.ts,locales/<locale>/<namespace>.ts}
test/app.test.ts, typedintl.config.json
```

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/node-hono dev
curl -si -H "Accept-Language: de" localhost:3000/
curl -s -X POST -H "Content-Type: application/json" -H "Accept-Language: de" \
  -d '{"email":"nope","password":"short"}' localhost:3000/api/signup
```

`pnpm test` runs the tests, `pnpm check` runs the typecheck and `typedintl check`. Node 22.18+ runs the TypeScript sources directly.

## What to copy

`src/middleware/locale.ts`, `src/i18n/index.ts` (instance per request, error resolver) and `src/problem.ts`.
