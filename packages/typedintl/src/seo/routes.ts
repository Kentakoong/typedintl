export type PrefixMode = "as-needed" | "always" | "never";

export type PathnameEntry<TLocale extends string = string> =
  | string
  | Partial<Record<TLocale, string>>;

export interface DefineLocalizedRoutesConfig<
  TLocale extends string = string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> {
  locales: readonly TLocale[];
  defaultLocale: TLocale;
  prefixMode: PrefixMode;
  pathnames?: TPathnames | undefined;
}

export interface LocalizedRouteMatch<TLocale extends string = string> {
  locale: TLocale;
  pathname: string;
  routeKey: string;
  params: Record<string, string>;
}

export interface LocalizedRoutes<
  TLocale extends string = string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> {
  readonly locales: readonly TLocale[];
  readonly defaultLocale: TLocale;
  readonly prefixMode: PrefixMode;
  readonly pathnames: TPathnames;
  withLocale(pathname: string, locale: TLocale, params?: Record<string, string>): string;
  withoutLocale(pathname: string): string;
  build(pathname: string, locale: TLocale, params?: Record<string, string>): string;
  match(pathname: string): LocalizedRouteMatch<TLocale> | null;
  getAvailableLocales(pathname: string): TLocale[];
}

function splitPathSuffix(input: string): { path: string; suffix: string } {
  const queryIdx = input.indexOf("?");
  const hashIdx = input.indexOf("#");
  let cutIdx = -1;
  if (queryIdx !== -1 && hashIdx !== -1) {
    cutIdx = Math.min(queryIdx, hashIdx);
  } else if (queryIdx !== -1) {
    cutIdx = queryIdx;
  } else if (hashIdx !== -1) {
    cutIdx = hashIdx;
  }
  if (cutIdx === -1) {
    return { path: input, suffix: "" };
  }
  return { path: input.slice(0, cutIdx), suffix: input.slice(cutIdx) };
}

