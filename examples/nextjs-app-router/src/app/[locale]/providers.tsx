"use client";

import type { ReactNode } from "react";
import { IntlProvider, type Locale } from "../../i18n";

/**
 * The server build of `IntlProvider` is a passthrough, so Client Components get their provider
 * from this thin client wrapper. `locale` comes from the URL, so server and client agree and
 * hydration produces the same text.
 */
export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <IntlProvider locale={locale}>{children}</IntlProvider>;
}
