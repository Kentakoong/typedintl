import { decodeUnreserved } from "./path-locale.js";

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
  /** Canonical (unlocalized, unprefixed) pathname with params filled in; never protocol-relative. */
  pathname: string;
  /** Matching key from `pathnames`, or the stripped path when no route is configured. */
  routeKey: string;
  /** Dynamic segment values extracted from the URL, as written there (still percent-encoded). */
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
   * Always a path on this site, whatever the input (an absolute URL or `//host` is read as a
   * path), so it is safe to redirect to. For a link that may point elsewhere, use `localizeHref`.
   *
   * @param pathname - Canonical, localized or concrete pathname.
   * @param locale - Target locale.
   * @param params - Values for dynamic segments. Without them, a pathname that matches no route is
   * used as written: a request path like `/a/:x` or `/a/[x]` is a path, not a template.
   * @returns The localized pathname, percent-encoded (see {@link LocalizeFn}).
   * @throws {Error} When `params` is given and a dynamic segment has no value.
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
   * @returns The localized, prefixed pathname, percent-encoded: a non-ASCII pathname comes out as
   * the URL browsers send (`/th/%E0%B9%80...` for `/th/เกี่ยวกับ`), safe in a `Location` header, a
   * sitemap or `hreflang`. `match` and `withoutLocale` accept it encoded or raw. The `?query#hash`
   * suffix is kept with control characters stripped and quotes, `<`, `>`, `` ` ``, `{`, `}`, spaces
   * and non-ASCII percent-encoded (`&`, `=` and `%XX` stay); a `?`/`#`-only input gets only that.
   * @throws {Error} When `params` is given and a dynamic segment has no value.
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
   * An href for a link: an outside link, one that starts with `http://`, `https://`, `mailto:` or
   * `tel:` as given, is returned as it is; any other href is localized as `withLocale.unsafe`
   * does (a script scheme such as `javascript:`, or `//host`, becomes a path). For a link list
   * that mixes the site's pages and other sites. Its output can be another site, so never
   * redirect to it with a visitor's input: use `withLocale.unsafe` for that.
   *
   * @param href - A pathname, or an outside link.
   * @param locale - Target locale.
   * @param params - Values for dynamic segments, as `withLocale.unsafe` takes them.
   * @returns The outside link, or the localized pathname.
   * @example
   * ```ts
   * routes.localizeHref("https://docs.example.com", "th"); // "https://docs.example.com"
   * routes.localizeHref("/courses", "th"); // "/th/courses"
   * ```
   */
  localizeHref(this: void, href: string, locale: TLocale, params?: RouteParamValues): string;
  /**
   * Convert a localized pathname back to its canonical form, keeping any `?query` or `#hash`.
   * Pathnames compare decoded, so a percent-encoded `usePathname()` resolves like the raw one. An
   * absolute `http(s)` URL keeps its origin (`https://x.test/th/c?a` → `https://x.test/c?a`), so the
   * result can be another site: send a redirect to `withLocale(...)` (always a path on this site),
   * never to `withoutLocale` of a URL a visitor gave. Only an input that starts with `http://` or
   * `https://` itself is a URL. An empty href, or a `?query` or `#hash` alone, is returned as it is.
   *
   * @param pathname - Localized pathname or `http(s)` URL, with or without locale prefix.
   * @returns The canonical pathname (never protocol-relative; no trailing slash, as route keys are
   * written), or the URL with it. A pathname that is no route comes back normalized (repeated
   * slashes collapsed), in the encoding it was given in.
   */
  withoutLocale(pathname: string): string;
  /**
   * Match a URL pathname against the route table. Every pathname matches: an unknown one is its own
   * canonical pathname. Check `localeSource` to tell whether the URL named the locale (in
   * `"always"` mode a URL without a prefix is not a page URL). Percent-encoded and raw pathnames
   * match alike (`/de/%C3%BCber-uns` and `/de/über-uns`).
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

/**
 * Leading slashes, backslashes (browsers treat `\` as `/`) and whitespace: collapsing them keeps a
 * path from turning protocol-relative (`//evil.com`, ` /\evil.com`). Anchored, so linear.
 */
const LEADING_RE = /^[\s/\\]+/u;
const SPACE_RE = /\s/u;

/** A run of slashes inside a path: one empty segment or more. */
const REPEATED_SLASHES_RE = /\/{2,}/gu;

/**
 * `/` and the path without control characters, leading slashes, backslashes and whitespace,
 * trailing slashes and whitespace, and with each run of slashes inside it collapsed to one (as the
 * server's locale redirect does). Never protocol-relative, and idempotent.
 */
