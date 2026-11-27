import { isFn, isObj } from "@typedintl/shared";
import { ProblemError } from "../../errors/problem-error.js";
import type { Problems } from "../../errors/problems.js";
import type { ErrorRegistry } from "../../errors/registry/types.js";

/** The subset of Hono's `Context` the handler reads (Hono is not a dependency). */
export interface ProblemContextLike {
  /** Context variables; `locale` is read when present (set by `i18nMiddleware`). */
  readonly var?: unknown;
  /** The response so far; its `Vary`, `Set-Cookie` and `Content-Language` carry over. */
  readonly res?: { readonly headers: Headers } | undefined;
}

/** Options for {@link problemHandler}. */
export interface ProblemHandlerOptions<TContext extends ProblemContextLike> {
  /**
   * Request locale passed to `localize` and sent as `Content-Language` when the problem was
   * localized.
   *
   * @param context - Hono context.
   * @returns The locale. Defaults to `c.var.locale`.
   */
  readonly locale?: ((context: TContext) => string | undefined) | undefined;
}

/** Hono `HTTPException`-like errors (thrown by built-in middleware such as `bodyLimit`). */
interface HttpExceptionLike {
  readonly status: number;
  getResponse(): Response;
}

/** Preset codes for the statuses Hono's middleware throws. */
const STATUS_CODES: Readonly<Record<number, string>> = {
  400: "request.malformed",
  404: "request.not_found",
  413: "request.body_too_large",
};
const SERVER_ERROR = 500;

function isHttpException(error: unknown): error is HttpExceptionLike {
  return (
    error instanceof Error &&
    typeof Reflect.get(error, "status") === "number" &&
    isFn(Reflect.get(error, "getResponse"))
  );
}

/** `Vary` values of both headers, deduplicated case-insensitively (`*` wins). */
function mergeVary(own: string | null, inherited: string): string {
  const values = [own ?? "", inherited]
    .flatMap((header) => header.split(","))
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (values.includes("*")) return "*";
  const seen = new Map(values.map((value) => [value.toLowerCase(), value]));
  return [...seen.values()].join(", ");
}

/**
 * Carries `Vary` (merged), `Set-Cookie` (appended) and `Content-Language` (unless the response
 * has its own) from `c.res` over. Hono returns the `onError` response as is when one handler
 * matched, so without this a localized error response would lose `Vary` and could be cached for
 * every language.
 */
function withContextHeaders(response: Response, context: ProblemContextLike): Response {
  const inherited = context.res?.headers;
  if (inherited === undefined) return response;
  const { headers } = response;
  try {
    const vary = inherited.get("Vary");
    if (vary !== null) headers.set("Vary", mergeVary(headers.get("Vary"), vary));
    for (const cookie of inherited.getSetCookie()) headers.append("Set-Cookie", cookie);
    const language = inherited.get("Content-Language");
    if (language !== null && !headers.has("Content-Language")) {
      headers.set("Content-Language", language);
    }
  } catch {
    // Immutable headers (a response an `HTTPException` built from `fetch`) stay as they are.
  }
  return response;
}

function defaultLocale(context: ProblemContextLike): string | undefined {
  const vars = context.var;
  const locale: unknown = isObj(vars) ? vars["locale"] : undefined;
  return typeof locale === "string" ? locale : undefined;
}

/**
 * Hono `app.onError` handler that renders every thrown error as a problem response:
 * `problems.toResponse(error)` plus `Content-Language` when the server localizes. Client errors
 * thrown by Hono middleware (`HTTPException` 400/404/413) map to the `request.*` preset codes when
 * the registry has them, other `HTTPException`s keep their own response. `Vary`, `Set-Cookie`
 * and `Content-Language` already set on `c.res` (by `i18nMiddleware`) carry over, so a localized
 * error response keeps `Vary` for shared caches.
 *
 * @param problems - Problem factory from `createProblems`.
 * @param options - Optional locale reader.
 * @returns An `onError` handler.
 * @example
 * ```ts
 * app.onError(problemHandler(problems));
 * ```
 */
export function problemHandler<
  TRegistry extends ErrorRegistry,
  TContext extends ProblemContextLike,
>(
  problems: Problems<TRegistry>,
  options: ProblemHandlerOptions<TContext> = {},
): (error: unknown, context: TContext) => Response {
  const readLocale = options.locale ?? defaultLocale;
  const respond = (error: unknown, context: TContext): Response => {
    const problemContext = { locale: readLocale(context) };
    if (!isHttpException(error) || error.status >= SERVER_ERROR) {
      return problems.toResponse(error, problemContext);
    }
    const code = STATUS_CODES[error.status];
    if (code === undefined || !Object.hasOwn(problems.registry.codes, code)) {
      return error.getResponse();
    }
    const problem = new ProblemError({ code, params: {}, fields: [] }, { cause: error });
    return problems.toResponse(problem, problemContext);
  };
  return (error, context) => withContextHeaders(respond(error, context), context);
}
