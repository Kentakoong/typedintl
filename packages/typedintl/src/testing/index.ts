/**
 * `@typedintl/core/testing`: a translator stand-in for component tests. It echoes keys (or returns
 * fixture messages) instead of loading catalogs, so a test asserts which message a component asks
 * for without depending on its wording.
 *
 * @module
 */
import { isFn, isObj, own, primitiveStr, str } from "@typedintl/shared";
import { keyOf } from "../core/helpers.js";

/** Options for {@link createTranslationMock}. */
export interface TranslationMockOptions {
  /** Fixture messages keyed by path relative to `namespace`; other keys echo their path. */
  readonly messages?: Readonly<Record<string, string>> | undefined;
  /** Namespace of the translator under test (`useTranslations(namespace)`), stripped from keys. */
  readonly namespace?: string | undefined;
}

/** Values passed to a mocked call: `{name}` placeholders, and tag renderers. */
export type TranslationMockValues = Readonly<Record<string, unknown>>;

/** Values with no tag renderer: a call with these (or none) always returns a string. */
export type TranslationMockPlainValues = Readonly<
  Record<string, string | number | bigint | boolean | Date | null | undefined>
>;

/** A mocked translator: callable like `t`, with `.scope`. */
export interface TranslationMock {
  /**
   * The fixture message for `input`, else its path, with `{name}` placeholders filled in and each
   * `<tag>chunks</tag>` (or `<tag/>`) that has a renderer in `values` rendered by it, as `t` renders
   * tags. A plain string when no tag has a renderer, else the parts in order (React renders arrays).
   */
  (key: string, values?: TranslationMockPlainValues): string;
  (input: unknown, values?: TranslationMockValues): string | readonly unknown[];
  /** A mock for `t.scope(namespace)`: its keys are prefixed with `namespace`. */
  scope(namespace: string): TranslationMock;
  /**
   * Whether the message exists, as `t.has` answers: with fixture `messages`, whether one is at the
   * key; without them every key exists (each echoes its path).
   */
  has(input: unknown): boolean;
}

const PLACEHOLDER_RE = /\{(?<name>[A-Za-z0-9_]+)\}/gu;
const TAG_RE =
  /<(?<tag>[A-Za-z][\w-]*)\s*\/>|<(?<open>[A-Za-z][\w-]*)>(?<chunks>[\s\S]*?)<\/\k<open>>/gu;

/**
 * The path a mocked `t()` call resolves to: the key of a string, `msg()` descriptor or `($) => $.a.b`
 * selector, without the `namespace.` prefix.
 *
 * @param input - What the component passed to `t()`.
 * @param namespace - Namespace of the translator under test.
 * @returns The key relative to `namespace`.
 * @throws {TypeError} When `input` is not a key, descriptor or selector.
 * @example
 * ```ts
 * resolveTranslationMockPath(msg("auth.title"), "auth"); // "title"
 * ```
 */
