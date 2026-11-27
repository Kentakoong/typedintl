import { isObj, isSafeKey, remapPath, str } from "@typedintl/shared";
import type {
  ApiErrorPayload,
  ApplyApiErrorsOptions,
  PathStyle,
  ServerValidateOptions,
  TanStackErrorMap,
  TanStackFormLike,
} from "./types.js";

const toVal = (x: Record<string, unknown>, root?: boolean): unknown => {
  const m = str(x["message"]);
  if ((x["translated"] === true || x["bracketPath"] !== undefined) && m !== undefined) {
    return { message: m, translated: true };
  }
  const c = str(x["code"]);
  if (root === true) {
    if (c !== undefined && c.length > 0) {
      return isObj(x["params"]) ? { code: c, params: x["params"] } : { code: c };
    }
    return m;
  }
  return (c !== undefined && c.length > 0) || (x["kind"] !== undefined && x["type"] !== undefined)
    ? x
    : (m ?? x);
};

export function extractPayload(
  p: ApiErrorPayload,
  style: PathStyle,
  opts?: ServerValidateOptions,
): TanStackErrorMap {
  const fields: Record<string, unknown> = {};
  const flds = p.fields ?? p.issues;
  const put = (raw: unknown, v: unknown) => {
    const k = remapPath(raw, style, opts?.fieldMap);
    if (k.length > 0 && v !== undefined) fields[k] = v;
  };
  if (Array.isArray(flds)) {
    for (const f of flds) {
      if (isObj(f)) put(f["path"] ?? f["bracketPath"], toVal(f));
    }
  } else if (isObj(flds)) {
    for (const k of Object.keys(flds)) {
      if (isSafeKey(k)) put(k, flds[k]);
    }
  }
  const rootRecord: Record<string, unknown> = {
    code: p.code,
    params: p.params,
    message: p.message,
    translated: p.translated,
  };
  const form = p.form ?? toVal(rootRecord, true);
  return form === undefined ? { fields } : { form, fields };
}

/** Convert an API error payload into a TanStack Start `createServerValidate` error map. */
export const toServerValidateResult = (
  payload: ApiErrorPayload,
  options?: ServerValidateOptions,
): TanStackErrorMap => extractPayload(payload, "bracket", options);

/** Apply API field and form errors to a TanStack Form instance via `setErrorMap`. */
export function applyApiErrors(
  form: TanStackFormLike,
  payload: ApiErrorPayload,
  options?: ApplyApiErrorsOptions,
): TanStackErrorMap {
  const map = extractPayload(payload, "bracket", options);
  form.setErrorMap({ [options?.channel ?? "onServer"]: map });
  return map;
}
