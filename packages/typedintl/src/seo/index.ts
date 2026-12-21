export {
  defineLocalizedRoutes,
  type DefineLocalizedRoutesConfig,
  type LocalizedRouteHelpers,
  type LocalizedRouteMatch,
  type LocalizedRoutes,
  type LocalizeFn,
  type PathnameEntry,
  type PrefixMode,
  type RouteKey,
  type RouteParams,
  type RouteParamsArgs,
  type RouteParamValues,
  type UnsafeLocalize,
} from "./routes.js";

export { localizeSiteHref, type LocalizeSiteHrefOptions } from "./href.js";
export type { IgnoredPaths } from "./ignored-paths.js";

export {
  getSeoMetadata,
  getSitemapEntries,
  type GetSeoMetadataOptions,
  type GetSitemapEntriesOptions,
  type HreflangAlternate,
  type OpenGraphLocaleMetadata,
  type SeoMetadata,
  type SitemapChangeFrequency,
  type SitemapEntry,
  type SitemapField,
  type SitemapPage,
} from "./metadata.js";

export { pathLocale, type PathLocaleOptions } from "./path-locale.js";

export {
  getLocaleInfo,
  getLocaleName,
  type LocaleInfo,
  type TextDirection,
} from "./locale-info.js";
