# React with Vite

A client-side React app: typed hooks, per-locale chunks, lazy namespaces behind Suspense, a persisted locale switcher, ICU messages precompiled so the parser stays out of the bundle, and forms with React Hook Form and Zod whose errors come from a typed contract shared with the backend.

The code below is copied from [`examples/react-vite`](../../examples/react-vite), which is the source of truth: it is type-checked, passes `typedintl check`, and is built in CI. The whole i18n setup is `typedintl.config.ts`, `src/i18n/index.ts` and one plugin line in `vite.config.ts`: about 30 lines. Run it with `pnpm --filter @typedintl-examples/react-vite dev`.

## Prerequisites

- React 19 (Suspense with `useTranslations(ns, promise)` uses `use`), Vite, TypeScript.
- `pnpm add typedintl react-hook-form zod` and `pnpm add -D @typedintl/cli`. Node 22.18 or newer to load `typedintl.config.ts` in the CLI.

## File layout

```text
typedintl.config.ts           locales, syntax, catalog pattern, lazy namespaces (the CLI and the Vite plugin read it too)
vite.config.ts                typedintl() precompiles ICU per catalog
src/
  main.tsx                    waits for i18n.ready(), then renders
  App.tsx                     lazy route, Suspense
  api.ts                      fake backend: createProblems(apiErrors).toResponse(...)
  i18n/
    index.ts                  the ONE module that creates the instance
    locales/<locale>/<namespace>.ts
    locales/en/index.ts       barrel of the default locale: types every t()
  components/                 home, checkout (lazy), signup-form, locale-switcher
```

The error contract (`apiErrors`) lives in a package shared with the backend, [`examples/api-contract`](../../examples/api-contract), which `examples/node-hono` also imports. See the [error contract guide](../guides/error-contract.md).

**Why `.ts` catalogs, one file per namespace.** `as const` TypeScript types keys and ICU parameters, and each file becomes its own chunk for non-default locales. `common` and `errors` are shared; `home`, `checkout` and `signup` are features.

## 1. Config and instance

```ts title="typedintl.config.ts"
import { defineConfig } from "typedintl/config";

// Read by the app (`defineI18n({ config })`), the CLI (`typedintl check`) and the Vite plugin.
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  lazy: ["checkout"], // loaded on demand, not with the locale
  include: ["src/**/*.{ts,tsx}"],
  // `errors.*` messages are looked up by code: `check` matches them against the registry instead.
  // A sibling package of the workspace: the CLI loads modules from anywhere inside the workspace.
  errors: { registry: "../api-contract/src/errors.ts" },
});
```

```ts title="vite.config.ts"
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// typedintl() precompiles each catalog's ICU messages and swaps the parser out of the bundle.
export default defineConfig({ plugins: [typedintl(), react()] });
```

```ts title="src/i18n/index.ts"
import { apiErrors } from "@typedintl-examples/api-contract";
import { bindErrors } from "typedintl/errors";
import { defineI18n, glob, type LocaleOf } from "typedintl/providers/react";
import { icuSyntax } from "typedintl/syntax/icu";
import config from "../../typedintl.config";
import * as en from "./locales/en";

export const i18n = defineI18n({
  config,
  messages: en, // the default locale types every t() and the error codes
  load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"])), // the other locales: one chunk per namespace
  syntax: icuSyntax, // the Vite plugin swaps in the parser-free build and precompiles each catalog
  errors: bindErrors(apiErrors), // a missing or wrong error message is a compile error here
});
export const { IntlProvider, useTranslations, useLocale, useErrorClient, T } = i18n;
export type Locale = LocaleOf<typeof i18n>;
```

```ts title="src/i18n/locales/en/index.ts"
export { checkout } from "./checkout";
export { common } from "./common";
export { errors } from "./errors";
export { home } from "./home";
export { signup } from "./signup";
```

