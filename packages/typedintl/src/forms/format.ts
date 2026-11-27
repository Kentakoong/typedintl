import { isFn, isObj, primitiveStr, str } from "@typedintl/shared";
import { TI_PREFIX } from "./codec.js";
import { mapStandardIssue } from "./mappers.js";
import type { FormTranslator, IssueMapOptions } from "./types.js";

/** Translates `key`; `""` means missing (probed via `translate.has` / `has` when present, else by echoed key). */
function callTranslator(
  translate: unknown,
  key: string,
  params?: Record<string, unknown>,
  has?: unknown,
): string {
  if (!isFn(translate)) return "";
  const hasMethod: unknown = Reflect.get(translate, "has") ?? has;
  const present = isFn(hasMethod) ? hasMethod.call(translate, key) === true : undefined;
  if (present === false) return "";
  const result = translate(key, params);
  if (typeof result !== "string") return "";
  return present === undefined && result === key ? "" : result;
}

/**
 * Translates a code as `<namespace>.<code>`, then as `<code>`, then as `<namespace>.<code>.message`
 * (error-contract catalogs); `""` when none exists. Library issue codes (`<prefix>.*`, e.g.
 * `validation.too_small`) skip the first lookup.
 */
function translateCode(
  translate: unknown,
  code: string,
  params: Record<string, unknown> | undefined,
  options: IssueMapOptions | undefined,
): string {
  const namespace = options?.namespace ?? "errors";
  if (
    namespace.length > 0 &&
    !code.startsWith(`${namespace}.`) &&
    !code.startsWith(`${options?.prefix ?? "validation"}.`)
  ) {
    const text = callTranslator(translate, `${namespace}.${code}`, params, options?.has);
    if (text.length > 0) return text;
  }
  const text = callTranslator(translate, code, params, options?.has);
  if (text.length > 0 || namespace.length === 0 || code.startsWith(`${namespace}.`)) return text;
  // Error-contract catalogs keep a code's copy at `<namespace>.<code>.message`.
  return callTranslator(translate, `${namespace}.${code}.message`, params, options?.has);
}

/**
 * Format a raw Standard Schema issue, TypedIntlError, `\u001Eti:` string, translated server error, or plain string.
 * Never throws; unusable input yields an empty string.
 *
 * @param error - Error of any supported shape; arrays use their first element.
 * @param t - Translator used for codes (typically `intl.t`).
 * @param options - Issue mapping options (`prefix`, `namespace`, `has`).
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
    const direct = formatEncodedObject(error, translate, options?.has);
    if (direct !== undefined) return direct;
  } else {
    return primitiveStr(error) ?? "";
  }
  const mapped = mapStandardIssue(error, options);
  const translated = translateCode(translate, mapped.code, mapped.params, options);
  if (translated.length > 0) return translated;
  if (mapped.message !== undefined && mapped.message.length > 0) return mapped.message;
  return mapped.code;
}

/** Already-translated or encoded-key objects resolve directly; anything else is `undefined`. */
function formatEncodedObject(
  error: Record<string, unknown>,
  translate: unknown,
  has: unknown,
): string | undefined {
  const message = str(error["message"]);
  if (error["translated"] === true && message !== undefined) return message;
  const key = str(error["key"]);
  if (error["$typedintl"] === undefined || key === undefined) return undefined;
  const params = isObj(error["params"]) ? error["params"] : undefined;
  return callTranslator(translate, key, params, has);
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
