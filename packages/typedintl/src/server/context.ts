import { AsyncLocalStorage } from "node:async_hooks";
import { stringifySetCookie } from "cookie";
import { detectLocale, type DetectLocaleConfig } from "./detect.js";

export interface VaryHeaderOptions {
  acceptLanguage?: boolean | undefined;
  cookie?: boolean | undefined;
  existing?: string | null | undefined;
  extra?: readonly string[] | undefined;
}

export interface SetLocaleCookieOptions {
  name?: string | undefined;
  path?: string | undefined;
  maxAge?: number | undefined;
  sameSite?: "Lax" | "Strict" | "None" | undefined;
  httpOnly?: boolean | undefined;
  secure?: boolean | undefined;
}

export interface LocaleMiddlewareConfig<
  TLocale extends string = string,
> extends DetectLocaleConfig<TLocale> {
  vary?: boolean | VaryHeaderOptions | undefined;
  setCookie?: boolean | SetLocaleCookieOptions | undefined;
  headerName?: string | undefined;
}

const localeStorage = new AsyncLocalStorage<string>();

/**
 * Runs `fn` within an isolated `AsyncLocalStorage` request locale scope.
 */
export function runWithLocale<T>(locale: string, fn: () => T): T {
  return localeStorage.run(locale, fn);
}

/**
 * Reads the locale for the current async request context, or `undefined` if
 * called outside `runWithLocale`.
 */
export function getRequestLocale(): string | undefined {
  return localeStorage.getStore();
}

/**
 * Builds a CDN-safe `Vary` header value (defaulting to `"Accept-Language, Cookie"`),
 * merging and deduplicating any existing `Vary` tokens case-insensitively.
 */
export function createVaryHeader(options: VaryHeaderOptions = {}): string {
  const tokens: string[] = [];
  const seen = new Set<string>();

  const pushToken = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      tokens.push(trimmed);
    }
  };

  if (options.existing != null && options.existing.length > 0) {
    for (const part of options.existing.split(",")) {
      const trimmed = part.trim();
      if (trimmed === "*") {
        return "*";
      }
      pushToken(trimmed);
    }
  }

  if (options.acceptLanguage !== false) {
    pushToken("Accept-Language");
  }
  if (options.cookie !== false) {
    pushToken("Cookie");
  }
  if (options.extra) {
    for (const header of options.extra) {
      pushToken(header);
    }
  }

  return tokens.join(", ");
}

/**
 * Applies a CDN-safe `Vary` header onto an existing `Headers` instance,
 * preserving any existing `Vary` values.
 */
export function applyVaryHeader(headers: Headers, options: VaryHeaderOptions = {}): Headers {
  const nextVary = createVaryHeader({
    ...options,
    existing: options.existing ?? headers.get("Vary"),
  });
  if (nextVary.length > 0) {
    headers.set("Vary", nextVary);
  }
  return headers;
}

const SAME_SITE_MAP = {
  Lax: "lax",
  Strict: "strict",
  None: "none",
} as const;

function serializeCookie(name: string, value: string, opts: SetLocaleCookieOptions): string {
  return stringifySetCookie({
    name,
    value,
    path: opts.path ?? "/",
    ...(opts.maxAge === undefined ? {} : { maxAge: Math.trunc(opts.maxAge) }),
    sameSite: SAME_SITE_MAP[opts.sameSite ?? "Lax"],
    ...(opts.httpOnly === true ? { httpOnly: true } : {}),
    ...(opts.secure === true ? { secure: true } : {}),
  });
}

/**
 * Creates a WinterCG/Web-Standard middleware wrapper that detects the request
 * locale, executes `next` inside `runWithLocale`, and attaches CDN-safe `Vary`
 * (and optional locale/cookie) response headers.
 */
export function createLocaleMiddleware<TLocale extends string = string>(
  config: LocaleMiddlewareConfig<TLocale>,
): (
  request: Request,
  next: (request: Request, locale: TLocale) => Response | Promise<Response>,
) => Promise<Response> {
  return async (request, next) => {
    const locale = detectLocale(request, config);
    const response = await runWithLocale(locale, () => next(request, locale));

    const shouldVary = config.vary !== false;
    const shouldSetCookie = Boolean(config.setCookie);
    const shouldSetHeader = Boolean(config.headerName);

    if (!shouldVary && !shouldSetCookie && !shouldSetHeader) {
      return response;
    }

    const headers = new Headers(response.headers);

    if (shouldVary) {
      const varyOpts = typeof config.vary === "object" ? config.vary : {};
      applyVaryHeader(headers, varyOpts);
    }

    if (config.headerName !== undefined && config.headerName.length > 0) {
      headers.set(config.headerName, locale);
    }

    if (config.setCookie !== undefined && config.setCookie !== false) {
      const cookieOpts = typeof config.setCookie === "object" ? config.setCookie : {};
      const cookieName = cookieOpts.name ?? config.cookieName ?? "locale";
      headers.append("Set-Cookie", serializeCookie(cookieName, locale, cookieOpts));
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
