import { isObj, parseFieldPath, toBracketPath, toDotPath } from "@typedintl/shared";
import type {
  CreateErrorResolverOptions,
  ErrorResolver,
  FieldPath,
  NormalizedError,
  ResolvedError,
  ResolvedFieldError,
} from "./types.js";
import { coerceParams } from "./utils.js";

const SEP = /[.:/_]/;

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
  const p = namespace ? `${namespace}.` : "";
  const uk = `${p}unknown`;
  const t = intl.t as unknown as (k: string, pr?: Record<string, unknown>) => string;

  const fmt = (k: string, pr: Record<string, unknown>, c?: string): string | undefined => {
    const s = t(k, pr);
    if (!s) return undefined;
    const m = /\{([^{}]+)\}/.exec(s);
    return m && pr[m[1]!] == null
      ? void onIssue?.({ kind: "missing-param", key: k, param: m[1]!, code: c })
      : s;
  };

  const pick = (
    pr: Record<string, unknown>,
    c?: string,
    d?: string,
    st?: number,
    srv?: string,
  ): readonly [string, string] => {
    const u = c ? c.split(SEP).filter(Boolean) : [];
    const dom = d || (u[1] ? u[0] : "");
    const d0 = dom?.split(SEP)[0];
    for (const r of [
      c && d && `${d}.${c}`,
      c && d0 && d0 !== d && `${d0}.${c}`,
      c?.replace(/[.:/]/g, "."),
      u[1] && `${u[0]}.${u.slice(1).join("_")}`,
      u[1] && u.join("."),
      dom && `${dom}.default`,
      d0 && d0 !== dom && `${d0}.default`,
      st && `http.${st}`,
    ]) {
      if (!r) continue;
      const k = p + r;
      const l = k.toLowerCase();
      let m = fmt(k, pr, c);
      if (m) return [m, k];
      if (l !== k && (m = fmt(l, pr, c))) return [m, l];
    }
    if (allowServerMessage && srv) return [srv, ""];
    const m = fmt(uk, pr, c) ?? "";
    if (c) onIssue?.({ kind: "missing-translation", code: c, fallbackKey: uk });
    return [m, m ? uk : ""];
  };

  const norm = (raw: unknown): NormalizedError => {
    try {
      for (const a of adapters) {
        const r = a.parse(raw as never);
        if (r) return r;
      }
      if (isObj(raw) && typeof raw["message"] === "string")
        return { serverMessage: raw["message"] };
    } catch {}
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
      for (const k in paramFormatters) if (k in out) out[k] = paramFormatters[k]!(out[k], l, out);
    }
    return out;
  };

  const mapF = (n: NormalizedError): ResolvedFieldError[] => {
    const rf = n.fields as unknown;
    const list: Record<string, unknown>[] = Array.isArray(rf)
      ? rf
      : isObj(rf)
        ? Object.entries(rf).map(([pt, v]) =>
            Object.assign({ path: pt }, isObj(v) ? v : { message: v }),
          )
        : [];
    return list.map((f) => {
      const pt = parseFieldPath(f["path"] as FieldPath);
      const dp = toDotPath(pt);
      const lb = t(`fields.${pt.filter((x) => typeof x === "string").join(".")}`) || undefined;
      const code = f["code"] as string | undefined;
      const [message, key] = pick(
        par(
          f["params"] as Record<string, unknown> | undefined,
          n,
          lb ? { field: lb, label: lb } : undefined,
        ),
        code,
        "validation",
        0,
        f["message"] as string | undefined,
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
      const f = /^validation[.:/_]?failed$/i.test(r.code) ? fields[0] : undefined;
      return f
        ? { ...r, message: f.message, code: f.code ?? r.code, key: f.key || r.key, field: f }
        : r;
    },
  };
}
