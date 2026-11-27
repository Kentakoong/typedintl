import {
  isFn,
  isObj,
  own,
  parseFieldPath,
  primitiveStr,
  str,
  toBracketPath,
  toDotPath,
} from "@typedintl/shared";
import type {
  CreateErrorResolverOptions,
  ErrorResolver,
  NormalizedError,
  NormalizedFieldError,
  ResolvedError,
  ResolvedFieldError,
} from "./types.js";
import { coerceParams } from "./utils.js";

const SEP = /[.:/_]/u;
const PLACEHOLDER_RE = /\{([^{}]+)\}/u;
const VALIDATION_FAILED_RE = /^validation[.:/_]?failed$/iu;

function invokeT(tFn: unknown, key: string, params?: Record<string, unknown>): string {
  if (!isFn(tFn)) return "";
  const out = tFn(key, params);
  return typeof out === "string" ? out : "";
}

function isNormalizedError(val: unknown): val is NormalizedError {
  return isObj(val);
}

function toFieldList(fields: unknown): Record<string, unknown>[] {
  if (Array.isArray(fields)) {
    const out: Record<string, unknown>[] = [];
    for (const item of fields) {
      if (isObj(item)) out.push(item);
    }
    return out;
  }
  if (!isObj(fields)) return [];
  const out: Record<string, unknown>[] = [];
  for (const [pt, v] of Object.entries(fields)) {
    out.push(isObj(v) ? { ...v, path: pt } : { path: pt, message: v });
  }
  return out;
}

/** Create a pure, non-throwing error resolver over a typedintl instance and wire adapters. */
export function createErrorResolver<
  TCatalog = Record<string, unknown>,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
>(options: CreateErrorResolverOptions<TCatalog, TLocale, TSyntaxId>): ErrorResolver {
  const {
    intl,
    adapters,
    namespace = "errors",
    allowServerMessage,
    onIssue,
    paramFormatters,
    contextParams,
  } = options;
  const p = namespace.length > 0 ? `${namespace}.` : "";
  const uk = `${p}unknown`;
  const tFn: unknown = intl.t;

  const fmt = (k: string, pr: Record<string, unknown>, c?: string): string | undefined => {
    const s = invokeT(tFn, k, pr);
    if (s.length === 0) return undefined;
    const m = PLACEHOLDER_RE.exec(s);
    const paramName = m?.[1];
    if (paramName !== undefined && own(pr, paramName) == null) {
      onIssue?.({ kind: "missing-param", key: k, param: paramName, code: c });
      return undefined;
    }
    return s;
  };

  const pick = (
    pr: Record<string, unknown>,
    c?: string,
    d?: string,
    st?: number,
    srv?: string,
  ): readonly [string, string] => {
    const u = c !== undefined && c.length > 0 ? c.split(SEP).filter(Boolean) : [];
    const dom = d !== undefined && d.length > 0 ? d : u[1] === undefined ? "" : (u[0] ?? "");
    const d0 = dom.split(SEP)[0] ?? "";
    const candidates = [
      c !== undefined && c.length > 0 && d !== undefined && d.length > 0 ? `${d}.${c}` : "",
      c !== undefined && c.length > 0 && d0.length > 0 && d0 !== d ? `${d0}.${c}` : "",
      c === undefined ? "" : c.replaceAll(/[.:/]/gu, "."),
      u[1] !== undefined && u[0] !== undefined ? `${u[0]}.${u.slice(1).join("_")}` : "",
      u[1] === undefined ? "" : u.join("."),
      dom.length > 0 ? `${dom}.default` : "",
      d0.length > 0 && d0 !== dom ? `${d0}.default` : "",
      st !== undefined && st !== 0 ? `http.${st}` : "",
    ];
    for (const r of candidates) {
      if (r.length === 0) continue;
      const k = p + r;
      const l = k.toLowerCase();
      const exact = fmt(k, pr, c);
      if (exact !== undefined) return [exact, k];
      if (l !== k) {
        const lower = fmt(l, pr, c);
        if (lower !== undefined) return [lower, l];
      }
    }
    if (allowServerMessage === true && srv !== undefined && srv.length > 0) return [srv, ""];
    const m = fmt(uk, pr, c) ?? "";
    if (c !== undefined && c.length > 0) {
      onIssue?.({ kind: "missing-translation", code: c, fallbackKey: uk });
    }
    return [m, m.length > 0 ? uk : ""];
  };

  const norm = (raw: unknown): NormalizedError => {
    try {
      for (const a of adapters) {
        const parseFn: unknown = a.parse;
        if (!isFn(parseFn)) continue;
        const r = parseFn(raw);
        if (isNormalizedError(r)) return r;
      }
      if (isObj(raw) && typeof raw["message"] === "string") {
        return { serverMessage: raw["message"] };
      }
    } catch {
      return {};
    }
    return {};
  };

  const par = (
    raw: Record<string, unknown> | undefined,
    n: NormalizedError,
    ex?: Record<string, unknown>,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {
      ...coerceParams(raw),
      ...ex,
      ...(typeof contextParams === "function" ? contextParams(n) : contextParams),
    };
    if (paramFormatters) {
      const l = intl.getLocale();
      for (const [k, formatter] of Object.entries(paramFormatters)) {
        if (Object.hasOwn(out, k)) {
          out[k] = formatter(out[k], l, out);
        }
      }
    }
    return out;
  };

  const mapF = (n: NormalizedError): ResolvedFieldError[] => {
    const rawFields: readonly NormalizedFieldError[] | undefined = n.fields;
    return toFieldList(rawFields).map((f) => {
      const pt = parseFieldPath(f["path"]);
      const dp = toDotPath(pt);
      const labelKey = `fields.${pt.filter((x) => typeof x === "string").join(".")}`;
      const rawLb = invokeT(tFn, labelKey);
      const lb = rawLb.length > 0 ? rawLb : undefined;
      const code = str(f["code"]);
      const rawParams = isObj(f["params"]) ? f["params"] : undefined;
      const [message, key] = pick(
        par(rawParams, n, lb === undefined ? undefined : { field: lb, label: lb }),
        code,
        "validation",
        0,
        primitiveStr(f["message"]),
      );
      return {
        path: pt,
        dotPath: dp,
        bracketPath: toBracketPath(pt),
        label: lb,
        code,
        message,
        key,
      };
    });
  };

  const resolve = (raw: unknown): ResolvedError => {
    const n = norm(raw);
    const [message, key] = pick(par(n.params, n), n.code, n.domain, n.status, n.serverMessage);
    return {
      message,
      code: n.code ?? "unknown",
      key,
      status: n.status,
      requestId: n.requestId,
      supportId: n.supportId,
      fields: mapF(n),
    };
  };

  return {
    resolve,
    resolveFields: (raw) => mapF(norm(raw)),
    toToastError(raw) {
      const { fields, ...r } = resolve(raw);
      const f = VALIDATION_FAILED_RE.test(r.code) ? fields[0] : undefined;
      return f
        ? {
            ...r,
            message: f.message,
            code: f.code ?? r.code,
            key: f.key.length > 0 ? f.key : r.key,
            field: f,
          }
        : r;
    },
  };
}
