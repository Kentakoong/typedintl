import { createStart } from "@tanstack/react-start";
import {
  localeFunctionMiddleware,
  localeMiddleware,
} from "@typedintl/core/providers/tanstack-start";
import { i18n } from "./i18n";

// `localeMiddleware` runs for every server request: it detects the locale (path, `locale` cookie,
// Accept-Language), keeps it available through `getRequestLocale()` and adds `Vary` when it had
// to negotiate. With `redirect`, a page whose path names no locale (`/`, `/checkout`) is sent to
// the detected one's (`/de/checkout`); the built assets are left alone. `localeFunctionMiddleware`
// makes server functions called from the browser send the locale the page shows, so they run in it.
export const startInstance = createStart(() => ({
  requestMiddleware: [localeMiddleware(i18n, { redirect: true, ignoredPaths: ["/assets"] })],
  functionMiddleware: [localeFunctionMiddleware(i18n)],
}));
