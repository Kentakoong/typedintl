import { createProxy } from "typedintl/next";
import { i18n, routes } from "./i18n";

// Next.js 16 calls this file `proxy.ts` (`middleware.ts` before). It detects the locale (cookie,
// then Accept-Language), rewrites `/de/kasse` to the `[locale]/checkout` route, redirects
// `/` and `/checkout` to the localized URL, and sets the locale cookie and `Vary`.
export const proxy = createProxy(i18n, { routes });

export const config = {
  // Everything except API routes, Next internals and files with an extension.
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
