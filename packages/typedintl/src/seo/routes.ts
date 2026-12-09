/** URL prefix strategy: omit it for the default locale, always add it, or never add it. */
export type PrefixMode = "as-needed" | "always" | "never";

/** Pathname for a route: one string for every locale, or a per-locale map. */
export type PathnameEntry<TLocale extends string = string> =
  | string
  | Partial<Record<TLocale, string>>;

/** Configuration for {@link defineLocalizedRoutes}. */
export interface DefineLocalizedRoutesConfig<
  TLocale extends string = string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> {
  /** Supported locales. */
  locales: readonly TLocale[];
  /** Locale used when a path carries no locale prefix. */
  defaultLocale: TLocale;
  /** Whether and when URLs get a `/<locale>` prefix. */
  prefixMode: PrefixMode;
  /**
   * Canonical route keys mapped to their pathname(s), e.g. `{ "/about": { de: "/ueber-uns" } }`.
   * Dynamic segments use `[id]`, `[...rest]` or `:id`.
   * @default {}
   */
  pathnames?: TPathnames | undefined;
  /**
   * End localized URLs other than `/` with a slash (`/de/kasse/`). Set it to the app's own setting
   * (Next.js `trailingSlash`), so the proxy, links and SEO URLs agree with the framework's redirect.
   * Matching accepts both forms either way.
   * @default false
   */
  trailingSlash?: boolean | undefined;
}

/** Result of {@link LocalizedRoutes.match}. */
export interface LocalizedRouteMatch<TLocale extends string = string> {
  /** Locale of the matched URL. */
  locale: TLocale;
  /** Canonical (unlocalized, unprefixed) pathname with params filled in. */
  pathname: string;
  /** Matching key from `pathnames`, or the stripped path when no route is configured. */
  routeKey: string;
  /** Dynamic segment values extracted from the URL. */
  params: Record<string, string>;
  /**
   * What in the URL named `locale`: its `/<locale>` prefix, a pathname that only that locale uses
   * (`/kasse` for `de`), or nothing (`"none"`; `locale` is then the default locale, or the first
   * locale whose pathname matched). A proxy detects the locale when it is `"none"`.
   */
  localeSource: "prefix" | "pathname" | "none";
}

type SegmentName<
  TSegment extends string,
  TOptional extends boolean,
> = TSegment extends `[[...${infer Name}]]`
  ? TOptional extends true
    ? Name
    : never
  : TOptional extends true
    ? never
    : TSegment extends `[...${infer Name}]`
      ? Name
      : TSegment extends `[${infer Name}]`
        ? Name
        : TSegment extends `:${infer Name}`
          ? Name
          : never;

type ParamNames<
  TPath extends string,
  TOptional extends boolean,
> = TPath extends `${infer Head}/${infer Rest}`
  ? SegmentName<Head, TOptional> | ParamNames<Rest, TOptional>
  : SegmentName<TPath, TOptional>;

type Flatten<TObject> = { [Key in keyof TObject]: TObject[Key] };

/**
 * Params of a route pattern: `[slug]`, `[...slug]` and `:slug` are required strings, `[[...slug]]`
 * is optional. Catch-all values are `/`-joined strings.
 *
 * @example
 * ```ts
 * type P = RouteParams<"/blog/[slug]">; // { readonly slug: string }
 * ```
 */
export type RouteParams<TPath extends string> = Flatten<
  { readonly [Key in ParamNames<TPath, false>]: string } & {
    readonly [Key in ParamNames<TPath, true>]?: string;
  }
>;

/** Values for dynamic segments as the runtime receives them. */
export type RouteParamValues = Readonly<Record<string, string | undefined>>;

/** Rest args for the params of `TPath`: untyped for `string`, none for static routes. */
export type RouteParamsArgs<TPath extends string> = string extends TPath
  ? [params?: Record<string, string>]
  : [ParamNames<TPath, false> | ParamNames<TPath, true>] extends [never]
    ? [params?: Record<string, never>]
    : [ParamNames<TPath, false>] extends [never]
      ? [params?: RouteParams<TPath>]
      : [params: RouteParams<TPath>];

