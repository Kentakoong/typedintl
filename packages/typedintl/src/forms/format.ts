import { isFn, isObj, primitiveStr, str } from "@typedintl/shared";
import { TI_PREFIX } from "./codec.js";
import { mapStandardIssue } from "./mappers.js";
import type {
  FormErrorFormatter,
  FormTranslators,
  IssueMapOptions,
  UntranslatedFormError,
} from "./types.js";

/** Translates `key`; `""` means missing (probed via `translate.has` / `has` when present, else by the echoed key, plain or scoped). */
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
  return present === undefined && echoesKey(result, key) ? "" : result;
}

/** Whether `result` is the key a missing message echoes: `key`, or a scoped `t`'s full `ns.key`. */
const echoesKey = (result: string, key: string): boolean =>
  result === key || result.endsWith(`.${key}`);

/** The first translator's text for `key` (see {@link callTranslator}); `""` when none has it. */
function callTranslators(
  translators: readonly unknown[],
  key: string,
  params: Record<string, unknown> | undefined,
  has: unknown,
): string {
  for (const translate of translators) {
    const text = callTranslator(translate, key, params, has);
    if (text.length > 0) return text;
  }
  return "";
}

/** The first translator's text for a code (see {@link translateCode}); `""` when none has it. */
function translateCodeIn(
  translators: readonly unknown[],
  code: string,
  params: Record<string, unknown> | undefined,
  options: IssueMapOptions | undefined,
): string {
  for (const translate of translators) {
    const text = translateCode(translate, code, params, options);
    if (text.length > 0) return text;
  }
  return "";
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
 * @param t - Translator used for codes (typically `intl.t`), or several, tried in order: the first
 *   that has the code translates it (a page's `t`, then a shared namespace's).
 * @param options - Issue mapping options (`prefix`, `namespace`, `has`, `untranslated`,
 *   `onUntranslated`).
 * @returns The display message; for an error with no translation, what `onUntranslated` returns,
 *   else (`untranslated: "show"`, the default outside production) the library message, then the
 *   code; with `"hide"` an empty string; by default in production the translated
 *   `<prefix>.invalid` message, else an empty string.
 * @example
 * ```ts
 * formatError({ code: "too_small", path: ["name"], minimum: 3, message: "Too short" }, intl.t);
 * formatError(issue, [t, tShared]); // the page's namespace first, then the shared one
 * ```
 */
export function formatError(error: unknown, t: FormTranslators, options?: IssueMapOptions): string {
  if (error == null || error === false || error === "") return "";
  if (Array.isArray(error)) return formatError(error[0], t, options);
  const translators: readonly unknown[] = Array.isArray(t) ? t : [t];
  const direct = formatDirect(error, translators, options?.has);
  if (direct !== undefined) return directText(error, direct, translators, options);
  if (isObj(error) && !isIssueLike(error)) return "";
  return formatMapped(error, translators, options);
}

/** The text of an error {@link formatDirect} read: untranslated when it is plain or a missing key. */
function directText(
  error: unknown,
  direct: DirectText,
  translators: readonly unknown[],
  options: IssueMapOptions | undefined,
): string {
  if (direct.kind === "final") return direct.text;
  if (direct.kind === "plain") {
    if (direct.text.length === 0) return "";
    return untranslated(translators, options, { error, code: undefined, text: direct.text });
  }
  if (direct.text.length > 0) return direct.text;
  // An encoded key with no translation follows `untranslated` like any other error: its key in
  // development, the generic message in production.
  return untranslated(translators, options, { error, code: direct.code, text: direct.code });
}

/**
 * The text of an error with no translation: what `onUntranslated` returns, else its own text
 * (`untranslated: "show"`, the default outside production), `""` (`"hide"`), or by default in
 * production the translated `<prefix>.invalid` message, `""` when there is none.
 */
function untranslated(
  translators: readonly unknown[],
  options: IssueMapOptions | undefined,
  found: UntranslatedFormError,
): string {
  const custom = options?.onUntranslated?.(found);
  if (custom !== undefined) return custom;
  const mode = options?.untranslated;
  if (mode === "show" || (mode === undefined && !isProduction())) return found.text;
  if (mode === "hide") return "";
  return translateCodeIn(translators, `${options?.prefix ?? "validation"}.invalid`, {}, options);
}

/**
 * Whether this is a production build. `process.env.NODE_ENV` is read as written, so bundlers
 * replace it on every platform (a browser build has no `process`); where nothing replaced it and
 * there is no `process`, the build counts as production, so a user never sees untranslated text.
 */
function isProduction(): boolean {
  try {
    return process.env.NODE_ENV === "production";
  } catch {
    return true;
  }
}

/**
 * Whether an object reads as an issue: it names a `message`, a `code` or a Valibot `type`. Any
 * other object (a form library's own marker in a field's errors) is unusable input, not a
 * code-less issue, so it never falls back to `<prefix>.invalid`.
 */
function isIssueLike(error: Record<string, unknown>): boolean {
  return (
    str(error["message"]) !== undefined ||
    str(error["code"]) !== undefined ||
    str(error["type"]) !== undefined
  );
}

/** A mapped error's text: its render entry or translation, else what {@link untranslated} gives. */
function formatMapped(
  error: unknown,
  translators: readonly unknown[],
  options: IssueMapOptions | undefined,
): string {
  const mapped = mapStandardIssue(error, options);
  const translated =
    renderCode(options?.render, mapped.code, mapped.params) ??
    translateCodeIn(translators, mapped.code, mapped.params, options);
  if (translated.length > 0) return translated;
  const text =
    mapped.message !== undefined && mapped.message.length > 0 ? mapped.message : mapped.code;
  return untranslated(translators, options, { error, code: mapped.code, text });
}

/** A `render` entry's text for `code` (own entries only); `undefined` when there is none. */
function renderCode(
  render: IssueMapOptions["render"],
  code: string,
  params: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
  if (render === undefined || !Object.hasOwn(render, code)) return undefined;
  return render[code]?.(params ?? {}) ?? "";
}

/**
 * What `error` reads as without mapping it: a plain string or primitive (`plain`, untranslated),
 * an already-translated message (`final`), an encoded-key object (`encoded`, translated or `""`);
 * `undefined` for an encoded string or an issue, which `formatError` maps to a code.
 */
type DirectText =
  | { readonly kind: "plain"; readonly text: string }
  | { readonly kind: "final"; readonly text: string }
  | { readonly kind: "encoded"; readonly code: string; readonly text: string };

function formatDirect(
  error: unknown,
  translators: readonly unknown[],
  has: unknown,
): DirectText | undefined {
  if (typeof error === "string") {
    return error.startsWith(TI_PREFIX) ? undefined : { kind: "plain", text: error };
  }
  if (!isObj(error)) return { kind: "plain", text: primitiveStr(error) ?? "" };
  const message = str(error["message"]);
  if (error["translated"] === true && message !== undefined)
    return { kind: "final", text: message };
  const key = str(error["key"]);
  if (error["$typedintl"] === undefined || key === undefined) return undefined;
  const params = isObj(error["params"]) ? error["params"] : undefined;
  return { kind: "encoded", code: key, text: callTranslators(translators, key, params, has) };
}

/**
 * Create a bound formatter `(error) => formatError(error, t, options)`.
 *
 * @param t - Translator used for codes, or several, tried in order: the first that has an
 *   error's code translates it, and an error none has goes to `onUntranslated` / `untranslated`.
 *   Each error is mapped once.
 * @param options - Issue mapping options (`prefix`, `namespace`, `untranslated`, ...).
 * @returns A function formatting one error.
 * @example
 * ```ts
 * // A form whose schema raises codes of its page's namespace and of a shared one.
 * const translateError = createFormErrorFormatter([t, tShared], { namespace: "" });
 * ```
 */
export const createFormErrorFormatter =
  (t: FormTranslators, options?: IssueMapOptions): FormErrorFormatter =>
  (error: unknown): string =>
    formatError(error, t, options);
