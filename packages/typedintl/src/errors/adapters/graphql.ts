import { isArr, isObj, parseFieldPath, str } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { normalizeFields } from "../utils.js";

type Obj = Record<string, unknown>;

/** `str(obj[key])`, tolerating a missing object. */
const strField = (obj: Obj | undefined, key: string): string | undefined =>
  obj ? str(obj[key]) : undefined;

/** Input field path from `extensions.field` (string) or `extensions.path/argumentPath` (array). */
function extensionPath(extensions: Obj | undefined): (string | number)[] {
  const extField = strField(extensions, "field");
  if (extField !== undefined && extField.length > 0) return parseFieldPath(extField);
  const extPath = extensions ? (extensions["path"] ?? extensions["argumentPath"]) : undefined;
  return Array.isArray(extPath) ? parseFieldPath(extPath) : [];
}

/** Reads field errors from `extensions.fields` (first error) or per-error `extensions.field/path`. */
function parseGqlFields(errors: readonly unknown[]): NormalizedFieldError[] | undefined {
  const first = errors[0];
  if (isObj(first) && isObj(first["extensions"]) && first["extensions"]["fields"] !== undefined) {
    return normalizeFields(first["extensions"]["fields"]);
  }
  const out: NormalizedFieldError[] = [];
  for (const item of errors) {
    if (!isObj(item)) continue;
    const extensions = isObj(item["extensions"]) ? item["extensions"] : undefined;
    // Top-level `path` is the response path (e.g. ["createUser"]), never an input field.
    const path = extensionPath(extensions);
    if (path.length === 0) continue;
    out.push({
      path,
      code: strField(extensions, "code"),
      message: str(item["message"]),
      params: extensions && isObj(extensions["params"]) ? extensions["params"] : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

/** The `errors` list: the response's own, or the root object when it carries `extensions`. */
function pickErrors(raw: Obj): readonly unknown[] | undefined {
  if (isArr(raw["errors"])) return raw["errors"];
  return isObj(raw["extensions"]) ? [raw] : undefined;
}

/** HTTP status from `extensions.status` or `extensions.http.status`. */
function pickStatus(extensions: Obj | undefined): number | undefined {
  if (!extensions) return undefined;
  if (typeof extensions["status"] === "number") return extensions["status"];
  const http = isObj(extensions["http"]) ? extensions["http"] : undefined;
  return http && typeof http["status"] === "number" ? http["status"] : undefined;
}

/**
 * Wire adapter for GraphQL responses (`errors[].extensions.code / params / path`).
 *
 * @example
 * ```ts
 * const resolver = createErrorResolver({ intl, adapters: [graphqlAdapter] });
 * const { message } = resolver.resolve({
 *   errors: [{ message: "Nope", extensions: { code: "auth.expired", status: 401 } }],
 * });
 * ```
 */
export const graphqlAdapter: ErrorWireAdapter = {
  name: "graphql",
  parse(raw) {
    if (!isObj(raw)) return undefined;
    const errors = pickErrors(raw);
    const first = errors?.[0];
    if (errors === undefined || errors.length === 0 || !isObj(first)) return undefined;

    const extensions = isObj(first["extensions"]) ? first["extensions"] : undefined;
    const rootExtensions = isObj(raw["extensions"]) ? raw["extensions"] : undefined;

    return {
      code: strField(extensions, "code"),
      domain: strField(extensions, "domain"),
      status: pickStatus(extensions),
      params: extensions && isObj(extensions["params"]) ? extensions["params"] : undefined,
      fields: parseGqlFields(errors),
      serverMessage: str(first["message"]),
      requestId: strField(extensions, "requestId") ?? strField(rootExtensions, "requestId"),
      supportId: strField(extensions, "supportId") ?? strField(rootExtensions, "supportId"),
    };
  },
};
