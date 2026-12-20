/**
 * Reference route helpers: the oracle for `routes-differential.test.ts`. The same rules as
 * `src/seo/routes.ts`, written as plain linear scans over the route table with nothing compiled or
 * indexed ahead of time, so the indexed implementation can be checked against it. Change it only
 * when the rules change, together with the source.
 */
import type {
  DefineLocalizedRoutesConfig,
  LocalizedRouteMatch,
  PathnameEntry,
  RouteParamValues,
} from "../../src/seo/index.js";

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/gu;

function normalizePath(path: string): string {
  let rest = path.replaceAll(CONTROL_CHARS_RE, "");
  while (rest.length > 0 && /^[\s/\\]$/u.test(rest.charAt(0))) rest = rest.slice(1);
  while (rest.length > 0 && /^[\s/]$/u.test(rest.at(-1) ?? "")) rest = rest.slice(0, -1);
  while (rest.includes("//")) rest = rest.replace("//", "/");
  return `/${rest}`;
}

function segmentsOf(path: string): string[] {
  const normalized = normalizePath(path);
  return normalized === "/" ? [] : normalized.slice(1).split("/");
}

/** A segment as compared: decoded when it decodes, with `%` and `/` escaped again. */
function keyOf(segment: string): string {
  try {
    return segment.includes("%")
      ? decodeURIComponent(segment).replaceAll("%", "%25").replaceAll("/", "%2F")
      : segment;
  } catch {
    return segment;
  }
}

const sameStaticPath = (left: string, right: string): boolean => {
  const a = segmentsOf(left).map((segment) => keyOf(segment));
  const b = segmentsOf(right).map((segment) => keyOf(segment));
  return a.length === b.length && a.every((key, index) => key === b[index]);
};

function encodePath(path: string): string {
  let out = "";
  for (const char of path) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff) out += "%EF%BF%BD";
    else if (code <= 0x20 || code >= 0x7f || '"<>`{}'.includes(char)) {
      out += encodeURIComponent(char);
    } else out += char;
  }
  return out;
}

function encodeSuffix(suffix: string): string {
  let out = "";
  for (const char of suffix) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) continue;
    if (code >= 0xd800 && code <= 0xdfff) out += "%EF%BF%BD";
    else if (char === "'") out += "%27";
    else if (code === 0x20 || code > 0x7f || '"<>`{}'.includes(char)) {
      out += encodeURIComponent(char);
    } else out += char;
  }
  return out;
}

interface Token {
  name: string;
  catchAll: boolean;
  optional: boolean;
}

function tokenOf(segment: string): Token | null {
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

const isDynamic = (template: string): boolean =>
  segmentsOf(template).some((segment) => tokenOf(segment) !== null);

function matchTemplate(template: string, path: string): Record<string, string> | null {
  const pattern = segmentsOf(template);
  const actual = segmentsOf(path);
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const segment = pattern[i] ?? "";
    const token = tokenOf(segment);
    if (token?.catchAll === true) {
      const rest = actual.slice(i);
      if (i !== pattern.length - 1 || (rest.length === 0 && !token.optional)) return null;
      if (rest.length > 0) params[token.name] = rest.join("/");
      return params;
    }
    const value = actual[i];
    if (value === undefined) return null;
    if (token) {
      if (value === "") return null;
      params[token.name] = value;
    } else if (keyOf(value) !== keyOf(segment)) return null;
  }
  return pattern.length === actual.length ? params : null;
}

const own = (params: RouteParamValues | undefined, name: string): string | undefined => {
  const value: unknown = params && Object.hasOwn(params, name) ? params[name] : undefined;
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
};

function interpolate(
  template: string,
  params: Record<string, string>,
  explicit?: RouteParamValues,
): string {
  const out: string[] = [];
  for (const segment of segmentsOf(template)) {
    const token = tokenOf(segment);
    const given = token ? own(explicit, token.name) : undefined;
    const extracted = token ? own(params, token.name) : undefined;
    if (token && given !== undefined) {
      const parts = token.catchAll ? given.split("/") : [given];
      for (const part of parts) {
        if (part === "." || part === "..") {
          throw new Error(
            `[typedintl] Route param "${token.name}" must not contain "." or ".." path segments`,
          );
        }
      }
      out.push(parts.map((part) => encodeURIComponent(part)).join("/"));
    } else if (token && extracted !== undefined) out.push(extracted);
    else if (token?.optional === true) continue;
    else if (token && explicit !== undefined) {
      throw new Error(
        `[typedintl] Missing route param "${token.name}" for pattern "${normalizePath(template)}"`,
      );
    } else out.push(segment);
  }
  return `/${out.join("/")}`;
}

