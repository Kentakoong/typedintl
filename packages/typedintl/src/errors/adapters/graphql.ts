import { isArr, isObj, parseFieldPath, str } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { normalizeFields } from "../utils.js";

function parseGqlFields(errors: readonly unknown[]): NormalizedFieldError[] | undefined {
  const first = errors[0];
  if (isObj(first) && isObj(first["extensions"]) && first["extensions"]["fields"] !== undefined) {
    return normalizeFields(first["extensions"]["fields"]);
  }
  const out: NormalizedFieldError[] = [];
  for (const item of errors) {
    if (!isObj(item)) continue;
    const ext = isObj(item["extensions"]) ? item["extensions"] : undefined;
    const extField = ext ? str(ext["field"]) : undefined;
    const path =
      extField !== undefined && extField.length > 0
        ? parseFieldPath(extField)
        : Array.isArray(item["path"])
          ? parseFieldPath(item["path"])
          : [];
    if (path.length === 0) continue;
    out.push({
      path,
      code: ext ? str(ext["code"]) : undefined,
      message: str(item["message"]),
      params: ext && isObj(ext["params"]) ? ext["params"] : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Wire adapter for GraphQL responses (`errors[].extensions.code / params / path`). */
export const graphqlAdapter: ErrorWireAdapter = {
  name: "graphql",
  parse(raw) {
    if (!isObj(raw)) return undefined;
    const errors: readonly unknown[] | undefined = isArr(raw["errors"])
      ? raw["errors"]
      : isObj(raw["extensions"])
        ? [raw]
        : undefined;
    const first = errors?.[0];
    if (errors === undefined || errors.length === 0 || !isObj(first)) return undefined;

    const ext = isObj(first["extensions"]) ? first["extensions"] : undefined;
    const rootExt = isObj(raw["extensions"]) ? raw["extensions"] : undefined;
    const http = ext && isObj(ext["http"]) ? ext["http"] : undefined;
    const status =
      ext && typeof ext["status"] === "number"
        ? ext["status"]
        : http && typeof http["status"] === "number"
          ? http["status"]
          : undefined;

    return {
      code: ext ? str(ext["code"]) : undefined,
      domain: ext ? str(ext["domain"]) : undefined,
      status,
      params: ext && isObj(ext["params"]) ? ext["params"] : undefined,
      fields: parseGqlFields(errors),
      serverMessage: str(first["message"]),
      requestId:
        (ext ? str(ext["requestId"]) : undefined) ??
        (rootExt ? str(rootExt["requestId"]) : undefined),
      supportId:
        (ext ? str(ext["supportId"]) : undefined) ??
        (rootExt ? str(rootExt["supportId"]) : undefined),
    };
  },
};