function normalizePath(path: string): string {
  const stripped = path
    .replaceAll(CONTROL_CHARS_RE, "")
    .replace(LEADING_RE, "")
    .replaceAll(REPEATED_SLASHES_RE, "/");
  // A loop, not a `[\s/]+$` regex, which backtracks quadratically on long runs.
  let end = stripped.length;
  while (end > 0) {
    const char = stripped.charAt(end - 1);
    if (char !== "/" && !SPACE_RE.test(char)) break;
    end--;
  }
  return `/${stripped.slice(0, end)}`;
}

/**
 * What a segment is compared as: its percent-escapes decoded (a malformed escape leaves the segment
 * as written), so `%C3%BCber` and `über` match. `%` and `/` are escaped again, so a decoded `%2F`
 * stays one segment.
 */
function segmentKey(segment: string): string {
  if (!segment.includes("%")) return segment;
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return segment;
  }
  return decoded.replaceAll("%", "%25").replaceAll("/", "%2F");
}

/**
 * Characters a URL path cannot carry as written: space, `"`, `<`, `>`, `` ` ``, `{`, `}` and
 * everything outside printable ASCII. Existing `%XX` escapes are left alone.
 */
const UNENCODED_RE = /[^!-~]|["<>`{}]/gu;

/**
 * Percent-encodes what a browser would encode in a path (UTF-8, uppercase hex). A lone surrogate
 * becomes U+FFFD first, as the URL parser writes it. Idempotent.
 */
function encodePath(path: string): string {
  return path.toWellFormed().replaceAll(UNENCODED_RE, (char) => encodeURIComponent(char));
}

/**
 * The `?query#hash` suffix as a URL can carry it: control characters stripped, then encoded as a
 * path is ({@link encodePath}), plus `'` (which `encodeURIComponent` leaves as written). `?`, `#`,
 * `&`, `=` and existing `%XX` escapes are kept, so a well-formed suffix comes out unchanged.
 */
const encodeSuffix = (suffix: string): string =>
  encodePath(suffix.replaceAll(CONTROL_CHARS_RE, "")).replaceAll("'", "%27");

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
  /** {@link segmentKey} of each segment. */
  readonly keys: readonly string[];
  /** The keys joined: the path as static paths are compared. */
  readonly key: string;
  /** The dynamic-segment token of each segment, or `null` for a static one. */
  readonly tokens: readonly (ParamToken | null)[];
  /** Whether any segment is dynamic. */
  readonly dynamic: boolean;
}

function compilePath(path: string): PathInfo {
  const normalized = normalizePath(path);
  const segments = normalized === "/" ? [] : normalized.slice(1).split("/");
  const keys = segments.map((segment) => segmentKey(segment));
  const tokens = segments.map((segment) => parseParamToken(segment));
  return {
    normalized,
    segments,
    keys,
    key: `/${keys.join("/")}`,
    tokens,
    dynamic: tokens.some(Boolean),
  };
}

/**
 * Matches a request path against a dynamic route template: static segments compare decoded, each
 * `[param]` takes one non-empty segment as written, a catch-all (last only) takes the rest.
 */
