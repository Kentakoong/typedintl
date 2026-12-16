"use client";

import type { ClientMessages } from "@typedintl/core/providers/next";
import type { ReactNode } from "react";
import { IntlProvider, type Locale } from "../../i18n";

/**
 * The server build of `IntlProvider` throws (a Server Component cannot provide client context),
 * so Client Components get their provider from this thin client wrapper. `messages` (from
 * `getMessages()` in the layout) carry the locale of the URL and, for the lazily loaded German, its
 * messages: server and client render the same text, and hydration matches.
 */
export function Providers({
  messages,
  children,
}: {
  messages: ClientMessages<Locale>;
  children: ReactNode;
}) {
  return <IntlProvider messages={messages}>{children}</IntlProvider>;
}
