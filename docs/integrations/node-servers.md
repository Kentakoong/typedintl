# Node servers (Hono, Express, Fastify)

Localized JSON APIs and emails on Node: locale detection middleware, a per-request `runWithLocale` scope, `Vary` and `Set-Cookie` handling, typed RFC 9457 problem details shared with the frontend and localized in the request locale, and text rendered with `t()`.

The code below is copied from [`examples/node-hono`](../../examples/node-hono), which is the source of truth: it is type-checked, passes `typedintl check`, and has a test suite. The whole i18n setup is `typedintl.config.ts` and `src/i18n.ts`. Run it with `pnpm --filter @typedintl-examples/node-hono dev` and test it with `pnpm --filter @typedintl-examples/node-hono test`.

## Prerequisites

- Node 22.12 or newer (the example uses Node's built-in TypeScript support, 22.18+ or 24), Hono 4, Zod 4.
- `pnpm add typedintl hono @hono/node-server zod` and `pnpm add -D @typedintl/cli`.

## File layout

```text
typedintl.config.ts         locales, syntax, catalog pattern (the CLI reads it too)
src/
  server.ts                 starts the Node server
  app.ts                    routes, i18nMiddleware, problemHandler
  i18n.ts                   defineI18n + createProblems: the whole setup
  emails.ts                 text rendering with t()
  locales/<locale>/{index.ts,<namespace>.ts}
test/app.test.ts            node:test against app.request()
```

The error contract (`apiErrors`) lives in a package shared with the frontend, [`examples/api-contract`](../../examples/api-contract), which `examples/react-vite` also imports. See the [error contract guide](../guides/error-contract.md).

**Why `.ts` catalogs, one file per namespace.** `as const` gives typed keys and ICU parameters in handlers. `common` and `errors` are shared; `emails` is its own namespace because translators handle it separately. A server has no bundle-size pressure, so every locale is inline and checked at compile time.

## 1. Config and catalogs

```ts title="typedintl.config.ts"
import { defineConfig } from "typedintl/config";

// Read by the app (`defineI18n({ config })`) and by the CLI (`typedintl check`).
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
  // `errors.*` messages are looked up by code: `check` matches them against the registry instead.
  errors: { registry: "../api-contract/src/errors.ts" },
});
```

```ts title="src/locales/en/errors.ts"
import { apiErrors } from "@typedintl-examples/api-contract";
import { errorMessages } from "typedintl/errors";

// Every API error code of the contract, plus the generic copy, checked against the registry where
// it is written: a missing code, an undeclared {param} or a wrong placeholder type is a compile
// error naming the key. `typedintl check` runs the same rules for every locale.
export const errors = errorMessages(
  apiErrors,
  "icu",
)({
  auth: {
    email_taken: { message: "{email} is already registered.", title: "Email already registered" },
  },
  credits: {
    not_found: {
      message: "We could not find credit account {id}.",
      title: "Credit account not found",
    },
    insufficient: {
      message: "You need {required, plural, one {# credit} other {# credits}}; you have {balance}.",
      title: "Not enough credits",
    },
  },
  validation: {
    failed: { message: "Some fields need attention.", title: "Validation failed" },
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
    malformed: { message: "The request was malformed.", title: "Bad request" },
    not_found: {
      message: "We could not find what you were looking for.",
      title: "Not found",
    },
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

```ts title="src/locales/en/index.ts"
export { common } from "./common.ts";
export { emails } from "./emails.ts";
export { errors } from "./errors.ts";
```

The `errors` section lists every code of the contract with its message (and an optional `title`, used as the problem title). `errorMessages(apiErrors, "icu")` makes a missing code or an undeclared `{param}` a compile error in this file, and `de` is checked against the shape of `en`. `errors.registry` in the config lets `typedintl check` run the same rules on every locale and treat the section as used, since messages are looked up by code.

## 2. The instance and the problems

```ts title="src/i18n.ts"
import { apiErrors } from "@typedintl-examples/api-contract";
import { defineI18n } from "typedintl";
import { bindErrors, createProblems } from "typedintl/errors";
import { icuSyntax } from "typedintl/syntax/icu";
import config from "../typedintl.config.ts";
import * as de from "./locales/de/index.ts";
import * as en from "./locales/en/index.ts";

// One shared instance. Requests and emails use `forLocale(locale)`: an immutable, cached view.
export const i18n = defineI18n({
  config,
  messages: en,
  load: { de }, // inline on a server, checked against the shape of `en`
  syntax: icuSyntax,
  errors: bindErrors(apiErrors), // a missing or wrong error message is a compile error here
});

// Typed problems; `title` and `detail` are localized from the catalog in the request locale.
export const problems = createProblems(apiErrors, {
  localize: i18n,
  onInternal: (error, requestId) => console.error(requestId, error),
});
```

One instance serves every request: it never changes locale. `i18n.forLocale(locale)` returns an immutable view fixed to one locale (cached), so concurrent requests cannot overwrite each other. `createProblems(apiErrors, { localize: i18n })` fills each problem's `title` and `detail` from the catalog in the request locale.

## 3. The app

```ts title="src/app.ts"
import { Hono } from "hono";
import { i18nMiddleware, problemHandler, type I18nEnv } from "typedintl/server/hono";
import * as z from "zod";
import { renderWelcomeEmail } from "./emails.ts";
import { i18n, problems } from "./i18n.ts";

const signUpSchema = z.object({ email: z.email(), password: z.string().min(8) });
const registered = new Set(["taken@example.com"]);
const credits = new Map([["ada", 3]]);

export const app = new Hono<I18nEnv<typeof i18n>>();

app.use(i18nMiddleware(i18n)); // c.var.locale, c.var.intl, c.var.t, Vary, Content-Language
app.onError(problemHandler(problems)); // every thrown problem becomes localized problem+json
app.notFound(() => {
  throw problems.problem("request.not_found");
});

app.get("/", (c) =>
  c.json({ locale: c.var.locale, message: c.var.t("common.greeting", { name: "Ada" }) }),
);

app.get("/api/cart", (c) => {
  const count = Number(c.req.query("items") ?? "0");
  return c.json({ summary: c.var.t("common.cart", { count }) });
});

app.post("/api/signup", async (c) => {
  const parsed = signUpSchema.safeParse(await c.req.json().catch(() => null));
  // Zod issues map onto registry codes: validation.format { format: "email" }, validation.min_length { min: 8 }, ...
  if (!parsed.success) throw problems.validation(parsed.error.issues);
  if (registered.has(parsed.data.email)) {
    throw problems.validation([
      problems.field("email", "auth.email_taken", { email: parsed.data.email }),
    ]);
  }
  return c.json({ ok: true }, 201);
});

app.get("/api/credits/:id", (c) => {
  const id = c.req.param("id");
  const balance = credits.get(id);
  if (balance === undefined) throw problems.problem("credits.not_found", { id });
  return c.json({ id, balance });
});

app.post("/api/credits/:id/spend", (c) => {
  const id = c.req.param("id");
  const balance = credits.get(id);
  if (balance === undefined) throw problems.problem("credits.not_found", { id });
  const required = Number(c.req.query("amount") ?? "1");
  if (required > balance) throw problems.problem("credits.insufficient", { required, balance });
  credits.set(id, balance - required);
  return c.json({ id, balance: balance - required });
});

app.get("/emails/welcome", (c) => {
  const email = renderWelcomeEmail(c.var.intl, c.req.query("name") ?? "Ada", 3);
  return c.text(`${email.subject}\n\n${email.text}\n`);
});
```

`i18nMiddleware(i18n)` replaces a hand-written middleware. It:

- detects from `?lang=` (explicit choice), then the cookie, then `Accept-Language`, then the default;
- sets `c.var.locale`, `c.var.intl` (the cached `forLocale` view) and `c.var.t`;
- runs the handler inside `runWithLocale`, so `getRequestLocale()` works in any async code below;
- merges `Vary: Accept-Language, Cookie` and sets `Content-Language`;
- sets `Set-Cookie` only when the visitor chose a language explicitly.

`createLocaleMiddleware` from `typedintl/server` does the same for any Web-standard runtime (`(request, next) => Promise<Response>`).

## 4. Typed problems

Handlers throw problems instead of building responses:

- `throw problems.problem("credits.not_found", { id })`: the code and its params are checked against the contract. A wrong code, a missing param or a param of the wrong type does not compile.
- `throw problems.validation(parsed.error.issues)`: Zod issues become `validation.failed` with one `errors[]` entry per field (`validation.format { format: "email" }`, `validation.min_length { min: 8, unit: "characters" }`).
- `throw problems.validation([problems.field("email", "auth.email_taken", { email })])` for a rule only the server can check.

`app.onError(problemHandler(problems))` turns any thrown problem into `application/problem+json`; an unknown error becomes `internal.unexpected` (500) without leaking its message. A response for `Accept-Language: de` looks like this:

```json
{
  "type": "https://errors.example.com/credits.not_found",
  "title": "Guthabenkonto nicht gefunden",
  "status": 404,
  "code": "credits.not_found",
  "params": { "id": "zed" },
  "retryable": false,
  "detail": "Wir haben das Guthabenkonto zed nicht gefunden."
}
```

The `code` and `params` never change with the locale: clients that use typedintl render their own copy from them (see the [error contract guide](../guides/error-contract.md#frontend)), and other clients can show the localized `title` and `detail`.

## 5. Emails and other text

```ts title="src/emails.ts"
import type { i18n } from "./i18n.ts";

/** Render a plain-text email with the recipient's locale (`i18n.forLocale(locale)`). */
export function renderWelcomeEmail(
  { t }: ReturnType<typeof i18n.forLocale>,
  name: string,
  credits: number,
) {
  return {
    subject: t("emails.welcome.subject", { name }),
    text: `${t("emails.welcome.body", { name, credits })}\n\n${t("emails.welcome.signature")}`,
  };
}
```

Render with the recipient's locale, not the current request's: call `i18n.forLocale(user.locale)` in a background job.

## Checks and tests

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

interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  params?: Record<string, unknown>;
  detail?: string;
  errors?: { field: string; code: string; params?: Record<string, unknown> }[];
}

const post = (path: string, body: unknown, language: string) =>
  app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept-Language": language },
    body: JSON.stringify(body),
  });

async function problemOf(response: Response, status: number): Promise<Problem> {
  assert.equal(response.status, status);
  assert.match(response.headers.get("Content-Type") ?? "", /application\/problem\+json/);
  assert.equal(response.headers.get("Typedintl-Contract"), "shop-api@1.0.0");
  return (await response.json()) as Problem;
}

test("Zod issues become typed validation problems", async () => {
  const response = await post("/api/signup", { email: "nope", password: "short" }, "de");
  const body = await problemOf(response, 422);
  assert.equal(body.code, "validation.failed");
  assert.equal(body.title, "Validierung fehlgeschlagen");
  assert.equal(response.headers.get("Content-Language"), "de");
  assert.deepEqual(body.errors, [
    { field: "email", code: "validation.format", params: { format: "email" } },
    { field: "password", code: "validation.min_length", params: { min: 8, unit: "characters" } },
  ]);
});

test("a taken email is a field problem with typed params", async () => {
  const response = await post(
    "/api/signup",
    { email: "taken@example.com", password: "long-enough" },
    "en",
  );
  const body = await problemOf(response, 422);
  assert.equal(body.code, "validation.failed");
  assert.deepEqual(body.errors, [
    { field: "email", code: "auth.email_taken", params: { email: "taken@example.com" } },
  ]);
});

test("a thrown problem keeps its status, code and params", async () => {
  const body = await problemOf(await get("/api/credits/zed"), 404);
  assert.equal(body.code, "credits.not_found");
  assert.deepEqual(body.params, { id: "zed" });
  assert.equal(body.type, "https://errors.example.com/credits.not_found");
  assert.equal(body.title, "Credit account not found");
  assert.equal(body.detail, "We could not find credit account zed.");
});

test("the title and detail follow Accept-Language", async () => {
  const response = await get("/api/credits/zed", { "Accept-Language": "de-DE,de;q=0.9" });
  const body = await problemOf(response, 404);
  assert.equal(response.headers.get("Content-Language"), "de");
  assert.equal(body.code, "credits.not_found"); // the code never changes
  assert.equal(body.title, "Guthabenkonto nicht gefunden");
  assert.equal(body.detail, "Wir haben das Guthabenkonto zed nicht gefunden.");
});

test("integer params stay numbers on the wire and drive ICU plurals", async () => {
  const response = await app.request("/api/credits/ada/spend?amount=5", {
    method: "POST",
    headers: { "Accept-Language": "en" },
  });
  const body = await problemOf(response, 402);
  assert.equal(body.code, "credits.insufficient");
  assert.deepEqual(body.params, { required: 5, balance: 3 });
  assert.equal(body.detail, "You need 5 credits; you have 3.");
});

test("unsupported languages fall back to the default locale", async () => {
  const response = await get("/api/credits/zed", { "Accept-Language": "ja" });
  const body = await problemOf(response, 404);
  assert.equal(response.headers.get("Content-Language"), "en");
  assert.equal(body.title, "Credit account not found");
});

test("unknown routes are the request.not_found problem", async () => {
  const body = await problemOf(await get("/nope", { "Accept-Language": "en" }), 404);
  assert.equal(body.code, "request.not_found");
  assert.equal(body.detail, "We could not find what you were looking for.");
});

test("a successful spend returns data, not a problem", async () => {
  const response = await app.request("/api/credits/ada/spend?amount=1", { method: "POST" });
  assert.deepEqual(await response.json(), { id: "ada", balance: 2 });
});

test("emails render with the recipient locale", async () => {
  const response = await get("/emails/welcome?name=Lena", { "Accept-Language": "de" });
  const text = await response.text();
  assert.match(text, /^Willkommen bei Typed Shop, Lena/);
  assert.match(text, /3 Guthaben/);
});
```

`app.request()` runs the whole app without a socket, so locale behavior (headers, cookies, bodies) and problem responses (status, code, params, localized title) are cheap to test. In CI, run `typedintl check`, `tsc --noEmit` and the tests.

## Express and Fastify

The core is framework-independent: `detectLocale` takes a Web `Request`, and the intl instance is per request. Adapt the middleware to your framework.

### Express

Build a `Request` view of the incoming message for detection and keep the rest identical. `runWithLocale(locale, next)` keeps the locale for the async work started by later handlers.

```ts title="src/express-locale.ts"
import { detectLocale, runWithLocale } from "typedintl/server";
import { i18n } from "./i18n.ts";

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
  const locale = detectLocale(request, {
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
    ignorePath: true,
  });
  res.locals["intl"] = i18n.forLocale(locale);
  res.vary("Accept-Language");
  res.vary("Cookie");
  res.setHeader("Content-Language", locale);
  runWithLocale(locale, next);
}
```

### Fastify

Do the same in an `onRequest` hook: detect from the raw headers, store the intl on `request`, set `Content-Language` and `Vary` on the reply, and call `runWithLocale(locale, done)` so later hooks and handlers run inside the scope.

## Common pitfalls

- **`setLocale` per request.** Calling `i18n.intl.setLocale` in a handler is a race between concurrent requests. Use `i18n.forLocale(locale)`.
- **Missing `Vary`.** Without `Vary: Accept-Language, Cookie` a CDN may serve German to an English visitor.
- **Setting the cookie on every response.** Only persist an explicit choice (`?lang=`), otherwise a header-detected locale silently becomes sticky.
- **Server messages in error bodies.** Throw problems from the contract; do not forward `error.message`. Unknown errors become `internal.unexpected` without their message.
