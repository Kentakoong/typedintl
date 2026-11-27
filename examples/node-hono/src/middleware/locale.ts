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
