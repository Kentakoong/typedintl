import { createStart } from "@tanstack/react-start";
import {
  localeFunctionMiddleware,
  localeMiddleware,
} from "@typedintl/core/providers/tanstack-start";
import { i18n } from "./i18n";

// `localeMiddleware` runs for every server request: it detects the locale (path, `locale` cookie,
// Accept-Language), keeps it available through `getRequestLocale()` and adds `Vary` when it had
// to negotiate. `localeFunctionMiddleware` makes server functions called from the browser send
// the locale the page shows, so they run in it.
export const startInstance = createStart(() => ({
  requestMiddleware: [localeMiddleware(i18n)],
  functionMiddleware: [localeFunctionMiddleware(i18n)],
}));