function normalizePath(path: string): string {
  let normalized = `/${path.trim().replace(/^[/\\]+/u, "")}`;
  if (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function splitSegments(path: string): string[] {
  const norm = normalizePath(path);
  if (norm === "/") {
    return [];
  }
  return norm.slice(1).split("/");
}

function parseParamToken(segment: string): { name: string; catchAll: boolean } | null {
  if (segment.startsWith("[...") && segment.endsWith("]") && segment.length > 5) {
    return { name: segment.slice(4, -1), catchAll: true };
  }
  if (segment.startsWith("[") && segment.endsWith("]") && segment.length > 2) {
    return { name: segment.slice(1, -1), catchAll: false };
  }
  if (segment.startsWith(":") && segment.length > 1) {
    return { name: segment.slice(1), catchAll: false };
  }
  return null;
}

function matchPattern(pattern: string, concretePath: string): Record<string, string> | null {
  const normPattern = normalizePath(pattern);
  const normConcrete = normalizePath(concretePath);

  if (normPattern === normConcrete) {
    return {};
  }

  const patternSegs = splitSegments(normPattern);
  const pathSegs = splitSegments(normConcrete);
  const params: Record<string, string> = {};

  for (let i = 0; i < patternSegs.length; i++) {
    const pSeg = patternSegs[i];
    if (pSeg === undefined) {
      return null;
    }
    const token = parseParamToken(pSeg);
    if (token) {
      if (token.catchAll) {
        if (i !== patternSegs.length - 1 || i >= pathSegs.length) {
          return null;
        }
        params[token.name] = pathSegs.slice(i).join("/");
        return params;
      }
      const val = pathSegs[i];
      if (val === undefined) {
        return null;
      }
      params[token.name] = val;
    } else if (pathSegs[i] !== pSeg) {
      return null;
    }
  }

  return patternSegs.length === pathSegs.length ? params : null;
}

function interpolatePattern(pattern: string, params: Record<string, string>): string {
  const segs = splitSegments(pattern);
  if (segs.length === 0) {
    return "/";
  }
  const out: string[] = [];
  for (const seg of segs) {
    const token = parseParamToken(seg);
    if (token) {
      const val = params[token.name];
      if (val !== undefined) {
        out.push(val);
        continue;
      }
    }
    out.push(seg);
  }
  return `/${out.join("/")}`;
}

function hasDynamicSegment(pattern: string): boolean {
  return splitSegments(pattern).some((seg) => parseParamToken(seg) !== null);
}

/**
 * Defines typed localized route mappings and path helpers (`withLocale`,
 * `withoutLocale`, `build`, `match`, `getAvailableLocales`).
 */
export function defineLocalizedRoutes<
  const TLocale extends string,
  const TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
>(config: DefineLocalizedRoutesConfig<TLocale, TPathnames>): LocalizedRoutes<TLocale, TPathnames> {
  const locales = [...config.locales];
  const defaultLocale = config.defaultLocale;
  const prefixMode = config.prefixMode;
  const routeEntries: Readonly<Record<string, PathnameEntry<TLocale>>> = config.pathnames ?? {};
  // @ts-expect-error Preserving caller's TPathnames literal shape when config.pathnames is omitted
  const pathnames: TPathnames = routeEntries;
  const routeKeys = Object.keys(routeEntries);

  const localeLowerMap = new Map<string, TLocale>();
  for (const loc of locales) {
    localeLowerMap.set(loc.toLowerCase(), loc);
  }

  function stripLocalePrefix(normPath: string): {
    prefixLocale: TLocale | undefined;
    strippedPath: string;
  } {
    if (prefixMode === "never") {
      return { prefixLocale: undefined, strippedPath: normPath };
    }
    const segs = splitSegments(normPath);
    const first = segs[0];
    if (first === undefined || first.length === 0) {
      return { prefixLocale: undefined, strippedPath: normPath };
    }
    const matched = localeLowerMap.get(first.toLowerCase());
    if (matched === undefined) {
      return { prefixLocale: undefined, strippedPath: normPath };
    }
    const rest = segs.slice(1);
    return {
      prefixLocale: matched,
      strippedPath: rest.length === 0 ? "/" : `/${rest.join("/")}`,
    };
  }

  function getTemplateForLocale(routeKey: string, locale: TLocale): string | undefined {
    const entry = pathnames[routeKey];
    if (entry === undefined) {
      return undefined;
    }
    if (typeof entry === "string") {
      return entry;
    }
    return entry[locale];
  }

  function findCanonicalFromLocalized(
    candidatePath: string,
    localeHint?: TLocale,
  ): {
    routeKey: string;
    canonicalPath: string;
    locale: TLocale | undefined;
    params: Record<string, string>;
  } | null {
    // 1. Exact static canonical match if no localeHint or canonical exists
    if (
      pathnames[candidatePath] !== undefined &&
      !hasDynamicSegment(candidatePath) &&
      (localeHint === undefined ||
        getTemplateForLocale(candidatePath, localeHint) === candidatePath)
    ) {
      return {
        routeKey: candidatePath,
        canonicalPath: candidatePath,
        locale: localeHint,
        params: {},
      };
    }

    const searchLocales: readonly TLocale[] =
      localeHint === undefined
        ? [defaultLocale, ...locales.filter((l) => l !== defaultLocale)]
        : [localeHint];

    // 2. Exact static localized template match
    for (const loc of searchLocales) {
      for (const routeKey of routeKeys) {
        const tpl = getTemplateForLocale(routeKey, loc);
        if (tpl !== undefined && !hasDynamicSegment(tpl) && normalizePath(tpl) === candidatePath) {
          return {
            routeKey,
            canonicalPath: normalizePath(routeKey),
            locale: loc,
            params: {},
          };
        }
      }
    }

    // 3. Dynamic canonical route key match
    for (const routeKey of routeKeys) {
      if (!hasDynamicSegment(routeKey)) {
        continue;
      }
      const params = matchPattern(routeKey, candidatePath);
      if (params !== null) {
        return {
          routeKey,
          canonicalPath: interpolatePattern(routeKey, params),
          locale: localeHint,
          params,
        };
      }
    }

    // 4. Dynamic localized template match
    for (const loc of searchLocales) {
      for (const routeKey of routeKeys) {
        const tpl = getTemplateForLocale(routeKey, loc);
        if (tpl === undefined || !hasDynamicSegment(tpl)) {
          continue;
        }
        const params = matchPattern(tpl, candidatePath);
        if (params !== null) {
          return {
            routeKey,
            canonicalPath: interpolatePattern(routeKey, params),
            locale: loc,
            params,
          };
        }
      }
    }

    return null;
  }

  function applyPrefix(path: string, locale: TLocale): string {
    const norm = normalizePath(path);
    if (prefixMode === "never") {
      return norm;
    }
    if (prefixMode === "as-needed" && locale === defaultLocale) {
      return norm;
    }
    return norm === "/" ? `/${locale}` : `/${locale}${norm}`;
  }

  function withLocale(pathname: string, locale: TLocale, params?: Record<string, string>): string {
    const { path, suffix } = splitPathSuffix(pathname);
    const norm = normalizePath(path);
    const { prefixLocale, strippedPath } = stripLocalePrefix(norm);
    const resolved = findCanonicalFromLocalized(strippedPath, prefixLocale);

    let targetTemplate = resolved ? resolved.routeKey : strippedPath;
    if (resolved) {
      const localizedTpl = getTemplateForLocale(resolved.routeKey, locale);
      if (localizedTpl !== undefined) {
        targetTemplate = localizedTpl;
      }
    }

    const mergedParams = {
      ...resolved?.params,
      ...params,
    };
    const concrete = interpolatePattern(targetTemplate, mergedParams);
    return `${applyPrefix(concrete, locale)}${suffix}`;
  }

  function withoutLocale(pathname: string): string {
    const { path, suffix } = splitPathSuffix(pathname);
    const norm = normalizePath(path);
    const { prefixLocale, strippedPath } = stripLocalePrefix(norm);
    const resolved = findCanonicalFromLocalized(strippedPath, prefixLocale);
    const canonical = resolved ? resolved.canonicalPath : strippedPath;
    return `${canonical}${suffix}`;
  }

  function match(pathname: string): LocalizedRouteMatch<TLocale> | null {
    const { path } = splitPathSuffix(pathname);
    const norm = normalizePath(path);
    const { prefixLocale, strippedPath } = stripLocalePrefix(norm);

    if (prefixMode === "always" && prefixLocale === undefined) {
      return null;
    }

    const resolved = findCanonicalFromLocalized(strippedPath, prefixLocale);
    if (resolved) {
      const matchedLocale = prefixLocale ?? resolved.locale ?? defaultLocale;
      return {
        locale: matchedLocale,
        pathname: resolved.canonicalPath,
        routeKey: resolved.routeKey,
        params: resolved.params,
      };
    }

    const fallbackLocale = prefixLocale ?? defaultLocale;
    return {
      locale: fallbackLocale,
      pathname: strippedPath,
      routeKey: strippedPath,
      params: {},
    };
  }

  function getAvailableLocales(pathname: string): TLocale[] {
    const { path } = splitPathSuffix(pathname);
    const norm = normalizePath(path);
    const { prefixLocale, strippedPath } = stripLocalePrefix(norm);
    const resolved = findCanonicalFromLocalized(strippedPath, prefixLocale);
    const routeKey = resolved ? resolved.routeKey : strippedPath;

    const entry = pathnames[routeKey];
    if (entry === undefined || typeof entry === "string") {
      return [...locales];
    }
    return locales.filter((loc) => entry[loc] !== undefined);
  }

  return {
    locales,
    defaultLocale,
    prefixMode,
    pathnames,
    withLocale,
    withoutLocale,
    build: withLocale,
    match,
    getAvailableLocales,
  };
}