/** Unchecked localizer: any pathname string (canonical, localized or concrete like `/blog/hello`). */
export interface UnsafeLocalize<TLocale extends string = string> {
  /**
   * Localize any pathname, unchecked against the route table. Use for concrete paths (e.g. the
   * current `usePathname()`) or routes built at runtime.
   *
   * @param pathname - Canonical, localized or concrete pathname.
   * @param locale - Target locale.
   * @param params - Values for dynamic segments.
   * @returns The localized pathname.
   * @throws {Error} When a dynamic segment has no value.
   */
  // Method syntax keeps `LocalizedRoutes<"en" | "fr">` assignable to `LocalizedRouteHelpers<string>`.
  unsafe(this: void, pathname: string, locale: TLocale, params?: RouteParamValues): string;
}

/**
 * Typed localizer: `pathname` must be a key of the route table and `params` must match its dynamic
 * segments. Without a route table every string is accepted.
 */
export interface LocalizeFn<
  TLocale extends string = string,
  TRoute extends string = string,
> extends UnsafeLocalize<TLocale> {
  /**
   * Localize a route for `locale`, keeping any `?query` or `#hash` (when `TRoute` is `string`).
   *
   * @param pathname - A route key such as `"/blog/[slug]"`.
   * @param locale - Target locale.
   * @param params - Values for dynamic segments (URI-encoded when inserted).
   * @returns The localized, prefixed pathname; `?`/`#`-only inputs are returned unchanged.
   * @throws {Error} When a dynamic segment has no value.
   */
  <const TPath extends TRoute>(
    pathname: TPath,
    locale: TLocale,
    ...params: string extends TRoute
      ? [params?: Record<string, string>]
      : NoInfer<RouteParamsArgs<TPath>>
  ): string;
}

/** Route keys of a route table; `string` when none was given. */
export type RouteKey<TPathnames> = keyof TPathnames & string;

/**
 * Route-table-independent helpers. Every {@link LocalizedRoutes} is assignable to this, so code
 * that handles arbitrary pathnames (e.g. a locale switcher) can accept any route table.
 */
export interface LocalizedRouteHelpers<TLocale extends string = string> {
  /** Supported locales. */
  readonly locales: readonly TLocale[];
  /** Default locale. */
  readonly defaultLocale: TLocale;
  /** Prefix strategy. */
  readonly prefixMode: PrefixMode;
  /** Whether localized URLs other than `/` end with a slash. */
  readonly trailingSlash: boolean;
  /** Localizer; only its unchecked `unsafe` form is available without the route table type. */
  readonly withLocale: UnsafeLocalize<TLocale>;
  /** Alias of `withLocale`. */
  readonly build: UnsafeLocalize<TLocale>;
  /**
   * Convert a localized pathname back to its canonical form, keeping any `?query` or `#hash`.
   *
   * @param pathname - Localized pathname, with or without locale prefix.
   * @returns The canonical pathname.
   */
  withoutLocale(pathname: string): string;
  /**
   * Match a URL pathname against the route table. Every pathname matches: an unknown one is its own
   * canonical pathname. Check `localeSource` to tell whether the URL named the locale (in
   * `"always"` mode a URL without a prefix is not a page URL).
   *
   * @param pathname - Request pathname.
   * @returns The match.
   */
  match(pathname: string): LocalizedRouteMatch<TLocale>;
  /**
   * List locales that have a pathname for the route.
   *
   * @param pathname - Canonical or localized pathname.
   * @returns Locales with an entry; all locales when the route has a single shared pathname.
   */
  getAvailableLocales(pathname: string): TLocale[];
}