- `config` carries the locales, the default and the lazy namespaces. The CLI reads the same file, so the app and `typedintl check` always agree.
- `glob()` wraps `import.meta.glob`: each non-default catalog is its own chunk, and `checkout` (listed in `lazy`) loads on `i18n.intl.loadNamespace("checkout")`. The `!./locales/en/**` pattern keeps the default locale, which the barrel already bundles, out of the glob; without it Vite warns that those dynamic imports are ineffective.
- `syntax: icuSyntax` is the plain ICU adapter. `typedintl()` from `@typedintl/cli/vite` resolves `typedintl/syntax/icu` to its parser-free build and appends each catalog's precompiled messages to that catalog module, so the German chunks carry their own IR and the parser is not in the bundle (`pnpm build` runs `scripts/assert-no-icu-parser.mjs` to prove it). Nothing is generated or committed; remove the plugin and the app still works, with the parser bundled. See [Precompiling ICU](../guides/message-syntax.md#precompiling-icu-messages).
- `errors: bindErrors(apiErrors)` checks the `errors` section of the default catalog against the contract and adds `useErrorClient()`.

```json title="package.json (scripts)"
{
  "build": "tsc --noEmit && vite build && node scripts/assert-no-icu-parser.mjs",
  "i18n:check": "typedintl check --render-errors",
  "check": "pnpm typecheck && pnpm i18n:check"
}
```

An invalid ICU message fails `vite build` at its `file:line:column`, and in `vite dev` it shows in the error overlay. Catalog edits reload like any other module.

## 2. Boot with the stored locale

```tsx title="src/main.tsx"
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { i18n, IntlProvider } from "./i18n";

const container = document.getElementById("root");
if (container === null) throw new Error("Missing #root element");

// ready() activates the stored or browser locale first, so the UI never flashes English.
// From then on every locale change is stored and <html lang> follows it.
void i18n.ready().then(() => {
  createRoot(container).render(
    <StrictMode>
      <IntlProvider>
        <App />
      </IntlProvider>
    </StrictMode>,
  );
});
```

`ready()` picks the stored locale, else the best match for `navigator.languages`, loads it, and from then on stores every change and keeps `<html lang>` in sync. There is no storage module and no `useOnLocaleChange` call:

```tsx title="src/components/locale-switcher.tsx"
import { i18n, useLocale, useTranslations } from "../i18n";

export function LocaleSwitcher() {
  const t = useTranslations("common");
  const [locale, setLocale] = useLocale(); // changes are stored and <html lang> follows
  return (
    <label>
      {t("language.label")}
      <select
        value={locale}
        onChange={(event) => {
          const next = i18n.locales.find((candidate) => candidate === event.target.value);
          if (next !== undefined) void setLocale(next);
        }}
      >
        {i18n.locales.map((code) => (
          <option key={code} value={code}>
            {t(`language.${code}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
```

## 3. Lazy namespaces with Suspense

```tsx title="src/components/checkout.tsx"
import { useState } from "react";
import { i18n, useTranslations } from "../i18n";

/**
 * Loaded with `React.lazy` (code) and a lazy namespace (messages). `i18n.intl.loadNamespace` returns
 * the same promise for the same locale and namespace, so it is safe to call during render.
 * Passing it to `useTranslations` suspends until the namespace is merged into the catalog.
 */
export default function Checkout() {
  const t = useTranslations("checkout", i18n.intl.loadNamespace("checkout"));
  const [card, setCard] = useState("");
  return (
    <section>
      <h1>{t("title")}</h1>
      <p>{t("summary.items", { count: 3 })}</p>
      <p>{t("summary.total", { amount: 59.9 })}</p>
      <h2>{t("payment.title")}</h2>
      <label>
        {t("payment.card.label")}
        <input value={card} onChange={(event) => setCard(event.target.value)} />
      </label>
      <p role="alert">
        {card.trim().length === 0
          ? t("payment.card.errors.required")
          : t("payment.card.errors.expired", { days: 3 })}
      </p>
      <button type="button">{t("payment.card.submit")}</button>
    </section>
  );
}
```

```tsx title="src/App.tsx"
import { lazy, Suspense, useState } from "react";
import { Home } from "./components/home";
import { LocaleSwitcher } from "./components/locale-switcher";
import { SignUpForm } from "./components/signup-form";
import { useTranslations } from "./i18n";

const Checkout = lazy(() => import("./components/checkout"));

type Page = "home" | "checkout" | "signUp";
const pages = ["home", "checkout", "signUp"] as const satisfies readonly Page[];

