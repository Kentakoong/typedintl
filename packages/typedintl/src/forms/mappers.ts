import { isFn, isObj, isSafeKey, str } from "@typedintl/shared";
import { decodeError, encodeError } from "./codec.js";
import type {
  ErrorMapOptions,
  IssueMapOptions,
  TypedIntlError,
  ValibotIssueLike,
  ZodV4ErrorMap,
  ZodV4IssueLike,
} from "./types.js";

const SKIP = /^(code|kind|type|path|message|input|inst|schema|continue|errors|issues|pattern)$/u;
const ZOD_CODE = /^(invalid_|too_|not_m|unrec|custom$)/u;

function pick(src: Record<string, unknown>): Record<string, unknown> | undefined {
  let out: Record<string, unknown> | undefined;
  for (const k of Object.keys(src)) {
    if (isSafeKey(k) && !SKIP.test(k) && src[k] !== undefined) {
      out ??= {};
      out[k] = src[k];
    }
  }
  return out;
}

function mk(code: string, params?: Record<string, unknown>, message?: string): TypedIntlError {
  const r: { code: string; params?: Record<string, unknown>; message?: string } = { code };
  if (params) r.params = params;
  if (message !== undefined && message.length > 0) r.message = message;
  return r;
}

function mapIssue(issue: unknown, opts?: IssueMapOptions, kind?: 1 | 2): TypedIntlError {
  if (typeof issue === "string") return decodeError(issue) ?? { code: issue };
  const p = opts?.prefix ?? "validation";
  if (!isObj(issue)) return { code: `${p}.invalid` };
  const msg = str(issue["message"]);
  const d = decodeError(msg);
  if (d) return d;
  const valibotType = str(issue["type"]);
  if (kind === 2 || (issue["kind"] !== undefined && valibotType !== undefined)) {
    return mk(`${p}.${valibotType ?? "invalid"}`, pick(issue), msg);
  }
  const code = str(issue["code"]);
  if (kind === 1 || (code !== undefined && Array.isArray(issue["path"]) && ZOD_CODE.test(code))) {
    if (code === "custom") {
      const pr = isObj(issue["params"]) ? issue["params"] : undefined;
      const pc = pr ? str(pr["code"]) : undefined;
      return pc !== undefined && pr
        ? mk(pc, isObj(pr["params"]) ? pr["params"] : pick(pr), msg)
        : mk(`${p}.custom`, pr, msg);
    }
    const fmt = str(issue["format"]);
    return mk(
      code === "invalid_format" && fmt !== undefined && fmt.length > 0
        ? `${p}.invalid_${fmt}`
        : `${p}.${code ?? "invalid"}`,
      pick(issue),
      msg,
    );
  }
  const rawParams = isObj(issue["params"]) ? issue["params"] : undefined;
  return code !== undefined && code.length > 0
    ? mk(code, rawParams, msg)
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
    const tFn: unknown = opts?.t;
    const translated = isFn(tFn) ? tFn(ti.code, ti.params) : undefined;
    return {
      message:
        typeof translated === "string" && translated.length > 0 ? translated : encodeError(ti),
    };
  };

/** Create a zero-dependency `zod/mini` `$ZodErrorMap` encoding issues for live retranslation. */
export const createZodMiniErrorMap = createZodV4ErrorMap;
