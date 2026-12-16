import { createProxy } from "@typedintl/core/providers/next/proxy";
import { i18n, routes } from "./i18n";

// Next.js 16 calls this file `proxy.ts` (`middleware.ts` before). It rewrites `/de/kasse` to the
// `[locale]/checkout` route, and remembers the locale a URL names in the `locale` cookie. `/` and
// `/checkout` name no locale: it detects one (cookie, then Accept-Language), redirects to the
// localized URL and adds `Vary`.
export const proxy = createProxy(i18n, { routes });

export const config = {
  // Everything except API routes, Next internals and files with an extension.
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
