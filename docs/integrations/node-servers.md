# Node servers (Hono, Express, Fastify)

Localized JSON APIs and emails on Node: locale detection middleware, a per-request `runWithLocale` scope, `Vary` and `Set-Cookie` handling, RFC 9457 problem details in the request locale, and text rendered with `t()`.

The code below is copied from [`examples/node-hono`](../../examples/node-hono), which is the source of truth: it is type-checked, passes `typedintl check`, and has a test suite. Run it with `pnpm --filter @typedintl-examples/node-hono dev` and test it with `pnpm --filter @typedintl-examples/node-hono test`.

## Prerequisites

- Node 22.12 or newer (the example uses Node's built-in TypeScript support, 22.18+ or 24), Hono 4, Zod 4.
- `pnpm add typedintl hono @hono/node-server zod` and `pnpm add -D @typedintl/cli`.

## File layout

```text
src/
  server.ts                 starts the Node server
  app.ts                    routes
  middleware/locale.ts      locale middleware (the Hono version of createLocaleMiddleware)
  problem.ts                RFC 9457 problem responses in the request locale
  emails.ts                 text rendering with t()
  i18n/
    catalogs.ts             catalogs of every locale, checked with LocaleShape
    index.ts                createRequestIntl(), createRequestErrorResolver()
    locales/<locale>/<namespace>.ts
test/app.test.ts            node:test against app.request()
```

**Why `.ts` catalogs, one file per namespace.** `as const` gives typed keys and ICU parameters in handlers. `common`, `errors` and `fields` are shared; `emails` is its own namespace because translators handle it separately. A server has no bundle-size pressure, so every locale is inline and checked at compile time.

## 1. Catalogs

```ts title="src/i18n/locales/en/errors.ts"
// Every API error the server can return. `createErrorResolver` looks messages up under
// `errors.`: `validation.<code>` for field errors, `http.<status>`, then `unknown`.
export const errors = {
  unknown: "Something went wrong.",
  http: {
    "404": "We could not find what you were looking for.",
    "500": "Our server had a problem.",
  },
  validation: {
    failed: "Some fields are invalid.",
    invalid_format: "{field} is not in a valid format.",
    too_small: "{field} must be at least {minimum} characters.",
    invalid_type: "{field} is required.",
  },
} as const;
```

```ts title="src/i18n/locales/de/errors.ts"
import type { LocaleShape } from "typedintl";
import type { errors as enErrors } from "../en/errors.ts";

export const errors: LocaleShape<typeof enErrors> = {
  unknown: "Etwas ist schiefgelaufen.",
  http: {
    "404": "Wir haben nicht gefunden, wonach du gesucht hast.",
    "500": "Unser Server hatte ein Problem.",
  },
  validation: {
    failed: "Einige Felder sind ungültig.",
    invalid_format: "{field} hat ein ungültiges Format.",
    too_small: "{field} muss mindestens {minimum} Zeichen lang sein.",
    invalid_type: "{field} ist erforderlich.",
  },
};
```

```ts title="src/i18n/catalogs.ts"
import type { LocaleShape } from "typedintl";
import { common as deCommon } from "./locales/de/common.ts";
import { emails as deEmails } from "./locales/de/emails.ts";
import { errors as deErrors } from "./locales/de/errors.ts";
import { fields as deFields } from "./locales/de/fields.ts";
import { common as enCommon } from "./locales/en/common.ts";
import { emails as enEmails } from "./locales/en/emails.ts";
import { errors as enErrors } from "./locales/en/errors.ts";
import { fields as enFields } from "./locales/en/fields.ts";

export const en = {
  common: enCommon,
  errors: enErrors,
  fields: enFields,
  emails: enEmails,
} as const;

/** A server has no bundle-size pressure: every locale is inline and checked at compile time. */
export const de = {
  common: deCommon,
  errors: deErrors,
  fields: deFields,
  emails: deEmails,
} satisfies LocaleShape<typeof en>;

export const locales = ["en", "de"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = "en" satisfies Locale;
```

## 2. A per-request instance and error resolver

```ts title="src/i18n/index.ts"
import { createIntl } from "typedintl";
import {
  createErrorResolver,
  rfc9457Adapter,
  structuredCodeAdapter,
  trpcZodAdapter,
} from "typedintl/errors";
import { icuSyntax } from "typedintl/syntax/icu";
import { de, defaultLocale, en, type Locale } from "./catalogs.ts";

/**
 * An intl instance is cheap and isolated: create one per request, already switched to the
 * request locale. (Catalogs are inline, so `setLocale` activates synchronously.)
 */
export function createRequestIntl(locale: Locale) {
  const intl = createIntl({ defaultLocale, locales: { en, de }, syntax: icuSyntax });
  void intl.setLocale(locale);
  return intl;
}

export type RequestIntl = ReturnType<typeof createRequestIntl>;

/**
 * Turns anything an API can fail with (our own `{ code, params }` objects, HTTP statuses, Zod
 * issues) into a translated message, a code and per-field messages.
 */
export function createRequestErrorResolver(intl: RequestIntl) {
  return createErrorResolver({
    intl,
    // Most specific shapes first; `structuredCodeAdapter` last because it accepts a bare status.
    adapters: [trpcZodAdapter, rfc9457Adapter, structuredCodeAdapter],
  });
}
```

Instances are cheap and isolated, so create one per request. Never share one instance and call `setLocale` per request: concurrent requests would overwrite each other's locale.

## 3. The locale middleware

```ts title="src/middleware/locale.ts"
import { setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { applyVaryHeader, detectLocaleDetails, runWithLocale } from "typedintl/server";
import { defaultLocale, locales, type Locale } from "../i18n/catalogs.ts";
import { createRequestErrorResolver, createRequestIntl, type RequestIntl } from "../i18n/index.ts";

export type AppEnv = {
  Variables: {
    locale: Locale;
    intl: RequestIntl;
    resolver: ReturnType<typeof createRequestErrorResolver>;
  };
};

const ONE_YEAR = 31_536_000;

/**
 * The Hono equivalent of `createLocaleMiddleware` from `typedintl/server`:
 *
 * - detects the locale: `?lang=` (an explicit choice), then the `locale` cookie, then
 *   `Accept-Language`, then the default;
 * - exposes `locale`, a per-request `intl` and an error resolver on the Hono context;
 * - runs the rest of the request inside `runWithLocale`, so `getRequestLocale()` works anywhere;
 * - adds `Vary`, `Content-Language`, and a `Set-Cookie` when the visitor chose a language.
 */
export const localeMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const { locale, source } = detectLocaleDetails(c.req.raw, {
    locales,
    defaultLocale,
    preferred: c.req.query("lang"),
    ignorePath: true, // this API does not put the locale in the URL
  });
  const intl = createRequestIntl(locale);
  c.set("locale", locale);
  c.set("intl", intl);
  c.set("resolver", createRequestErrorResolver(intl));

  await runWithLocale(locale, next);

  applyVaryHeader(c.res.headers); // merges with an existing Vary, deduplicated
  c.res.headers.set("Content-Language", locale);
  if (source === "preferred") {
    setCookie(c, "locale", locale, { path: "/", maxAge: ONE_YEAR, sameSite: "Lax" });
  }
});
```

`createLocaleMiddleware` from `typedintl/server` does the same for any Web-standard runtime (`(request, next) => Promise<Response>`). The Hono version above keeps the detected locale on the context (`c.var.locale`, `c.var.intl`), which is more convenient in handlers. Both:

- detect from `?lang=` (explicit choice), then the cookie, then `Accept-Language`, then the default;
- run the handler inside `runWithLocale`, so `getRequestLocale()` works in any async code below;
- merge `Vary: Accept-Language, Cookie` into the response, so caches never mix languages;
- set `Set-Cookie` only when the visitor chose a language explicitly.

## 4. Routes

```ts title="src/app.ts"
import { Hono } from "hono";
import * as z from "zod";
import { renderWelcomeEmail } from "./emails.ts";
import { localeMiddleware, type AppEnv } from "./middleware/locale.ts";
import { problem } from "./problem.ts";

const signUpSchema = z.object({ email: z.email(), password: z.string().min(8) });

export const app = new Hono<AppEnv>();

app.use(localeMiddleware);

app.get("/", (c) => {
  const { t } = c.var.intl;
  return c.json({ locale: c.var.locale, message: t("common.greeting", { name: "Ada" }) });
});

app.get("/api/cart", (c) => {
  const count = Number(c.req.query("items") ?? "0");
  const { t } = c.var.intl;
  return c.json({ summary: t("common.cart", { count }) });
});

app.post("/api/signup", async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = signUpSchema.safeParse(body);
  // Zod issues go straight to the resolver: `errors.validation.<code>` with `{field}` labels.
  if (!parsed.success) return problem(c, { issues: parsed.error.issues }, 422);
  return c.json({ ok: true }, 201);
});

app.get("/emails/welcome", (c) => {
  const email = renderWelcomeEmail(c.var.intl, c.req.query("name") ?? "Ada", 3);
  return c.text(`${email.subject}\n\n${email.text}\n`);
});

app.get("/api/credits/:id", (c) => problem(c, { status: 404 }));

app.notFound((c) => problem(c, { status: 404 }));
app.onError((error, c) => {
  console.error(error);
  return problem(c, { status: 500 });
});
```

## 5. Localized problem details

```ts title="src/problem.ts"
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "./middleware/locale.ts";

/**
 * Send any failure as an RFC 9457 problem document in the request locale:
 * `title` is the translated message, `invalid-params` lists the translated field errors.
 */
export function problem(
  c: Context<AppEnv>,
  raw: unknown,
  fallbackStatus: ContentfulStatusCode = 500,
) {
  const resolved = c.var.resolver.resolve(raw);
  const status = (resolved.status ?? fallbackStatus) as ContentfulStatusCode;
  const body = {
    type: "about:blank",
    title: resolved.message,
    status,
    code: resolved.code,
    "invalid-params": resolved.fields.map((field) => ({
      name: field.dotPath,
      code: field.code,
      message: field.message,
    })),
  };
  return c.body(JSON.stringify(body), status, { "Content-Type": "application/problem+json" });
}
```

`resolver.resolve(raw)` accepts anything an API can fail with: your own `{ code, params }` objects, bare HTTP statuses (`{ status: 404 }` resolves `errors.http.404`) and Zod issues (`{ issues }`, via `trpcZodAdapter`). Field errors use the keys `errors.validation.<code>` and the labels in the root-level `fields` namespace. A response looks like this for `Accept-Language: de`:

```json
{
  "type": "about:blank",
  "title": "Einige Felder sind ungültig.",
  "status": 422,
  "code": "validation.failed",
  "invalid-params": [
    { "name": "email", "code": "invalid_format", "message": "E-Mail hat ein ungültiges Format." },
    {
      "name": "password",
      "code": "too_small",
      "message": "Passwort muss mindestens 8 Zeichen lang sein."
    }
  ]
}
```

Keep `allowServerMessage` off (the default) so an untranslated internal message never reaches clients.

## 6. Emails and other text

```ts title="src/emails.ts"
import type { RequestIntl } from "./i18n/index.ts";

/** Render a plain-text email with the recipient's locale. */
export function renderWelcomeEmail(intl: RequestIntl, name: string, credits: number) {
  const { t } = intl;
  return {
    subject: t("emails.welcome.subject", { name }),
    text: `${t("emails.welcome.body", { name, credits })}\n\n${t("emails.welcome.signature")}`,
  };
}
```

Render with the recipient's locale, not the current request's: create the instance with `createRequestIntl(user.locale)` in a background job.

## Checks and tests

```json title="typedintl.config.json"
{
  "defaultLocale": "en",
  "locales": ["en", "de"],
  "syntax": "icu",
  "catalogs": ["src/i18n/locales/**/*.ts"],
  "include": ["src/**/*.ts"],
  "dynamicPrefixes": ["errors.", "fields."]
}
```

```ts title="test/app.test.ts"
import assert from "node:assert/strict";
import { test } from "node:test";
import { app } from "../src/app.ts";

const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers });

test("detects the locale from Accept-Language and says so", async () => {
  const response = await get("/", { "Accept-Language": "de-DE,de;q=0.9,en;q=0.5" });
  assert.deepEqual(await response.json(), { locale: "de", message: "Hallo, Ada!" });
  assert.equal(response.headers.get("Content-Language"), "de");
  assert.match(response.headers.get("Vary") ?? "", /Accept-Language/);
  assert.equal(response.headers.get("Set-Cookie"), null); // nothing was chosen explicitly
});

test("?lang= wins and is remembered in a cookie", async () => {
  const response = await get("/?lang=de", { "Accept-Language": "en" });
  assert.equal(((await response.json()) as { locale: string }).locale, "de");
  assert.match(response.headers.get("Set-Cookie") ?? "", /^locale=de;/);
  const next = await get("/", { Cookie: "locale=de", "Accept-Language": "en" });
  assert.equal(((await next.json()) as { locale: string }).locale, "de");
});

test("falls back to the default locale", async () => {
  const response = await get("/", { "Accept-Language": "ja" });
  assert.equal(((await response.json()) as { locale: string }).locale, "en");
});

test("ICU plurals follow the locale", async () => {
  const response = await get("/api/cart?items=1", { "Accept-Language": "de" });
  assert.deepEqual(await response.json(), { summary: "1 Artikel in deinem Warenkorb" });
});

test("validation errors are localized RFC 9457 problems", async () => {
  const response = await app.request("/api/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept-Language": "de" },
    body: JSON.stringify({ email: "nope", password: "short" }),
  });
  assert.equal(response.status, 422);
  assert.match(response.headers.get("Content-Type") ?? "", /application\/problem\+json/);
  const body = (await response.json()) as {
    title: string;
    "invalid-params": { name: string; message: string }[];
  };
  assert.equal(body.title, "Einige Felder sind ungültig.");
  assert.deepEqual(
    body["invalid-params"].map((field) => [field.name, field.message]),
    [
      ["email", "E-Mail hat ein ungültiges Format."],
      ["password", "Passwort muss mindestens 8 Zeichen lang sein."],
    ],
  );
});

test("unknown routes are localized problems too", async () => {
  const response = await get("/nope", { "Accept-Language": "en" });
  assert.equal(response.status, 404);
  assert.equal(
    ((await response.json()) as { title: string }).title,
    "We could not find what you were looking for.",
  );
});

test("emails render with the recipient locale", async () => {
  const response = await get("/emails/welcome?name=Lena", { "Accept-Language": "de" });
  const text = await response.text();
  assert.match(text, /^Willkommen bei Typed Shop, Lena/);
  assert.match(text, /3 Guthaben/);
});
```

`app.request()` runs the whole app without a socket, so locale behavior (headers, cookies, bodies) is cheap to test. In CI, run `typedintl check`, `tsc --noEmit` and the tests.

## Express and Fastify

The core is framework-independent: `detectLocale` takes a Web `Request`, and the intl instance is per request. Adapt the middleware to your framework.

### Express

Build a `Request` view of the incoming message for detection and keep the rest identical. `runWithLocale(locale, next)` keeps the locale for the async work started by later handlers.

```ts title="src/express-locale.ts"
import { detectLocale, runWithLocale } from "typedintl/server";
import { defaultLocale, locales } from "./i18n/catalogs.ts";
import { createRequestIntl } from "./i18n/index.ts";

// The parts of Express's request and response that this middleware uses.
interface ExpressRequest {
  originalUrl: string;
  get(name: string): string | undefined;
}
interface ExpressResponse {
  locals: Record<string, unknown>;
  vary(field: string): void;
  setHeader(name: string, value: string): void;
}

export function localeMiddleware(req: ExpressRequest, res: ExpressResponse, next: () => void) {
  const request = new Request(`http://localhost${req.originalUrl}`, {
    headers: {
      "accept-language": req.get("accept-language") ?? "",
      cookie: req.get("cookie") ?? "",
    },
  });
  const locale = detectLocale(request, { locales, defaultLocale, ignorePath: true });
  res.locals["intl"] = createRequestIntl(locale);
  res.vary("Accept-Language");
  res.vary("Cookie");
  res.setHeader("Content-Language", locale);
  runWithLocale(locale, next);
}
```

### Fastify

Do the same in an `onRequest` hook: detect from the raw headers, store the intl on `request`, set `Content-Language` and `Vary` on the reply, and call `runWithLocale(locale, done)` so later hooks and handlers run inside the scope.

## Common pitfalls

- **Shared instance.** One module-level `createIntl` and `setLocale` per request is a race. Create an instance per request.
- **Missing `Vary`.** Without `Vary: Accept-Language, Cookie` a CDN may serve German to an English visitor.
- **Setting the cookie on every response.** Only persist an explicit choice (`?lang=`), otherwise a header-detected locale silently becomes sticky.
- **Server messages in error bodies.** Translate with `createErrorResolver`; do not forward `error.message`.