/** Route helpers returned by {@link defineLocalizedRoutes}. */
export interface LocalizedRoutes<
  TLocale extends string = string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> extends LocalizedRouteHelpers<TLocale> {
  /** The configured route table. */
  readonly pathnames: TPathnames;
  /**
   * Localize a route for `locale`. With a route table, `pathname` must be one of its keys and
   * `params` must match its `[slug]` / `[...slug]` / `[[...slug]]` segments; use
   * `withLocale.unsafe(pathname, locale, params?)` for concrete or runtime-built paths.
   */
  readonly withLocale: LocalizeFn<TLocale, RouteKey<TPathnames>>;
  /** Alias of `withLocale`. */
  readonly build: LocalizeFn<TLocale, RouteKey<TPathnames>>;
}

/** The first `?` or `#`: where the query string or fragment starts. */
const SUFFIX_START_RE = /[?#]/u;

/** Splits `/a?x#y` into `{ path: "/a", suffix: "?x#y" }` at the first `?` or `#`. */
function splitPathSuffix(input: string): { path: string; suffix: string } {
  const cutIndex = input.search(SUFFIX_START_RE);
  if (cutIndex === -1) {
    return { path: input, suffix: "" };
  }
  return { path: input.slice(0, cutIndex), suffix: input.slice(cutIndex) };
}

// Browsers (WHATWG URL) delete TAB/LF/CR anywhere in a URL, so "/\t/evil.com"
// would become "//evil.com". Strip all C0 controls and DEL up front.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/gu;

/** Matches leading slashes and backslashes (browsers treat `\` as `/`), collapsing `//evil.com` style prefixes. */
const LEADING_SLASHES_RE = /^[/\\]+/u;

function normalizePath(path: string): string {
  let normalized = `/${path.replaceAll(CONTROL_CHARS_RE, "").trim().replace(LEADING_SLASHES_RE, "")}`;
  if (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

interface ParamToken {
  name: string;
  catchAll: boolean;
  /** `[[...name]]`: an optional catch-all that may match zero segments. */
  optional: boolean;
}

/** Recognizes `[name]`, `[...name]`, `[[...name]]` and `:name` dynamic segments. */
function parseParamToken(segment: string): ParamToken | null {
  if (segment.startsWith("[[...") && segment.endsWith("]]") && segment.length > 7) {
    return { name: segment.slice(5, -2), catchAll: true, optional: true };
  }
  if (segment.startsWith("[...") && segment.endsWith("]") && segment.length > 5) {
    return { name: segment.slice(4, -1), catchAll: true, optional: false };
  }
  if (segment.startsWith("[") && segment.endsWith("]") && segment.length > 2) {
    return { name: segment.slice(1, -1), catchAll: false, optional: false };
  }
  if (segment.startsWith(":") && segment.length > 1) {
    return { name: segment.slice(1), catchAll: false, optional: false };
  }
  return null;
}

/** A path or route template, normalized and split once. Shared: never mutate it. */
interface PathInfo {
  /** `normalizePath` of the input. */
  readonly normalized: string;
  /** Segments of `normalized` (none for `/`). */
  readonly segments: readonly string[];
  /** The dynamic-segment token of each segment, or `null` for a static one. */
  readonly tokens: readonly (ParamToken | null)[];
  /** Whether any segment is dynamic. */
  readonly dynamic: boolean;
}

function compilePath(path: string): PathInfo {
  const normalized = normalizePath(path);
  const segments = normalized === "/" ? [] : normalized.slice(1).split("/");
  const tokens = segments.map((segment) => parseParamToken(segment));
  return { normalized, segments, tokens, dynamic: tokens.some(Boolean) };
}

/** Matches the trailing `rest` segments against a catch-all token (only valid as the last segment). */
function matchCatchAll(
  token: ParamToken,
  isLast: boolean,
  rest: readonly string[],
  params: Record<string, string>,
): Record<string, string> | null {
  if (!isLast || (rest.length === 0 && !token.optional)) {
    return null;
  }
  if (rest.length > 0) {
    params[token.name] = rest.join("/");
  }
  return params;
}

/** A request path as {@link matchPattern} compares it. */
interface ConcretePath {
  /** `normalizePath` of the path. */
  readonly normalized: string;
  /** Segments of `normalized` normalized once more, as the template side is. */
  readonly segments: readonly string[];
}

/** Matches a concrete path against a route template, returning extracted params or `null`. */
function matchPattern<TLocale extends string>(
  context: RouteContext<TLocale>,
  template: string,
  concrete: ConcretePath,
): Record<string, string> | null {
  const { normalized } = templateInfo(context, template);
  if (normalized === concrete.normalized) {
    return {};
  }

  // The template side is compared normalized twice, like the concrete side.
  const { segments: patternSegments, tokens } = templateInfo(context, normalized);
  const pathSegments = concrete.segments;
  const params: Record<string, string> = {};

  for (let i = 0; i < patternSegments.length; i++) {
    const token = tokens[i];
    if (token) {
      if (token.catchAll) {
        return matchCatchAll(
          token,
          i === patternSegments.length - 1,
          pathSegments.slice(i),
          params,
        );
      }
      const value = pathSegments[i];
      if (value === undefined) {
        return null;
      }
      params[token.name] = value;
    } else if (pathSegments[i] !== patternSegments[i]) {
      return null;
    }
  }

  return patternSegments.length === pathSegments.length ? params : null;
}

/** Own-property param read (a `[constructor]` token must not reach `Object.prototype`), as a string. */
const ownParam = (params: RouteParamValues | undefined, name: string): string | undefined => {
  const value: unknown = params && Object.hasOwn(params, name) ? params[name] : undefined;
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
};

/** URI-encodes one explicit param segment; `.` / `..` would let a value escape its route. */
function encodeParamSegment(part: string, name: string): string {
  if (part === "." || part === "..") {
    throw new Error(`[typedintl] Route param "${name}" must not contain "." or ".." path segments`);
  }
  return encodeURIComponent(part);
}

/**
 * Fills dynamic segments of `template`. `explicit` values are URI-encoded (`.` / `..` segments
 * throw); `params` (already extracted from a URL) are inserted as-is. Both are read as own
 * properties only. With `explicit` given, a missing value throws.
 */
function interpolatePattern(
  template: PathInfo,
  params: Record<string, string>,
  explicit?: RouteParamValues,
): string {
  const { segments, tokens } = template;
  const out: string[] = [];
  for (const [i, segment] of segments.entries()) {
    const token = tokens[i];
    if (token) {
      const given = ownParam(explicit, token.name);
      if (given !== undefined) {
        out.push(
          (token.catchAll ? given.split("/") : [given])
            .map((part) => encodeParamSegment(part, token.name))
            .join("/"),
        );
        continue;
      }
      const value = ownParam(params, token.name);
      if (value !== undefined) {
        out.push(value);
        continue;
      }
      if (token.optional) {
        continue;
      }
      if (explicit !== undefined) {
        throw new Error(
          `[typedintl] Missing route param "${token.name}" for pattern "${template.normalized}"`,
        );
      }
    }
    out.push(segment);
  }
  return `/${out.join("/")}`;
}

/** Immutable data shared by the route helpers built in {@link defineLocalizedRoutes}. */
interface RouteContext<TLocale extends string> {
  readonly locales: readonly TLocale[];
  readonly defaultLocale: TLocale;
  readonly prefixMode: PrefixMode;
  readonly trailingSlash: boolean;
  readonly pathnames: Readonly<Record<string, PathnameEntry<TLocale>>>;
  readonly routeKeys: readonly string[];
  /** Lower-cased locale to configured locale, for case-insensitive prefix matching. */
  readonly localesByLowerCase: ReadonlyMap<string, TLocale>;
  /**
   * Route keys and localized templates compiled on first use. Only templates from `pathnames`
   * (and their normalized forms) enter it, so it is bounded by the table and never evicts.
   */
  readonly templates: Map<string, PathInfo>;
}

/** A URL path resolved back to its route. */
interface CanonicalMatch<TLocale extends string> {
  routeKey: string;
  canonicalPath: string;
  locale: TLocale | undefined;
  params: Record<string, string>;
}

/** Splits a leading locale segment off `normalizedPath` (never in `"never"` mode). */
function stripLocalePrefix<TLocale extends string>(
  context: RouteContext<TLocale>,
  normalizedPath: string,
): { prefixLocale: TLocale | undefined; strippedPath: string } {
  const segments = context.prefixMode === "never" ? [] : compilePath(normalizedPath).segments;
  const first = segments[0];
  const matched =
    first === undefined || first.length === 0
      ? undefined
      : context.localesByLowerCase.get(first.toLowerCase());
  if (matched === undefined) {
    return { prefixLocale: undefined, strippedPath: normalizedPath };
  }
  const rest = segments.slice(1);
  return {
    prefixLocale: matched,
    strippedPath: rest.length === 0 ? "/" : `/${rest.join("/")}`,
  };
}

function getTemplateForLocale<TLocale extends string>(
  context: RouteContext<TLocale>,
  routeKey: string,
  locale: TLocale,
): string | undefined {
  const entry = context.pathnames[routeKey];
  if (entry === undefined) {
    return undefined;
  }
  if (typeof entry === "string") {
    return entry;
  }
  return entry[locale];
}

/** Compiled form of a route template of the table. Never pass request paths: use {@link compilePath}. */
function templateInfo<TLocale extends string>(
  context: RouteContext<TLocale>,
  template: string,
): PathInfo {
  let info = context.templates.get(template);
  if (info === undefined) {
    info = compilePath(template);
    context.templates.set(template, info);
  }
  return info;
}

/** Step 1: the path is itself a static canonical route key (and exists for `localeHint`). */
function matchStaticCanonical<TLocale extends string>(
  context: RouteContext<TLocale>,
  candidatePath: string,
  localeHint: TLocale | undefined,
): CanonicalMatch<TLocale> | null {
  if (
    context.pathnames[candidatePath] !== undefined &&
    !templateInfo(context, candidatePath).dynamic &&
    (localeHint === undefined ||
      getTemplateForLocale(context, candidatePath, localeHint) === candidatePath)
  ) {
    return {
      routeKey: candidatePath,
      canonicalPath: candidatePath,
      locale: localeHint,
      params: {},
    };
  }
  return null;
}

/** Step 2: the path equals a static localized template of some route. */
function matchStaticLocalized<TLocale extends string>(
  context: RouteContext<TLocale>,
  candidatePath: string,
  searchLocales: readonly TLocale[],
): CanonicalMatch<TLocale> | null {
  for (const searchLocale of searchLocales) {
    for (const routeKey of context.routeKeys) {
      const template = getTemplateForLocale(context, routeKey, searchLocale);
      if (template === undefined) {
        continue;
      }
      const info = templateInfo(context, template);
      if (!info.dynamic && info.normalized === candidatePath) {
        return {
          routeKey,
          canonicalPath: normalizePath(routeKey),
          locale: searchLocale,
          params: {},
        };
      }
    }
  }
  return null;
}

/** The first route (in `pathnames` order) whose dynamic template, picked by `templateOf`, matches. */
function matchDynamicTemplate<TLocale extends string>(
  context: RouteContext<TLocale>,
  concrete: ConcretePath,
  locale: TLocale | undefined,
  templateOf: (routeKey: string) => string | undefined,
): CanonicalMatch<TLocale> | null {
  for (const routeKey of context.routeKeys) {
    const template = templateOf(routeKey);
    if (template === undefined || !templateInfo(context, template).dynamic) {
      continue;
    }
    const params = matchPattern(context, template, concrete);
    if (params !== null) {
      return {
        routeKey,
        canonicalPath: interpolatePattern(templateInfo(context, routeKey), params),
        locale,
        params,
      };
    }
  }
  return null;
}

/**
 * Step 3: the path matches a dynamic canonical route key such as `/users/[id]`; step 4: it
 * matches a dynamic localized template such as `/benutzer/[id]`.
 */
function matchDynamic<TLocale extends string>(
  context: RouteContext<TLocale>,
  candidatePath: string,
  localeHint: TLocale | undefined,
  searchLocales: readonly TLocale[],
): CanonicalMatch<TLocale> | null {
  const normalized = normalizePath(candidatePath);
  const concrete: ConcretePath = { ...compilePath(normalized), normalized };
  let found = matchDynamicTemplate(context, concrete, localeHint, (routeKey) => routeKey);
  for (const searchLocale of searchLocales) {
    found ??= matchDynamicTemplate(context, concrete, searchLocale, (routeKey) =>
      getTemplateForLocale(context, routeKey, searchLocale),
    );
  }
  return found;
}

/**
 * Resolves a (possibly localized) path to its route. Tries, in order: static canonical,
 * static localized, dynamic canonical, dynamic localized. Without a `localeHint` the default
 * locale is searched first.
 */
function findCanonicalFromLocalized<TLocale extends string>(
  context: RouteContext<TLocale>,
  candidatePath: string,
  localeHint?: TLocale,
): CanonicalMatch<TLocale> | null {
  const searchLocales: readonly TLocale[] =
    localeHint === undefined
      ? [
          context.defaultLocale,
          ...context.locales.filter((candidate) => candidate !== context.defaultLocale),
        ]
      : [localeHint];

  return (
    matchStaticCanonical(context, candidatePath, localeHint) ??
    matchStaticLocalized(context, candidatePath, searchLocales) ??
    matchDynamic(context, candidatePath, localeHint, searchLocales)
  );
}

function applyPrefix<TLocale extends string>(
  context: RouteContext<TLocale>,
  path: string,
  locale: TLocale,
): string {
  const normalized = normalizePath(path);
  const prefixed =
    context.prefixMode === "never" ||
    (context.prefixMode === "as-needed" && locale === context.defaultLocale)
      ? normalized
      : `/${locale}${normalized === "/" ? "" : normalized}`;
  return context.trailingSlash && prefixed !== "/" ? `${prefixed}/` : prefixed;
}

function withLocale<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
  locale: TLocale,
  params?: RouteParamValues,
): string {
  const head = pathname.replaceAll(CONTROL_CHARS_RE, "").trimStart();
  if (head.startsWith("#") || head.startsWith("?")) {
    return pathname;
  }
  const { path, suffix } = splitPathSuffix(pathname);
  const { prefixLocale, strippedPath } = stripLocalePrefix(context, normalizePath(path));
  const resolved = findCanonicalFromLocalized(context, strippedPath, prefixLocale);

  let targetTemplate = resolved ? resolved.routeKey : strippedPath;
  if (resolved) {
    const localizedTemplate = getTemplateForLocale(context, resolved.routeKey, locale);
    if (localizedTemplate !== undefined) {
      targetTemplate = localizedTemplate;
    }
  }

  // An unresolved path is request input: compile it without caching it on the table.
  const concrete = interpolatePattern(
    resolved ? templateInfo(context, targetTemplate) : compilePath(targetTemplate),
    resolved?.params ?? {},
    params ?? {},
  );
  return `${applyPrefix(context, concrete, locale)}${suffix}`;
}

function withoutLocale<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
): string {
  const { path, suffix } = splitPathSuffix(pathname);
  const { prefixLocale, strippedPath } = stripLocalePrefix(context, normalizePath(path));
  const resolved = findCanonicalFromLocalized(context, strippedPath, prefixLocale);
  return `${resolved ? resolved.canonicalPath : strippedPath}${suffix}`;
}

/** Whether `locale`'s pathname for `routeKey` is its own: no other locale uses the same one. */
function isOwnPathname<TLocale extends string>(
  context: RouteContext<TLocale>,
  routeKey: string,
  locale: TLocale,
): boolean {
  const entry = context.pathnames[routeKey];
  const own = typeof entry === "object" ? entry[locale] : undefined;
  if (typeof entry !== "object" || own === undefined) return false;
  const { normalized } = templateInfo(context, own);
  return context.locales.every((other) => {
    const template = other === locale ? undefined : entry[other];
    return template === undefined || templateInfo(context, template).normalized !== normalized;
  });
}

function matchRoute<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
): LocalizedRouteMatch<TLocale> {
  const { path } = splitPathSuffix(pathname);
  const { prefixLocale, strippedPath } = stripLocalePrefix(context, normalizePath(path));
  const resolved = findCanonicalFromLocalized(context, strippedPath, prefixLocale);
  const locale = prefixLocale ?? resolved?.locale ?? context.defaultLocale;
  let localeSource: LocalizedRouteMatch["localeSource"] = "none";
  if (prefixLocale !== undefined) localeSource = "prefix";
  else if (resolved?.locale !== undefined && isOwnPathname(context, resolved.routeKey, locale)) {
    localeSource = "pathname";
  }
  return {
    locale,
    pathname: resolved ? resolved.canonicalPath : strippedPath,
    routeKey: resolved ? resolved.routeKey : strippedPath,
    params: resolved ? resolved.params : {},
    localeSource,
  };
}

