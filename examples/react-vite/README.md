# typedintl + React + Vite

A client-side React app with typed i18n, lazy namespaces, ICU precompiled for a parser-free bundle, and forms. Guide: [docs/integrations/react-vite.md](../../docs/integrations/react-vite.md).

## What it shows

- `createReactIntl` plus the `Register` augmentation, typed `t`, scoped `useTranslations("home")`.
- Lazy locales and namespaces: `de` is loaded on demand, `checkout` loads behind `Suspense` with `useTranslations("checkout", intl.loadNamespace("checkout"))` and `React.lazy`.
- Locale switcher persisted in `localStorage`, applied before the first render, `useOnLocaleChange` keeps `<html lang>` in sync.
- ICU precompiled with `typedintl compile` and formatted with `typedintl/syntax/icu/runtime`. `pnpm build` fails if the ICU parser reaches the bundle (`scripts/assert-no-icu-parser.mjs`).
- Forms with React Hook Form and Zod: `typedResolver`, `createZodV4ErrorMap`, `formatFieldError`, `applyApiErrorsRHF`, and `createErrorResolver` with `rfc9457Adapter` for API errors (try `taken@example.com`, or the password `server-error`).
- Catalogs: `src/i18n/locales/<locale>/<namespace>.ts` (TypeScript `as const`; shared `common`, `validation`, `errors`, `fields`; features `home`, `checkout`, `signup`; `de` checked with `LocaleShape<typeof en>`).

## Files

```text
src/i18n/{catalogs.ts,loaders.ts,index.ts,locale-storage.ts,icu.compiled.ts,locales/<locale>/<namespace>.ts}
src/components/{home,checkout,signup-form,locale-switcher}.tsx
src/{main.tsx,App.tsx,api.ts}
typedintl.config.json, scripts/assert-no-icu-parser.mjs
```

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/react-vite dev
```

`pnpm check` runs the typecheck, `typedintl check` and `typedintl compile --check`. Re-run `pnpm i18n:compile` after editing an ICU message.

## What to copy

`src/i18n/` (the dependency direction matters: `catalogs.ts` has no imports from `index.ts`), `locale-storage.ts`, the lazy `checkout` pattern, and `signup-form.tsx`.
