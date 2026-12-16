import { isObj, isSafeKey, remapPath, str } from "@typedintl/shared";
import type {
  ApiErrorPayload,
  ApplyApiErrorsOptions,
  PathStyle,
  ServerValidateOptions,
  TanStackErrorMap,
  TanStackFormLike,
} from "./types.js";

/**
 * Whether a record's `message` is final copy: it says `translated: true`, or it is a resolved field
 * error (`bracketPath`) whose message came from the catalog. A resolved field error with an empty
 * `key` carries the server's own text (`allowServerMessage`), which stays untranslated, so
 * `untranslated: "hide"` hides it.
 */
const isTranslatedRecord = (record: Record<string, unknown>): boolean =>
  record["translated"] === true || (record["bracketPath"] !== undefined && record["key"] !== "");

/**
 * Converts one API error record into the value stored in the error map: a final
 * `{ message, translated }`, a `{ code, params }` descriptor, or the raw record.
 * `isRoot` selects the form-level shape, which never keeps the raw record.
 */
const toErrorValue = (record: Record<string, unknown>, isRoot?: boolean): unknown => {
  const message = str(record["message"]);
  if (isTranslatedRecord(record) && message !== undefined) {
    return { message, translated: true };
  }
  const code = str(record["code"]);
  if (isRoot === true) {
    if (code !== undefined && code.length > 0) {
      return isObj(record["params"]) ? { code, params: record["params"] } : { code };
    }
    return message;
  }
  return (code !== undefined && code.length > 0) ||
    (record["kind"] !== undefined && record["type"] !== undefined)
    ? record
    : (message ?? record);
};

/**
 * Splits an API payload into a form-level error and per-field errors.
 *
 * @param payload - API error payload.
 * @param style - Field name style: `"bracket"` for TanStack, `"dot"` for React Hook Form.
 * @param options - Optional `fieldMap`.
 * @returns The form error (when any) and field errors keyed by field name.
 */
export function extractPayload(
  payload: ApiErrorPayload,
  style: PathStyle,
  options?: ServerValidateOptions,
): TanStackErrorMap {
  const fields: Record<string, unknown> = {};
  const rawFields = payload.fields ?? payload.issues;
  let pathForm: unknown;
  // Empty-path errors (e.g. tRPC formErrors) are form-level; first error per path wins.
  const put = (rawPath: unknown, value: unknown) => {
    if (value === undefined) return;
    const name = remapPath(rawPath, style, options?.fieldMap);
    if (name.length === 0) pathForm ??= value;
    else if (!Object.hasOwn(fields, name)) fields[name] = value;
  };
  if (Array.isArray(rawFields)) {
    for (const field of rawFields) {
      if (isObj(field)) put(field["path"] ?? field["bracketPath"], toErrorValue(field));
    }
  } else if (isObj(rawFields)) {
    for (const path of Object.keys(rawFields)) {
      if (isSafeKey(path)) put(path, rawFields[path]);
    }
  }
  const rootRecord: Record<string, unknown> = {
    code: payload.code,
    params: payload.params,
    message: payload.message,
    translated: payload.translated,
  };
  const form = payload.form ?? toErrorValue(rootRecord, true) ?? pathForm;
  return form === undefined ? { fields } : { form, fields };
}

/**
 * Convert an API error payload into a TanStack Start `createServerValidate` error map.
 *
 * @param payload - API error payload.
 * @param options - Optional `fieldMap`.
 * @returns `{ form?, fields }` with bracket-notation field names.
 */
export const toServerValidateResult = (
  payload: ApiErrorPayload,
  options?: ServerValidateOptions,
): TanStackErrorMap => extractPayload(payload, "bracket", options);

/**
 * Apply API field and form errors to a TanStack Form instance via `setErrorMap`.
 *
 * @param form - TanStack Form instance (anything with `setErrorMap`).
 * @param payload - API error payload.
 * @param options - `fieldMap` and the target `channel`.
 * @returns The error map that was applied.
 * @example
 * ```ts
 * const response = await fetch("/api/signup", { method: "POST", body });
 * if (!response.ok) applyApiErrors(form, await response.json(), { fieldMap: { user_email: "email" } });
 * ```
 */
export function applyApiErrors(
  form: TanStackFormLike,
  payload: ApiErrorPayload,
  options?: ApplyApiErrorsOptions,
): TanStackErrorMap {
  const errorMap = extractPayload(payload, "bracket", options);
  form.setErrorMap({ [options?.channel ?? "onServer"]: errorMap });
  return errorMap;
}

/**
 * Alias of {@link applyApiErrors}, matching the `apply<Library>ApiErrors` naming.
 *
 * @see applyApiErrors
 */
export const applyTanStackApiErrors: typeof applyApiErrors = applyApiErrors;