function getAvailableLocales<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
): TLocale[] {
  const { path } = splitPathSuffix(pathname);
  const { prefixLocale, strippedPath } = stripLocalePrefix(context, normalizePath(path));
  const resolved = findCanonicalFromLocalized(context, strippedPath, prefixLocale);
  const entry = context.pathnames[resolved ? resolved.routeKey : strippedPath];
  if (entry === undefined || typeof entry === "string") {
    return [...context.locales];
  }
  return context.locales.filter((locale) => entry[locale] !== undefined);
}

/**
 * Defines typed localized route mappings and path helpers (`withLocale`,
 * `withoutLocale`, `build`, `match`, `getAvailableLocales`).
 *
 * @param config - Locales, default locale, prefix mode and optional per-locale pathnames.
 * @returns Route helpers bound to `config`.
 * @example
 * ```ts
 * const routes = defineLocalizedRoutes({
 *   locales: ["en", "de"],
 *   defaultLocale: "en",
 *   prefixMode: "as-needed",
 *   pathnames: { "/about": { en: "/about", de: "/ueber-uns" } },
 * });
 * routes.withLocale("/about", "de"); // "/de/ueber-uns"
 * routes.match("/de/ueber-uns"); // { locale: "de", pathname: "/about", routeKey: "/about", params: {} }
 * ```
 */
