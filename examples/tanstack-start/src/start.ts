import { createStart } from "@tanstack/react-start";
import { localeMiddleware } from "typedintl/providers/tanstack-start";
import { i18n } from "./i18n";

// Runs for every server request: detects the locale (path, `locale` cookie, Accept-Language),
// keeps it available through `getRequestLocale()` and adds the `Vary` header.
export const startInstance = createStart(() => ({ requestMiddleware: [localeMiddleware(i18n)] }));
