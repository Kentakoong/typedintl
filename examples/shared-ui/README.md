# Shared UI package with its own namespaces

A workspace package of React components whose words live in the package, used by [`react-vite`](../react-vite), [`tanstack-start`](../tanstack-start) and [`nextjs-app-router`](../nextjs-app-router).

## What it shows

- Its own `typedintl.config.ts` and namespaces, namespace first: `src/locales/{namespace}/{locale}.ts`, so a namespace can nest (`src/locales/forms/address/en.ts` is `forms.address`).
- One `imports` entry in `package.json` (`"#locales/*": "./src/locales/*/en.ts"`): the package's code imports a namespace by a name that holds no language (`import address from "#locales/forms/address"`), and the German files check themselves against it (`satisfies TranslationOf<typeof address>`).
- The same target under `exports` (`./locales/*`), so an app can import the package's namespaces too (`@typedintl-examples/shared-ui/locales/order`).
- Components read the app's `IntlProvider` (`useTranslations` from `@typedintl/core/providers/react`) and never create an instance: the words load in the app's locale, through the app's bundler plugin, in the app's chunks. `order-summary.tsx` has an ICU `select`, a `plural` and rich text; `address-fields.tsx` uses `t.scope(address, "errors")`.

## Files

```text
typedintl.config.ts
src/locales/{order,forms/address}/{en,de}.ts
src/{order-summary,address-fields}.tsx
```

`pnpm check` runs the typecheck and `typedintl check`. The apps' browser tests (`pnpm examples:test` from the repo root) render these components in dev and built apps.