export function App() {
  const t = useTranslations("common");
  const [page, setPage] = useState<Page>("home");
  return (
    <>
      <header>
        <strong>{t("appName")}</strong>
        <nav>
          {pages.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={name === page}
              onClick={() => setPage(name)}
            >
              {t(`nav.${name}`)}
            </button>
          ))}
        </nav>
        <LocaleSwitcher />
      </header>
      <main>
        {page === "home" ? <Home /> : null}
        {page === "signUp" ? <SignUpForm /> : null}
        {page === "checkout" ? (
          <Suspense fallback={<p>{t("loading")}</p>}>
            <Checkout />
          </Suspense>
        ) : null}
      </main>
    </>
  );
}
```

`i18n.intl.loadNamespace("checkout")` returns the same promise for the same locale and namespace, so calling it during render is safe. `React.lazy` splits the code and `loadNamespace` splits the messages; one `Suspense` boundary covers both.

## 4. Errors: one contract for the form and the backend

```ts title="src/api.ts"
import { apiErrors } from "@typedintl-examples/api-contract";
import { createProblems } from "typedintl/errors";
import type { SignUpValues } from "./components/signup-form";

const problems = createProblems(apiErrors);

/**
 * A stand-in for `fetch("/api/signup")`: it answers like the real backend in
 * `examples/node-hono`, with RFC 9457 `application/problem+json` built from the same contract,
 * so a wrong code or param is a compile error. Replace it with your own `fetch`.
 */
export function signUp(values: SignUpValues): Promise<Response> {
  try {
    if (values.password === "server-error") throw new Error("the database is down");
    if (values.email === "taken@example.com") {
      throw problems.validation([
        problems.field("email", "auth.email_taken", { email: values.email }),
      ]);
    }
    return Promise.resolve(Response.json({ ok: true }, { status: 201 }));
  } catch (error) {
    return Promise.resolve(problems.toResponse(error)); // anything else becomes a 500
  }
}
```

```tsx title="src/components/signup-form.tsx"
import { apiErrors } from "@typedintl-examples/api-contract";
import { useState } from "react";
import { useForm } from "react-hook-form";
import {
  applyApiErrorsRHF,
  createZodV4ErrorMap,
  formatFieldError,
  typedResolver,
} from "typedintl/forms";
import * as z from "zod";
import { signUp } from "../api";
import { useErrorClient, useTranslations } from "../i18n";

// Zod issues become registry codes (`validation.min_length { min: 8 }`), encoded in the message
// and translated when rendered, so a locale switch re-translates errors already on screen.
z.config({ customError: createZodV4ErrorMap({ registry: apiErrors }) });

const schema = z.object({ email: z.email(), password: z.string().min(8) });
export type SignUpValues = z.infer<typeof schema>;

export function SignUpForm() {
  const t = useTranslations("signup");
  const errors = useErrorClient(); // follows the active locale
  const [done, setDone] = useState<string | null>(null);
  const form = useForm({ resolver: typedResolver(schema) });
  const { errors: formErrors } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    const response = await signUp(values);
    if (response.ok) {
      setDone(values.email);
      return;
    }
    // Decode the problem, then hand codes and params to the form: they stay untranslated.
    const problem = await errors.parse(response);
    applyApiErrorsRHF(
      form.setError,
      errors.toFormErrors(problem, { fields: ["email", "password"] }),
    );
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1>{t("title")}</h1>
      <p>{t("hint")}</p>
      <label>
        {t("email")}
        <input type="email" {...form.register("email")} />
      </label>
      <p role="alert">{formatFieldError(formErrors.email, errors.t)}</p>
      <label>
        {t("password")}
        <input type="password" {...form.register("password")} />
      </label>
      <p role="alert">{formatFieldError(formErrors.password, errors.t)}</p>
      <p role="alert">{formatFieldError(formErrors.root?.["serverError"], errors.t)}</p>
      <button type="submit">{t("submit")}</button>
      {done === null ? null : <p>{t("success", { email: done })}</p>}
    </form>
  );
}
```

- `createZodV4ErrorMap({ registry })` makes Zod produce encoded registry codes (`validation.min_length { min: 8 }`), and `typedResolver(schema)` stores them in form state. The same `errors.validation.*` messages serve client validation and server problems, so there is no separate `validation` namespace.
- `api.ts` builds its responses with `createProblems(apiErrors)`: `problems.field("email", "auth.email_taken", { email })` is checked against the contract. Replace it with your `fetch`.
- `errors.parse(response)` decodes any failure (a problem body, a network error, an unknown code) into one `Problem`, and `toFormErrors` hands codes and params to `applyApiErrorsRHF`: field errors land on their fields, the rest on `root.serverError`.
- Everything stays untranslated in form state. `formatFieldError(error, errors.t)` translates at render time and `useErrorClient()` re-renders on a locale change, so errors already on screen switch language without a new request.

```ts title="src/i18n/locales/en/errors.ts"
import { apiErrors } from "@typedintl-examples/api-contract";
import { errorMessages } from "typedintl/errors";