export function defineLocalizedRoutes<
  const TLocale extends string,
  const TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
>(config: DefineLocalizedRoutesConfig<TLocale, TPathnames>): LocalizedRoutes<TLocale, TPathnames> {
  const locales = [...config.locales];
  const { defaultLocale, prefixMode } = config;
  const trailingSlash = config.trailingSlash === true;
  const routeEntries: Readonly<Record<string, PathnameEntry<TLocale>>> = config.pathnames ?? {};
  // @ts-expect-error Preserving caller's TPathnames literal shape when config.pathnames is omitted
  const pathnames: TPathnames = routeEntries;

  const context: RouteContext<TLocale> = {
    locales,
    defaultLocale,
    prefixMode,
    trailingSlash,
    pathnames: routeEntries,
    routeKeys: Object.keys(routeEntries),
    localesByLowerCase: new Map(locales.map((locale) => [locale.toLowerCase(), locale])),
    templates: new Map(),
  };

  const unsafe = (pathname: string, locale: TLocale, params?: RouteParamValues): string =>
    withLocale(context, pathname, locale, params);
  const build: LocalizeFn<TLocale, RouteKey<TPathnames>> = Object.assign(
    (pathname: string, locale: TLocale, params?: RouteParamValues) =>
      unsafe(pathname, locale, params),
    { unsafe },
  );

  return {
    locales,
    defaultLocale,
    prefixMode,
    trailingSlash,
    pathnames,
    withLocale: build,
    withoutLocale: (pathname) => withoutLocale(context, pathname),
    build,
    match: (pathname) => matchRoute(context, pathname),
    getAvailableLocales: (pathname) => getAvailableLocales(context, pathname),
  };
}
