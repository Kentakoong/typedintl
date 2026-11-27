import { NextResponse, type NextRequest } from "next/server";
import { applyVaryHeader, detectLocaleDetails } from "typedintl/server";
import { routes } from "./i18n";

const ONE_YEAR = 31_536_000;

/**
 * Next.js 16 calls this file `proxy.ts` (it was `middleware.ts` before; the body is the same).
 *
 * 1. A URL that names a locale (`/de/kasse`) is rewritten to the internal `[locale]` route
 *    (`/de/checkout`) and the locale is remembered in a cookie.
 * 2. The internal slug under a locale (`/de/checkout`) is redirected (308) to its public URL.
 * 3. Any other URL (`/`, `/checkout`) is redirected to the canonical URL for the detected
 *    locale: `locale` cookie, then Accept-Language, then the default.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const match = routes.match(pathname);

  let response: NextResponse;
  if (match === null) {
    const { locale } = detectLocaleDetails(request, {
      locales: routes.locales,
      defaultLocale: routes.defaultLocale,
    });
    const target = routes.withLocale.unsafe(pathname, locale);
    response =
      target === pathname
        ? NextResponse.next() // already canonical but not a known route: let Next render the 404
        : NextResponse.redirect(new URL(`${target}${search}`, request.url));
  } else {
    const localized = routes.withLocale.unsafe(match.pathname, match.locale);
    if (localized !== pathname) {
      // The internal slug under a locale (`/de/checkout`) is not the public URL (`/de/kasse`):
      // redirect so the page has one canonical URL. `/de/kasse` is already localized: no loop.
      response = NextResponse.redirect(new URL(`${localized}${search}`, request.url), 308);
    } else {
      response = NextResponse.rewrite(
        new URL(`/${match.locale}${match.pathname}${search}`, request.url),
      );
      response.cookies.set("locale", match.locale, {
        path: "/",
        maxAge: ONE_YEAR,
        sameSite: "lax",
      });
    }
  }

  // The response depends on Accept-Language and the locale cookie: tell shared caches.
  applyVaryHeader(response.headers);
  return response;
}

export const config = {
  // Everything except API routes, Next internals and files with an extension.
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
