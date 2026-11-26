import { isObj, str } from "@typedintl/shared";
import { decodeError, encodeError } from "./codec.js";
import type {
  ErrorMapOptions,
  IssueMapOptions,
  TypedIntlError,
  ValibotIssueLike,
  ZodV4ErrorMap,
  ZodV4IssueLike,
} from "./types.js";

const SKIP = /^(code|kind|type|path|message|input|inst|schema|continue|errors|issues|pattern)$/;
const ZOD_CODE = /^(invalid_|too_|not_m|unrec|custom$)/;

function pick(src: Record<string, unknown>): Record<string, unknown> | undefined {
  let out: Record<string, unknown> | undefined;
  for (const k in src) if (!SKIP.test(k) && src[k] !== undefined) (out ??= {})[k] = src[k];
  return out;
}

function mk(code: string, params?: Record<string, unknown>, message?: string): TypedIntlError {
  const r: { code: string; params?: Record<string, unknown>; message?: string } = { code };
  if (params) r.params = params;
  if (message) r.message = message;
  return r;
}

function mapIssue(issue: unknown, opts?: IssueMapOptions, kind?: 1 | 2): TypedIntlError {
  if (typeof issue === "string") return decodeError(issue) ?? { code: issue };
  const p = opts?.prefix ?? "validation";
  if (!isObj(issue)) return { code: `${p}.invalid` };
  const msg = str(issue["message"]);
  const d = decodeError(msg);
  if (d) return d;
  if (kind === 2 || (issue["kind"] && str(issue["type"]))) {
    return mk(`${p}.${str(issue["type"]) ?? "invalid"}`, pick(issue), msg);
  }
  const code = str(issue["code"]);
  if (kind === 1 || (code && Array.isArray(issue["path"]) && ZOD_CODE.test(code))) {
    if (code === "custom") {
      const pr = isObj(issue["params"]) ? issue["params"] : undefined;
      const pc = pr && str(pr["code"]);
      return pc
        ? mk(pc, isObj(pr["params"]) ? pr["params"] : pick(pr), msg)
        : mk(`${p}.custom`, pr, msg);
    }
    const fmt = str(issue["format"]);
    return mk(
      code === "invalid_format" && fmt ? `${p}.invalid_${fmt}` : `${p}.${code ?? "invalid"}`,
      pick(issue),
      msg,
    );
  }
  return code
    ? mk(code, issue["params"] as Record<string, unknown> | undefined, msg)
    : mk(`${p}.invalid`, undefined, msg);
}

/** Map a Zod v4 / Zod Mini issue into a TypedIntlError. */
export const mapZodV4Issue = (
  issue: ZodV4IssueLike | Record<string, unknown>,
  opts?: IssueMapOptions,
): TypedIntlError => mapIssue(issue, opts, 1);

/** Map a Valibot v1 `BaseIssue` into a TypedIntlError. */
export const mapValibotIssue = (
  issue: ValibotIssueLike | Record<string, unknown>,
  opts?: IssueMapOptions,
): TypedIntlError => mapIssue(issue, opts, 2);

/** Map any Standard Schema v1, Zod v4, Zod Mini, Valibot v1, or TypedIntlError issue. */
export const mapStandardIssue = (issue: unknown, opts?: IssueMapOptions): TypedIntlError =>
  mapIssue(issue, opts);

/** Create a zero-dependency Zod v4 `$ZodErrorMap` encoding issues for live retranslation. */
export const createZodV4ErrorMap =
  (opts?: ErrorMapOptions): ZodV4ErrorMap =>
  (issue) => {
    const ti = mapIssue(issue, opts, 1);
    const t = opts?.t as ((k: string, p?: Record<string, unknown>) => string) | undefined;
    return { message: t?.(ti.code, ti.params) || encodeError(ti) };
  };

/** Create a zero-dependency `zod/mini` `$ZodErrorMap` encoding issues for live retranslation. */
export const createZodMiniErrorMap = createZodV4ErrorMap;
