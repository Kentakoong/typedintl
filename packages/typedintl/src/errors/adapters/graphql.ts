import { isObj, parseFieldPath } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { normalizeFields } from "../utils.js";

function parseGqlFields(errors: readonly unknown[]): NormalizedFieldError[] | undefined {
  const first = errors[0];
  if (isObj(first) && isObj(first["extensions"]) && first["extensions"]["fields"]) {
    return normalizeFields(first["extensions"]["fields"]);
  }
  const out: NormalizedFieldError[] = [];
  for (const item of errors) {
    if (!isObj(item)) continue;
    const ext = isObj(item["extensions"]) ? item["extensions"] : undefined;
    const extField = ext && typeof ext["field"] === "string" ? ext["field"] : undefined;
    const path = extField
      ? parseFieldPath(extField)
      : Array.isArray(item["path"])
        ? parseFieldPath(
            item["path"].filter(
              (s): s is string | number => typeof s === "string" || typeof s === "number",
            ),
          )
        : [];
    if (!path.length) continue;
    out.push({
      path,
      code: ext && typeof ext["code"] === "string" ? ext["code"] : undefined,
      message: typeof item["message"] === "string" ? item["message"] : undefined,
      params: ext && isObj(ext["params"]) ? ext["params"] : undefined,
    });
  }
  return out.length ? out : undefined;
}

/** Wire adapter for GraphQL responses (`errors[].extensions.code / params / path`). */
export const graphqlAdapter: ErrorWireAdapter = {
  name: "graphql",
  parse(raw) {
    if (!isObj(raw)) return undefined;
    const errors = Array.isArray(raw["errors"])
      ? raw["errors"]
      : isObj(raw["extensions"])
        ? [raw]
        : undefined;
    if (!errors?.length || !isObj(errors[0])) return undefined;

    const first = errors[0];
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
      code: ext && typeof ext["code"] === "string" ? ext["code"] : undefined,
      domain: ext && typeof ext["domain"] === "string" ? ext["domain"] : undefined,
      status,
      params: ext && isObj(ext["params"]) ? ext["params"] : undefined,
      fields: parseGqlFields(errors),
      serverMessage: typeof first["message"] === "string" ? first["message"] : undefined,
      requestId:
        ext && typeof ext["requestId"] === "string"
          ? ext["requestId"]
          : rootExt && typeof rootExt["requestId"] === "string"
            ? rootExt["requestId"]
            : undefined,
      supportId:
        ext && typeof ext["supportId"] === "string"
          ? ext["supportId"]
          : rootExt && typeof rootExt["supportId"] === "string"
            ? rootExt["supportId"]
            : undefined,
    };
  },
};