function matchPattern(template: PathInfo, concrete: PathInfo): Record<string, string> | null {
  const { tokens, keys } = template;
  const params: Record<string, string> = {};
  for (const [i, token] of tokens.entries()) {
    if (token === null) {
      if (concrete.keys[i] !== keys[i]) return null;
    } else if (token.catchAll) {
      const rest = concrete.segments.slice(i);
      if (i !== tokens.length - 1 || (rest.length === 0 && !token.optional)) return null;
      if (rest.length > 0) params[token.name] = rest.join("/");
      return params;
    } else {
      const value = concrete.segments[i];
      if (value === undefined || value.length === 0) return null;
      params[token.name] = value;
    }
  }
  return tokens.length === concrete.segments.length ? params : null;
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
 * properties only. With `explicit` given, a missing value throws; without it, the segment stays as
 * written.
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

/**
 * One kind of template (the route keys, or one locale's pathnames), compiled per route and indexed:
 * static ones by {@link PathInfo.key}, dynamic ones by their first segment's key (or in `params`
 * when it is a param). Route indexes, ascending: `pathnames` order.
 */
interface TemplateIndex {
  readonly infos: readonly (PathInfo | undefined)[];
  readonly byKey: Map<string, number[]>;
  readonly byFirst: Map<string, number[]>;
  readonly params: number[];
}

const pushTo = (map: Map<string, number[]>, key: string, route: number): void => {
  const routes = map.get(key);
  if (routes) routes.push(route);
  else map.set(key, [route]);
};

function indexTemplates(
  templates: readonly (string | undefined)[],
  compile: (template: string) => PathInfo,
): TemplateIndex {
  const index: TemplateIndex = { infos: [], byKey: new Map(), byFirst: new Map(), params: [] };
  const infos = templates.map((template, route) => {
    const info = template === undefined ? undefined : compile(template);
    const first = info?.tokens[0] === null ? info.keys[0] : undefined;
    if (info && !info.dynamic) pushTo(index.byKey, info.key, route);
    else if (info && first !== undefined) pushTo(index.byFirst, first, route);
    else if (info) index.params.push(route);
    return info;
  });
  return { ...index, infos };
}

/** Immutable data shared by the route helpers built in {@link defineLocalizedRoutes}. */
interface RouteContext<TLocale extends string> {
  readonly locales: readonly TLocale[];
  readonly defaultLocale: TLocale;
  readonly prefixMode: PrefixMode;
  readonly trailingSlash: boolean;
  readonly pathnames: Readonly<Record<string, PathnameEntry<TLocale>>>;
  readonly routeKeys: readonly string[];
  /** Index of each route key in `routeKeys`. */
  readonly routeIndexes: ReadonlyMap<string, number>;
  /** Lower-cased locale to configured locale, for case-insensitive prefix matching. */
  readonly localesByLowerCase: ReadonlyMap<string, TLocale>;
  /** Index of each locale in `locales`. */
  readonly localeIndexes: ReadonlyMap<string, number>;
  /** Locale indexes searched without a locale hint: the default locale first. */
  readonly searchOrder: readonly number[];
  /** The route keys. */
  readonly keys: TemplateIndex;
  /** Each locale's pathnames, by locale index. */
  readonly localized: readonly TemplateIndex[];
}

/** A URL path resolved back to its route. */
interface CanonicalMatch<TLocale extends string> {
  /** Index of the route. */
  route: number;
  canonicalPath: string;
  locale: TLocale | undefined;
  params: Record<string, string>;
}

/** The locale's pathname for `entry`, if it has one (own properties only). */
function pathnameOf(entry: PathnameEntry | undefined, locale: string): string | undefined {
  if (typeof entry === "string") return entry;
  const value: unknown = entry && Object.hasOwn(entry, locale) ? entry[locale] : undefined;
  return typeof value === "string" ? value : undefined;
}

/** Compiles every template of the table once, and indexes them by how they are looked up. */
function buildContext<TLocale extends string>(
  config: Pick<RouteContext<TLocale>, "locales" | "defaultLocale" | "prefixMode" | "trailingSlash">,
  pathnames: Readonly<Record<string, PathnameEntry<TLocale>>>,
): RouteContext<TLocale> {
  const { locales, defaultLocale } = config;
  const routeKeys = Object.keys(pathnames);
  const compiled = new Map<string, PathInfo>();
  const compile = (template: string): PathInfo => {
    const info = compiled.get(template) ?? compilePath(template);
    compiled.set(template, info);
    return info;
  };
  const localeIndexes = new Map(locales.map((locale, index) => [locale, index]));
  const order = locales.map((_, index) => index);
  return {
    ...config,
    pathnames,
    routeKeys,
    routeIndexes: new Map(routeKeys.map((routeKey, index) => [routeKey, index])),
    localesByLowerCase: new Map(locales.map((locale) => [locale.toLowerCase(), locale])),
    localeIndexes,
    searchOrder: [
      ...order.filter((index) => locales[index] === defaultLocale),
      ...order.filter((index) => locales[index] !== defaultLocale),
    ],
    keys: indexTemplates(routeKeys, compile),
    localized: locales.map((locale) =>
      indexTemplates(
        routeKeys.map((routeKey) => pathnameOf(pathnames[routeKey], locale)),
        compile,
      ),
    ),
  };
}

/**
 * Splits a leading locale segment off `normalizedPath` (never in `"never"` mode), compared with
 * escapes of unreserved characters decoded and ignoring case (`/%65n` and `/EN` are `en`; only
 * unreserved escapes, so no other character can lower-case into a locale). The rest is normalized again, so `/en//evil.com`
 * strips to `/evil.com`, never a protocol-relative path.
 */
function stripLocalePrefix<TLocale extends string>(
  context: RouteContext<TLocale>,
  normalizedPath: string,
): { prefixLocale: TLocale | undefined; strippedPath: string } {
  const end = normalizedPath.indexOf("/", 1);
  const matched =
    context.prefixMode === "never"
      ? undefined
      : context.localesByLowerCase.get(
          decodeUnreserved(normalizedPath.slice(1, end === -1 ? undefined : end)).toLowerCase(),
        );
  if (matched === undefined) return { prefixLocale: undefined, strippedPath: normalizedPath };
  return {
    prefixLocale: matched,
    strippedPath: end === -1 ? "/" : normalizePath(normalizedPath.slice(end)),
  };
}

/** The first route (in `pathnames` order) of `index` whose dynamic template matches. */
function matchDynamic(
  index: TemplateIndex | undefined,
  concrete: PathInfo,
): { route: number; params: Record<string, string> } | null {
  const first = concrete.keys[0];
  const bucket = (first === undefined ? undefined : index?.byFirst.get(first)) ?? [];
  const paramFirst = index?.params ?? [];
  for (let fromBucket = 0, fromParams = 0; ;) {
    const nextBucket = bucket[fromBucket] ?? Infinity;
    const nextParams = paramFirst[fromParams] ?? Infinity;
    if (nextBucket === nextParams) return null;
    const route = Math.min(nextBucket, nextParams);
    if (route === nextBucket) fromBucket++;
    else fromParams++;
    const info = index?.infos[route];
    const params = info ? matchPattern(info, concrete) : null;
    if (params) return { route, params };
  }
}

/**
 * Resolves a normalized (possibly localized) path to its route. A route key itself (without a
 * locale prefix) resolves to that route. Otherwise tries, in order: static route keys (with a
 * locale prefix, only where they are that locale's pathname too), static localized pathnames,
 * dynamic route keys, dynamic localized pathnames, each in `pathnames` order; without a
 * `localeHint` the default locale is searched first. Every step is an index lookup.
 */
function findCanonical<TLocale extends string>(
  context: RouteContext<TLocale>,
  candidatePath: string,
  localeHint?: TLocale,
): CanonicalMatch<TLocale> | null {
  const { keys, localized, locales } = context;
  const own = localeHint === undefined ? context.routeIndexes.get(candidatePath) : undefined;
  if (own !== undefined) {
    return { route: own, canonicalPath: candidatePath, locale: undefined, params: {} };
  }
  const hint = localeHint === undefined ? undefined : context.localeIndexes.get(localeHint);
  const searchOrder = hint === undefined ? context.searchOrder : [hint];
  const concrete = compilePath(candidatePath);
  /** A static match keeps the key as written; a dynamic one fills in the params. */
  const matchOf = (route: number, locale: TLocale | undefined, params?: Record<string, string>) => {
    const info = keys.infos[route];
    const canonicalPath =
      info && params ? normalizePath(interpolatePattern(info, params)) : (info?.normalized ?? "/");
    return { route, canonicalPath, locale, params: params ?? {} };
  };

  const staticKey = keys.byKey
    .get(concrete.key)
    ?.find((route) => hint === undefined || localized[hint]?.infos[route]?.key === concrete.key);
  if (staticKey !== undefined) return matchOf(staticKey, localeHint);
  for (const localeIndex of searchOrder) {
    const route = localized[localeIndex]?.byKey.get(concrete.key)?.[0];
    if (route !== undefined) return matchOf(route, locales[localeIndex]);
  }
  const byKey = matchDynamic(keys, concrete);
  if (byKey) return matchOf(byKey.route, localeHint, byKey.params);
  for (const localeIndex of searchOrder) {
    const byPathname = matchDynamic(localized[localeIndex], concrete);
    if (byPathname) return matchOf(byPathname.route, locales[localeIndex], byPathname.params);
  }
  return null;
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

/** Splits off the suffix and the locale prefix, and resolves the rest to its route. */
function resolvePath<TLocale extends string>(context: RouteContext<TLocale>, pathname: string) {
  const { path, suffix } = splitPathSuffix(pathname);
  const { prefixLocale, strippedPath } = stripLocalePrefix(context, normalizePath(path));
  const resolved = findCanonical(context, strippedPath, prefixLocale);
  return { suffix, prefixLocale, strippedPath, resolved };
}

function withLocale<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
  locale: TLocale,
  params?: RouteParamValues,
): string {
  const head = pathname.replaceAll(CONTROL_CHARS_RE, "").trimStart();
  if (head.startsWith("#") || head.startsWith("?")) {
    return encodeSuffix(head);
  }
  const { suffix, strippedPath, resolved } = resolvePath(context, pathname);
  let concrete: string;
  if (resolved) {
    const localeIndex = context.localeIndexes.get(locale);
    const target =
      (localeIndex === undefined
        ? undefined
        : context.localized[localeIndex]?.infos[resolved.route]) ??
      context.keys.infos[resolved.route];
    concrete = target ? interpolatePattern(target, resolved.params, params) : strippedPath;
  } else {
    // Not a route: a request path is taken literally. Only a caller's `params` make it a template.
    concrete =
      params === undefined
        ? strippedPath
        : interpolatePattern(compilePath(strippedPath), {}, params);
  }
  return `${encodePath(applyPrefix(context, concrete, locale))}${encodeSuffix(suffix)}`;
}

/**
 * An absolute `http:` or `https:` URL: the only scheme `withoutLocale` reads as a URL. Tested on the
 * input as given, so a scheme a browser would read through a control character (`ht\ttps:`) is a
 * path here.
 */
const HTTP_URL_RE = /^https?:\/\//iu;
/** An outside link `localizeHref` leaves as it is: `http(s)://`, `mailto:` or `tel:`, as given. */
const OUTSIDE_LINK_RE = /^(?:https?:\/\/|mailto:|tel:)/iu;

function withoutLocale<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
): string {
  const head = pathname.replaceAll(CONTROL_CHARS_RE, "").trimStart();
  // An empty href (this page) and a `?query` or `#hash` alone stay relative to the page.
  if (/^(?:[?#]|$)/u.test(head)) return head;
  if (HTTP_URL_RE.test(pathname)) {
    try {
      const url = new URL(pathname);
      return `${url.origin}${withoutLocale(context, `${url.pathname}${url.search}${url.hash}`)}`;
    } catch {
      // Not a URL after all (`http://[`): read it as a path.
    }
  }
  const { suffix, strippedPath, resolved } = resolvePath(context, pathname);
  return `${resolved ? resolved.canonicalPath : strippedPath}${suffix}`;
}

/** Whether `locale`'s pathname for `route` is its own: no other locale uses the same one. */
function isOwnPathname<TLocale extends string>(
  context: RouteContext<TLocale>,
  route: number,
  locale: TLocale,
): boolean {
  const entry = context.pathnames[context.routeKeys[route] ?? ""];
  const localeIndex = context.localeIndexes.get(locale);
  const templates = context.localized.map((index) => index.infos[route]);
  const own = localeIndex === undefined ? undefined : templates[localeIndex];
  if (typeof entry !== "object" || own === undefined) return false;
  return templates.every(
    (template, index) =>
      index === localeIndex || template === undefined || template.key !== own.key,
  );
}

function matchRoute<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
): LocalizedRouteMatch<TLocale> {
  const { prefixLocale, strippedPath, resolved } = resolvePath(context, pathname);
  const locale = prefixLocale ?? resolved?.locale ?? context.defaultLocale;
  let localeSource: LocalizedRouteMatch["localeSource"] = "none";
  if (prefixLocale !== undefined) localeSource = "prefix";
  else if (resolved?.locale !== undefined && isOwnPathname(context, resolved.route, locale)) {
    localeSource = "pathname";
  }
  return {
    locale,
    pathname: resolved ? resolved.canonicalPath : strippedPath,
    routeKey: resolved ? (context.routeKeys[resolved.route] ?? strippedPath) : strippedPath,
    params: resolved ? resolved.params : {},
    localeSource,
  };
}

function getAvailableLocales<TLocale extends string>(
  context: RouteContext<TLocale>,
  pathname: string,
): TLocale[] {
  const { strippedPath, resolved } = resolvePath(context, pathname);
  const routeKey = resolved ? context.routeKeys[resolved.route] : strippedPath;
  const entry =
    routeKey !== undefined && Object.hasOwn(context.pathnames, routeKey)
      ? context.pathnames[routeKey]
      : undefined;
  if (entry === undefined || typeof entry === "string") {
    return [...context.locales];
  }
  return context.locales.filter((locale) => pathnameOf(entry, locale) !== undefined);
}

/**
 * Defines typed localized route mappings and path helpers (`withLocale`,
 * `withoutLocale`, `build`, `match`, `getAvailableLocales`).
 *
 * Every template is compiled and indexed here, once: resolving a path costs a few map lookups
 * whatever the size of the table.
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

  const context = buildContext({ locales, defaultLocale, prefixMode, trailingSlash }, routeEntries);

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
    localizeHref: (href, locale, params) =>
      OUTSIDE_LINK_RE.test(href) ? href : unsafe(href, locale, params),
    build,
    match: (pathname) => matchRoute(context, pathname),
    getAvailableLocales: (pathname) => getAvailableLocales(context, pathname),
  };
}
