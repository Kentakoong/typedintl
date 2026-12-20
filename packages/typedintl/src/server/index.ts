export {
  canonicalizeLocale,
  detectLocale,
  detectLocaleDetails,
  isValidLocale,
  matchLocale,
  parseAcceptLanguage,
  type AcceptLanguageEntry,
  type DetectLocaleConfig,
  type DetectLocaleResult,
  type LocaleSource,
} from "./detect.js";

export {
  resolveLocaleRoute,
  type IgnoredPaths,
  type LocaleRoute,
  type LocaleRouteConfig,
  type LocaleRoutingOptions,
} from "./route.js";

export {
  applyVaryHeader,
  clearLocaleCookie,
  createLocaleMiddleware,
  createVaryHeader,
  getRequestLocale,
  runWithLocale,
  serializeLocaleCookie,
  type LocaleMiddlewareConfig,
  type PreferredLocale,
  type SetLocaleCookieOptions,
  type VaryHeaderOptions,
} from "./context.js";

export { localeCookie, type LocaleCookie } from "../core/locale-cookie.js";
