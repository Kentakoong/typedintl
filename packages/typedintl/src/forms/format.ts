import { isFn, isObj, primitiveStr, str } from "@typedintl/shared";
import { TI_PREFIX } from "./codec.js";
import { mapStandardIssue } from "./mappers.js";
import type { FormTranslator, IssueMapOptions } from "./types.js";

/** Translates `key`; `""` means missing (probed via `translate.has` when present, else by echoed key). */
function callTranslator(translate: unknown, key: string, params?: Record<string, unknown>): string {
  if (!isFn(translate)) return "";
  const hasMethod: unknown = Reflect.get(translate, "has");
  const present = isFn(hasMethod) ? hasMethod.call(translate, key) === true : undefined;
  if (present === false) return "";
  const result = translate(key, params);
  if (typeof result !== "string") return "";
  return present === undefined && result === key ? "" : result;
}

/**
 * Format a raw Standard Schema issue, TypedIntlError, `\u001Eti:` string, translated server error, or plain string.
 * Never throws; unusable input yields an empty string.
 *
 * @param error - Error of any supported shape; arrays use their first element.
 * @param t - Translator used for codes (typically `intl.t`).
 * @param options - Issue mapping options (`prefix`).
 * @returns The display message; falls back to the library message, then the code.
 * @example
 * ```ts
 * formatError({ code: "too_small", path: ["name"], minimum: 3, message: "Too short" }, intl.t);
 * ```
 */
export function formatError(error: unknown, t: FormTranslator, options?: IssueMapOptions): string {
  if (error == null || error === false || error === "") return "";
  if (Array.isArray(error)) return formatError(error[0], t, options);
  const translate: unknown = t;
  if (typeof error === "string") {
    if (!error.startsWith(TI_PREFIX)) return error;
  } else if (isObj(error)) {
    const direct = formatEncodedObject(error, translate);
    if (direct !== undefined) return direct;
  } else {
    return primitiveStr(error) ?? "";
  }
  const mapped = mapStandardIssue(error, options);
  const translated = callTranslator(translate, mapped.code, mapped.params);
  if (translated.length > 0) return translated;
  if (mapped.message !== undefined && mapped.message.length > 0) return mapped.message;
  return mapped.code;
}

/** Already-translated or encoded-key objects resolve directly; anything else is `undefined`. */
function formatEncodedObject(
  error: Record<string, unknown>,
  translate: unknown,
): string | undefined {
  const message = str(error["message"]);
  if (error["translated"] === true && message !== undefined) return message;
  const key = str(error["key"]);
  if (error["$typedintl"] === undefined || key === undefined) return undefined;
  const params = isObj(error["params"]) ? error["params"] : undefined;
  return callTranslator(translate, key, params);
}

/**
 * Create a bound formatter `(error) => formatError(error, t, options)`.
 *
 * @param t - Translator used for codes.
 * @param options - Issue mapping options (`prefix`).
 * @returns A function formatting one error.
 */
export const createFormErrorFormatter =
  (t: FormTranslator, options?: IssueMapOptions) =>
  (error: unknown): string =>
    formatError(error, t, options);