interface Found {
  routeKey: string;
  canonicalPath: string;
  locale: string | undefined;
  params: Record<string, string>;
}

/** Reference implementation of `defineLocalizedRoutes`, with the same helpers. */
export function defineLocalizedRoutes<TLocale extends string>(
  config: DefineLocalizedRoutesConfig<TLocale>,
) {
  const { locales, defaultLocale, prefixMode } = config;
  const trailingSlash = config.trailingSlash === true;
  const pathnames: Readonly<Record<string, PathnameEntry<TLocale>>> = config.pathnames ?? {};
  const routeKeys = Object.keys(pathnames);

  const templateOf = (routeKey: string, locale: string): string | undefined => {
    const entry = pathnames[routeKey];
    if (typeof entry === "string") return entry;
    const value: unknown = Object.entries(entry ?? {}).find(([name]) => name === locale)?.[1];
    return typeof value === "string" ? value : undefined;
  };

  const strip = (path: string): { prefix: TLocale | undefined; stripped: string } => {
    const normalized = normalizePath(path);
    const [first, ...rest] = segmentsOf(normalized);
    const prefix =
      prefixMode === "never" || first === undefined
        ? undefined
        : locales.find((locale) => locale.toLowerCase() === keyOf(first).toLowerCase());
    return prefix === undefined
      ? { prefix, stripped: normalized }
      : { prefix, stripped: normalizePath(`/${rest.join("/")}`) };
  };

  const find = (path: string, hint: TLocale | undefined): Found | null => {
    if (hint === undefined && Object.hasOwn(pathnames, path)) {
      return { routeKey: path, canonicalPath: path, locale: undefined, params: {} };
    }
    for (const routeKey of routeKeys) {
      const hinted = hint === undefined ? routeKey : templateOf(routeKey, hint);
      if (
        !isDynamic(routeKey) &&
        sameStaticPath(routeKey, path) &&
        hinted !== undefined &&
        sameStaticPath(hinted, path)
      ) {
        return { routeKey, canonicalPath: normalizePath(routeKey), locale: hint, params: {} };
      }
    }
    const search =
      hint === undefined
        ? [defaultLocale, ...locales.filter((locale) => locale !== defaultLocale)]
        : [hint];
    for (const locale of search) {
      for (const routeKey of routeKeys) {
        const template = templateOf(routeKey, locale);
        if (template !== undefined && !isDynamic(template) && sameStaticPath(template, path)) {
          return { routeKey, canonicalPath: normalizePath(routeKey), locale, params: {} };
        }
      }
    }
    const dynamicMatch = (template: string | undefined, routeKey: string, locale?: string) => {
      const params =
        template !== undefined && isDynamic(template) ? matchTemplate(template, path) : null;
      return params
        ? { routeKey, canonicalPath: normalizePath(interpolate(routeKey, params)), locale, params }
        : null;
    };
    for (const routeKey of routeKeys) {
      const found = dynamicMatch(routeKey, routeKey, hint);
      if (found) return found;
    }
    for (const locale of search) {
      for (const routeKey of routeKeys) {
        const found = dynamicMatch(templateOf(routeKey, locale), routeKey, locale);
        if (found) return found;
      }
    }
    return null;
  };

  const resolve = (pathname: string) => {
    const cut = pathname.search(/[?#]/u);
    const path = cut === -1 ? pathname : pathname.slice(0, cut);
    const suffix = cut === -1 ? "" : pathname.slice(cut);
    const { prefix, stripped } = strip(path);
    return { suffix, prefix, stripped, found: find(stripped, prefix) };
  };

  const applyPrefix = (path: string, locale: TLocale): string => {
    const normalized = normalizePath(path);
    const bare = prefixMode === "never" || (prefixMode === "as-needed" && locale === defaultLocale);
    const prefixed = bare ? normalized : `/${locale}${normalized === "/" ? "" : normalized}`;
    return trailingSlash && prefixed !== "/" ? `${prefixed}/` : prefixed;
  };

  const unsafe = (pathname: string, locale: TLocale, params?: RouteParamValues): string => {
    const head = pathname.replaceAll(CONTROL_CHARS_RE, "").trimStart();
    if (head.startsWith("#") || head.startsWith("?")) return encodeSuffix(head);
    const { suffix, stripped, found } = resolve(pathname);
    let concrete: string;
    if (found) {
      const template = templateOf(found.routeKey, locale) ?? found.routeKey;
      concrete = interpolate(template, found.params, params);
    } else {
      concrete = params === undefined ? stripped : interpolate(stripped, {}, params);
    }
    return `${encodePath(applyPrefix(concrete, locale))}${encodeSuffix(suffix)}`;
  };

  const isOwnPathname = (routeKey: string, locale: string): boolean => {
    const ownTemplate = templateOf(routeKey, locale);
    if (typeof pathnames[routeKey] !== "object" || ownTemplate === undefined) return false;
    return locales.every((other) => {
      const template = other === locale ? undefined : templateOf(routeKey, other);
      return template === undefined || !sameStaticPath(template, ownTemplate);
    });
  };

  const match = (pathname: string): LocalizedRouteMatch<TLocale> => {
    const { prefix, stripped, found } = resolve(pathname);
    const foundLocale = locales.find((locale) => locale === found?.locale);
    const locale = prefix ?? foundLocale ?? defaultLocale;
    let localeSource: LocalizedRouteMatch["localeSource"] = "none";
    if (prefix !== undefined) localeSource = "prefix";
    else if (found?.locale !== undefined && isOwnPathname(found.routeKey, locale)) {
      localeSource = "pathname";
    }
    return {
      locale,
      pathname: found ? found.canonicalPath : stripped,
      routeKey: found ? found.routeKey : stripped,
      params: found ? found.params : {},
      localeSource,
    };
  };

  return {
    locales,
    defaultLocale,
    prefixMode,
    withLocale: { unsafe },
    localizeHref: (href: string, locale: TLocale, params?: RouteParamValues): string => {
      // An outside link, spelled with its scheme first (no control character in it), stays as it is.
      const scheme = /^([a-z]+):/iu.exec(href)?.[1]?.toLowerCase();
      const web =
        (scheme === "http" || scheme === "https") && href.slice(scheme.length).startsWith("://");
      return web || scheme === "mailto" || scheme === "tel" ? href : unsafe(href, locale, params);
    },
    withoutLocale: (pathname: string): string => {
      const head = pathname.replaceAll(CONTROL_CHARS_RE, "").trimStart();
      if (head === "" || head.startsWith("?") || head.startsWith("#")) return head;
      // Only an input that starts with `http://` or `https://` itself is a URL: `ht\ttps:` is a path.
      const lower = pathname.slice(0, 8).toLowerCase();
      if (lower.startsWith("http://") || lower.startsWith("https://")) {
        let url: URL | undefined;
        try {
          url = new URL(pathname);
        } catch {
          url = undefined;
        }
        if (url !== undefined) {
          const rest = `${url.pathname}${url.search}${url.hash}`;
          const { suffix, stripped, found } = resolve(rest);
          return `${url.origin}${found ? found.canonicalPath : stripped}${suffix}`;
        }
      }
      const { suffix, stripped, found } = resolve(pathname);
      return `${found ? found.canonicalPath : stripped}${suffix}`;
    },
    match,
    getAvailableLocales: (pathname: string): TLocale[] => {
      const { stripped, found } = resolve(pathname);
      const routeKey = found ? found.routeKey : stripped;
      const entry = Object.hasOwn(pathnames, routeKey) ? pathnames[routeKey] : undefined;
      if (entry === undefined || typeof entry === "string") return [...locales];
      return locales.filter((locale) => templateOf(routeKey, locale) !== undefined);
    },
  };
}