// Every API error code of the contract, plus the generic copy, checked against the registry where
// it is written: a missing code, an undeclared {param} or a wrong placeholder type is a compile
// error naming the key. Every locale's errors catalog uses errorMessages the same way.
export const errors = errorMessages(
  apiErrors,
  "icu",
)({
  auth: {
    email_taken: { message: "{email} is already registered.", title: "Email already registered" },
  },
  credits: {
    not_found: { message: "We could not find credit account {id}." },
    insufficient: {
      message: "You need {required, plural, one {# credit} other {# credits}}; you have {balance}.",
    },
  },
  validation: {
    failed: { message: "Please fix the highlighted fields." },
    required: { message: "This field is required." },
    min: { message: "Must be at least {min, number}." },
    max: { message: "Must be at most {max, number}." },
    min_length: {
      message: "Must be at least {min, plural, one {# character} other {# characters}}.",
    },
    max_length: {
      message: "Must be at most {max, plural, one {# character} other {# characters}}.",
    },
    length: { message: "Must be exactly {length} long." },
    one_of: { message: "Choose one of {values}." },
    format: { message: "Enter a valid {format}." },
    type: { message: "Expected {expected}." },
  },
  request: {
    malformed: { message: "The request was malformed." },
    not_found: { message: "Not found." },
    body_too_large: { message: "The request is too large." },
  },
  enums: { length_unit: { characters: "characters", items: "items" } },
  generic: {
    client: "That didn't work. Check and try again.",
    server: "Something went wrong on our side.",
    network: "You appear to be offline.",
  },
  support: "Error ID: {id}",
});
```

`errorMessages(apiErrors, "icu")({...})` types each code's translation where it is written: a missing code, an undeclared `{param}` or a wrong placeholder type is a compile error naming the key, and `bindErrors` repeats the check at the `defineI18n` call. The Vite plugin and `typedintl check` read through the wrapper. With `errors.registry` in the config, `typedintl check` matches the `errors` section against the registry in every locale (missing and orphan messages, undeclared or optional params, enum labels), so no `ignoreUnused` entry is needed even though messages are looked up by code.

## SSR and hydration

This is a client-only app, so there is no hydration step. If you later add SSR, see [TanStack Start](tanstack-start.md) or [Next.js](nextjs.md): the instance must be created per request from the same data the browser uses.

## Testing

- Component tests: build a throwaway instance with `createTestIntl` and wrap the component with `createReactIntl(testIntl).IntlProvider` (see [React](react.md)). Assert on `testIntl.missing`.
- Vitest loads `vite.config.ts`, plugin included. Under Vitest (`VITEST` set, or `mode: "test"`) `typedintl()` still precompiles catalogs but leaves `typedintl/syntax/icu`, with its parser, in place, so `createTestIntl` with inline ICU messages formats as usual. `typedintl({ precompile: true })` aliases in tests too.
- Run `pnpm build` to check types, ICU syntax and the parser-free bundle in one go.

## Common pitfalls

- **Every `t()` argument is `never`.** The instance module and a module it depends on import each other. Keep catalog modules free of imports from the instance.
- **A new promise on every render.** Always use `intl.loadNamespace` (cached) or a module-level promise with `useTranslations(ns, promise)`.
- **`typedintl/server` in the browser.** It uses `node:async_hooks`. Detect on the client with `i18n.ready()`, which reads `navigator.languages`.
- **A catalog the plugin cannot read statically.** Values built at runtime (function calls, template literals with `${}`, imports from non-catalog modules, `let` bindings, top-level statements that change an export) cannot be fully precompiled. The plugin warns and that one catalog module keeps the parser, so it stays correct but its chunk is larger.
- **Formatting strings that are not in a catalog** (from a TMS or a user) needs the parser: list the modules that do it in `typedintl({ exclude: ["src/admin/**"] })`. Imports of `typedintl/syntax/icu` from `node_modules` always keep it.
- **The default locale is not lazy.** Its catalog types `t()`, so it is bundled inline. Keep it small and shared.
