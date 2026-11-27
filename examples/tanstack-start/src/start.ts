import { createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { applyVaryHeader, detectLocale, runWithLocale } from "typedintl/server";
import { defaultLocale, locales } from "./i18n/catalogs";

/**
 * Runs for every server request (documents, server functions, server routes). It detects the
 * locale (path, then `locale` cookie, then Accept-Language) and keeps it available to all
 * async work below through `getRequestLocale()`.
 */
const localeMiddleware = createMiddleware().server(({ next, request }) => {
  const locale = detectLocale(request, { locales, defaultLocale });
  const headers = new Headers();
  applyVaryHeader(headers); // "Accept-Language, Cookie": caches must not mix languages
  setResponseHeader("Vary", headers.get("Vary") ?? "");
  return runWithLocale(locale, () => next());
});

export const startInstance = createStart(() => ({ requestMiddleware: [localeMiddleware] }));
