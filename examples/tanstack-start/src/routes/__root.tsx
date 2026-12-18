import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  useParams,
} from "@tanstack/react-router";
import { getLocaleInfo } from "@typedintl/core/seo";
import { namespacePreloadLinks } from "@typedintl/core/split";
import namespaceChunks from "@typedintl/core/split/chunks";
import type { ReactNode } from "react";
import { i18n } from "../i18n";
import type { RouterContext } from "../router";

export const Route = createRootRouteWithContext<RouterContext>()({
  // `head` runs after every route's loader, so the request's namespace set holds what they
  // preloaded: one `<link rel="modulepreload">` per namespace chunk of the page's locale, and the
  // browser requests them with the page instead of after the entry script ran. `namespaceChunks`
  // comes from the `typedintl()` Vite plugin (empty in development and in the browser).
  head: ({ match }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
    ],
    links: namespacePreloadLinks(namespaceChunks, match.context.namespaces),
  }),
  component: () => (
    <RootDocument>
      <Outlet />
    </RootDocument>
  ),
});

function RootDocument({ children }: { children: ReactNode }) {
  const { locale } = useParams({ strict: false });
  const { lang, dir } = getLocaleInfo(i18n.isLocale(locale) ? locale : i18n.defaultLocale);
  return (
    <html lang={lang} dir={dir}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
