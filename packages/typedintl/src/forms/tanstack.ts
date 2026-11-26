import { isObj, remapPath, str } from "@typedintl/shared";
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
  if ((x["translated"] || x["bracketPath"]) && m !== undefined) {
    return { message: m, translated: true };
  }
  const c = str(x["code"]);
  return root
    ? c
      ? isObj(x["params"])
        ? { code: c, params: x["params"] }
        : { code: c }
      : m
    : c || (x["kind"] && x["type"])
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
    const k = remapPath(raw as string, style, opts?.fieldMap);
    if (k && v !== undefined) fields[k] = v;
  };
  if (Array.isArray(flds)) {
    for (const f of flds) if (isObj(f)) put(f["path"] ?? f["bracketPath"], toVal(f));
  } else if (isObj(flds)) {
    for (const k in flds) put(k, flds[k]);
  }
  const form = p.form ?? toVal(p as Record<string, unknown>, true);
  return form !== undefined ? { form, fields } : { fields };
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
