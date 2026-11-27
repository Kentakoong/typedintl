import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "./middleware/locale.ts";

/**
 * Send any failure as an RFC 9457 problem document in the request locale:
 * `title` is the translated message, `invalid-params` lists the translated field errors.
 */
export function problem(
  c: Context<AppEnv>,
  raw: unknown,
  fallbackStatus: ContentfulStatusCode = 500,
) {
  const resolved = c.var.resolver.resolve(raw);
  const status = (resolved.status ?? fallbackStatus) as ContentfulStatusCode;
  const body = {
    type: "about:blank",
    title: resolved.message,
    status,
    code: resolved.code,
    "invalid-params": resolved.fields.map((field) => ({
      name: field.dotPath,
      code: field.code,
      message: field.message,
    })),
  };
  return c.body(JSON.stringify(body), status, { "Content-Type": "application/problem+json" });
}