export function resolveTranslationMockPath(input: unknown, namespace?: string): string {
  const path = keyOf(input);
  if (path.length === 0) {
    throw new TypeError("Translation mock input must be a key, a msg() descriptor or a selector");
  }
  const prefix = namespace === undefined || namespace.length === 0 ? "" : `${namespace}.`;
  return prefix.length > 0 && path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** `{name}` placeholders of `message` filled from `values`; missing or non-primitive ones are kept. */
function interpolate(message: string, values: TranslationMockValues | undefined): string {
  if (values === undefined) return message;
  return message.replaceAll(PLACEHOLDER_RE, (placeholder, name: string) => {
    // Strings, numbers, booleans and bigints are written out; anything else keeps the placeholder.
    return primitiveStr(own(values, name)) ?? placeholder;
  });
}

/** Params a `msg()` descriptor carries, overridden by `values`. */
function valuesOf(input: unknown, values: TranslationMockValues | undefined) {
  const params: unknown = isObj(input) ? own(input, "params") : undefined;
  return isObj(params) ? { ...params, ...values } : values;
}

/** `text` with each tag that has a renderer in `values` replaced by its output. */
function renderTags(text: string, values: TranslationMockValues | undefined) {
  const parts: unknown[] = [];
  let last = 0;
  let rendered = false;
  for (const match of text.matchAll(TAG_RE)) {
    const name = match.groups?.["tag"] ?? match.groups?.["open"] ?? "";
    const renderer: unknown = values === undefined ? undefined : own(values, name);
    if (!isFn(renderer)) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(renderer(match.groups?.["chunks"] ?? ""));
    last = match.index + match[0].length;
    rendered = true;
  }
  if (!rendered) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function mockAt(
  messages: Readonly<Record<string, string>> | undefined,
  namespace: string | undefined,
  prefix: string,
): TranslationMock {
  const pathOf = (input: unknown): string => {
    const path = resolveTranslationMockPath(input, namespace);
    return prefix + path;
  };
  const text = (input: unknown, values: TranslationMockValues | undefined): string => {
    const path = pathOf(input);
    return interpolate(
      (messages === undefined ? undefined : str(own(messages, path))) ?? path,
      values,
    );
  };
  function translate(key: string, values?: TranslationMockPlainValues): string;
  function translate(input: unknown, values?: TranslationMockValues): string | readonly unknown[];
  function translate(input: unknown, values?: TranslationMockValues): string | readonly unknown[] {
    const all = valuesOf(input, values);
    const message = text(input, all);
    // Only a call that passes a renderer scans for tags, so an echo stays one lookup.
    return all !== undefined && Object.values(all).some((value) => isFn(value))
      ? renderTags(message, all)
      : message;
  }
  return Object.assign(translate, {
    scope: (scope: string) => mockAt(messages, namespace, `${prefix}${scope}.`),
    has: (input: unknown) => messages === undefined || own(messages, pathOf(input)) !== undefined,
  });
}

/**
 * A translator for component tests, in place of the one `useTranslations` / `getTranslations`
 * returns. Each call returns the fixture message for the key (relative to `namespace`), or the key
 * itself, with `{name}` placeholders filled in and tags rendered by the given renderers, so tests
 * assert on keys instead of copy.
 *
 * @param options - Fixture `messages` and the `namespace` of the translator under test.
 * @returns The mocked translator.
 * @example
 * ```ts
 * vi.mock("@/i18n", () => ({
 *   useTranslations: (namespace?: string) => createTranslationMock({ namespace }),
 * }));
 * // In the component: t("title") -> "title"; t("hello", { name: "Ada" }) -> "hello"
 * const t = createTranslationMock({ messages: { hello: "Hello {name}" } });
 * t("hello", { name: "Ada" }); // "Hello Ada"
 * createTranslationMock({ messages: { help: "Read <b>this</b>" } })("help", { b: (c) => [c] });
 * // ["Read ", ["this"]]
 * ```
 */
export function createTranslationMock(options: TranslationMockOptions = {}): TranslationMock {
  return mockAt(options.messages, options.namespace, "");
}

/**
 * Formats `key` with `values` through a typed translator by its runtime string, as `t(key, values)`
 * renders it. For a test that sweeps every message of a catalog: its keys and values come from the
 * catalog itself, so no literal key type exists and `t`'s typed overloads cannot take them. Keep it
 * in tests; product code narrows a runtime key with `t.has(key)`.
 *
 * @param t - The translator under test (an instance's `t`, a scoped `t` or a React `t`).
 * @param key - A dotted key relative to the translator's namespace.
 * @param values - The message's params.
 * @returns What `t(key, values)` returns: a string, or rich-text parts when a tag has a renderer.
 * @example
 * ```ts
 * for (const [key, text] of flatten(messages)) translateByKey(view.t, key, sampleValues(text));
 * ```
 */
export function translateByKey(
  t: (...args: never[]) => unknown,
  key: string,
  values?: TranslationMockValues,
): unknown {
  return Reflect.apply(t, undefined, values === undefined ? [key] : [key, values]);
}
