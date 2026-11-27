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
