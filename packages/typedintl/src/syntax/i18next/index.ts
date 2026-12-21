// Imported from the root entry, not `../../core/types.js`: the `declare module` augmentation below
// only applies in a program that has loaded the root, and this import makes the published file load it.
import type {
  FormatContext,
  LeafPaths,
  LookupPath,
  ParamKind,
  SyntaxAdapter,
} from "@typedintl/core";
import { isSafeKey, own, primitiveStr } from "@typedintl/shared";
import type { Prettify, Trim } from "../../core/types.js";
import { selectPlural } from "../../intl/plural.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** Every `{{…}}` placeholder body of `S`, untrimmed (`" price, currency "`). */
type RawPlaceholders<S extends string> = S extends `${string}{{${infer K}}}${infer Rest}`
  ? (K extends `${string}{{${string}` ? never : K) | RawPlaceholders<Rest>
  : never;

/** Param name of a placeholder body: the text before a `,` format, trimmed. */
type PlaceholderName<K extends string> = Trim<K extends `${infer N},${string}` ? N : K>;

/**
 * The typed uses of param `N` among placeholder bodies `K`, each as a function of its value: dates
 * for a `datetime` format, strings and numbers for any other, and strings and numbers for a plain
 * `{{count}}` too. `count` is the number that picks a plural form, and a message cannot tell
 * whether it is one (`item_one` called by its own key is), so only a plural key asks for a number
 * ({@link I18nextPluralKeys}); the development param check takes the same. Every other plain use
 * is left out.
 */
type TypedUses<K extends string, N extends string> = K extends `${infer Name},${infer F}`
  ? Trim<Name> extends N
    ? (
        value: Trim<F> extends `datetime${string}` ? Date | number | string : string | number,
      ) => void
    : never
  : Trim<K> extends N & "count"
    ? (value: string | number) => void
    : never;

/**
 * Value of param `N`: what every typed use of it takes (their intersection, as in ICU), or a
 * `string` when it is only ever printed plain.
 */
type PlaceholderValue<K extends string, N extends string> = [TypedUses<K, N>] extends [never]
  ? string
  : [TypedUses<K, N>] extends [(value: infer R) => void]
    ? R
    : never;

/**
 * Params of an i18next message: a plain `{{name}}` placeholder takes a `string`; `{{count}}` takes
 * a `string | number`, and a `number` through a plural key. A formatted placeholder is named by
 * the text before its comma (`{{price, currency(EUR)}}` needs `price`) and takes a
 * `string | number`; a `datetime` one also takes a `Date`. A placeholder used in more than one way
 * takes what all its typed uses take; a plain use beside a format adds nothing.
 */
export type ParseI18nextParams<S extends string> = string extends S
  ? { readonly [key: string]: unknown }
  : [PlaceholderName<RawPlaceholders<S>>] extends [""]
    ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
      Record<never, never>
    : {
        readonly [N in Exclude<PlaceholderName<RawPlaceholders<S>>, "">]: PlaceholderValue<
          RawPlaceholders<S>,
          N
        >;
      };

type PluralSuffix = "zero" | "one" | "two" | "few" | "many" | "other";

type PluralBase<P> = P extends `${infer Base}_${PluralSuffix}` ? Base : never;
type OrdinalBase<P> = P extends `${infer Base}_ordinal_${PluralSuffix}` ? Base : never;

/** `ordinal`: required for an ordinal-only group, optional when the base has cardinal forms too. */
type OrdinalParam<B extends string, Leaves> = [B] extends [OrdinalBase<Leaves>]
  ? `${B}_other` extends Leaves
    ? { readonly ordinal?: boolean }
    : { readonly ordinal: true }
  : unknown;

/**
 * Plural base keys (`item` for `item_one` / `item_other`, `place` for `place_ordinal_one` /
 * `place_ordinal_other`) that are not catalog leaves themselves, mapped to `count: number` (plus
 * `ordinal: true` for ordinal groups) and the merged params of every plural variant.
 */
export type I18nextPluralKeys<TCatalog> = {
  readonly [
    B in Exclude<
      PluralBase<LeafPaths<TCatalog>> | OrdinalBase<LeafPaths<TCatalog>>,
      LeafPaths<TCatalog>
    >
  ]: Prettify<
    { readonly count: number } & OrdinalParam<B, LeafPaths<TCatalog>> &
      Omit<
        ParseI18nextParams<
          LookupPath<
            TCatalog,
            Extract<LeafPaths<TCatalog>, `${B}_${PluralSuffix}` | `${B}_ordinal_${PluralSuffix}`>
          > &
            string
        >,
        "count" | "ordinal"
      >
  >;
};

declare module "@typedintl/core" {
  interface SyntaxParamMap<S extends string> {
    i18next: ParseI18nextParams<S>;
  }
  interface SyntaxKeyMap<TCatalog> {
    i18next: I18nextPluralKeys<TCatalog>;
  }
}

const I18NEXT_RE = /\{\{([^{}]+)\}\}/gu;
/** `name(options)` of a placeholder format: `currency(EUR)`, `number(minimumFractionDigits: 2)`. */
const FORMAT_RE = /^(\w+)\s*(?:\((.*)\))?$/su;
/** Default of {@link I18nextSyntaxOptions.cacheSize}. */
const MAX_FORMATTERS = 256;

/** Options of {@link createI18nextSyntax}. */
export interface I18nextSyntaxOptions {
  /**
   * Maximum number of `Intl` formatters (one per locale, time zone and placeholder format) kept by
   * this adapter; past it the cache is emptied and refilled on use. `0` keeps none.
   *
   * @default 256
   */
  readonly cacheSize?: number | undefined;
}

type Formatter = Intl.NumberFormat | Intl.DateTimeFormat;

/** `key: value; key: value` options, numbers and booleans converted; a bare value is `currency`. */
function parseOptions(raw: string | undefined): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const entry of raw?.split(";") ?? []) {
    const colon = entry.indexOf(":");
    const key = colon === -1 ? "currency" : entry.slice(0, colon).trim();
    const text = entry.slice(colon + 1).trim();
    if (key.length === 0 || text.length === 0 || key === "__proto__") continue;
    const num = Number(text);
    if (text === "true" || text === "false") options[key] = text === "true";
    else options[key] = Number.isNaN(num) ? text : num;
  }
  return options;
}

/** The `Intl` formatter of a placeholder format, or `undefined` for an unknown one. */
function createFormatter(
  format: string,
  locale: string,
  timeZone: string | undefined,
): Formatter | undefined {
  const [, name, args] = FORMAT_RE.exec(format) ?? [];
  const options = parseOptions(args);
  if (name === "number") return new Intl.NumberFormat(locale, options);
  // Without a currency code there is nothing to format with: the value stays as it is.
  if (name === "currency") {
    return typeof options["currency"] === "string"
      ? new Intl.NumberFormat(locale, { ...options, style: "currency" })
      : undefined;
  }
  if (name === "datetime") {
    return new Intl.DateTimeFormat(
      locale,
      timeZone === undefined ? options : { timeZone, ...options },
    );
  }
  return undefined;
}

/** Epoch milliseconds of a date value, or `undefined`. */
function toTime(value: unknown): number | undefined {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return new Date(value).getTime();
  return typeof value === "number" ? value : undefined;
}

/**
 * Development only (`SyntaxAdapter.paramKinds`): a `datetime` placeholder takes a date, number or
 * string, any other a string or number (a placeholder used both ways, the latter).
 */
function i18nextParamKinds(template: string): Record<string, ParamKind> {
  const kinds: Record<string, ParamKind> = {};
  for (const [, body = ""] of template.matchAll(I18NEXT_RE)) {
    const comma = body.indexOf(",");
    const name = (comma === -1 ? body : body.slice(0, comma)).trim();
    if (name.length === 0 || !isSafeKey(name)) continue;
    const kind =
      comma !== -1 &&
      body
        .slice(comma + 1)
        .trim()
        .startsWith("datetime")
        ? "value"
        : "text";
    kinds[name] = kinds[name] === undefined || kinds[name] === kind ? kind : "text";
  }
  return kinds;
}

/**
 * Create an i18next-compatible syntax adapter: `{{var}}` interpolation, `{{var, format}}`
 * formatting and `_zero`/`_one`/`_two`/`_few`/`_many`/`_other` plural keys selected by a numeric
 * `count` param (`_ordinal_<category>` keys with `ordinal: true`).
 *
 * Formats (i18next's built-in names): `number` and `number(minimumFractionDigits: 2)`,
 * `currency(EUR)` or `currency(currency: EUR)`, `datetime` and `datetime(dateStyle: short)` (in
 * the instance's `timeZone`), all through `Intl` in the message's locale. A format this adapter
 * does not know (`relativetime`, `list`, custom formatters), a `currency` without a code, and a
 * value of the wrong type leave the value unformatted.
 *
 * Not supported: context keys (`friend_male` with `context`), nesting (`$t(key)`),
 * `formatParams` options, the unescaped `{{- var}}` prefix and custom interpolation prefixes.
 *
 * Most apps use the shared {@link i18nextSyntax}; create one for its own formatter cache or a
 * different `cacheSize`.
 *
 * @param options - Formatter cache size.
 * @returns A `SyntaxAdapter<"i18next">`; each instance owns its formatter cache.
 * @throws Never; `format` leaves unknown placeholders verbatim. Invalid format options (an
 * unknown currency code) throw from `format`, which `createIntl` reports as a format error.
 * @example
 * ```ts
 * const intl = createIntl({
 *   defaultLocale: "en",
 *   locales: { en: { item_one: "{{count}} item", item_other: "{{count}} items" } },
 *   syntax: createI18nextSyntax({ cacheSize: 64 }),
 * });
 * intl.t("item", { count: 2 }); // "2 items"
 * ```
 */
export function createI18nextSyntax(options?: I18nextSyntaxOptions): SyntaxAdapter<"i18next"> {
  const cacheSize = options?.cacheSize ?? MAX_FORMATTERS;
  const formatters = new Map<string, Formatter | undefined>();
  const formatValue = (
    value: unknown,
    format: string,
    locale: string,
    context: FormatContext | undefined,
  ): string | undefined => {
    const id = `${locale}\0${context?.timeZone ?? ""}\0${format}`;
    let formatter = formatters.get(id);
    if (formatter === undefined && !formatters.has(id)) {
      formatter = createFormatter(format, locale, context?.timeZone);
      if (formatters.size >= cacheSize) formatters.clear();
      if (cacheSize > 0) formatters.set(id, formatter);
    }
    if (formatter instanceof Intl.DateTimeFormat) {
      const time = toTime(value);
      return time === undefined || Number.isNaN(time) ? undefined : formatter.format(time);
    }
    return formatter !== undefined && (typeof value === "number" || typeof value === "bigint")
      ? formatter.format(value)
      : undefined;
  };
  const adapter: SyntaxAdapter<"i18next"> = {
    id: "i18next",
    resolveKey(key, locale, params, has) {
      const n = own(params, "count");
      if (typeof n !== "number") return undefined;
      if (own(params, "ordinal") === true) {
        const ordinal = `${key}_ordinal_${selectPlural(locale, n, "ordinal")}`;
        if (has(ordinal)) return ordinal;
        return has(`${key}_ordinal_other`) ? `${key}_ordinal_other` : undefined;
      }
      if (n === 0 && has(`${key}_zero`)) return `${key}_zero`;
      const c = `${key}_${selectPlural(locale, n)}`;
      if (has(c)) return c;
      return has(`${key}_other`) ? `${key}_other` : undefined;
    },
    format(template, params, locale, context) {
      if (!params) return template;
      return template.replaceAll(I18NEXT_RE, (m, body: string) => {
        const comma = body.indexOf(",");
        const value = own(params, (comma === -1 ? body : body.slice(0, comma)).trim());
        const formatted =
          comma === -1
            ? undefined
            : formatValue(value, body.slice(comma + 1).trim(), locale, context);
        return formatted ?? primitiveStr(value) ?? m;
      });
    },
  };
  // Development only: production builds drop the statement whole, with `i18nextParamKinds` (the
  // guard of `createEngine`, core/intl.ts).
  if (
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production"
  ) {
    Object.assign(adapter, { paramKinds: i18nextParamKinds });
  }
  return adapter;
}

/**
 * Default i18next syntax adapter (a shared `createI18nextSyntax()` instance).
 *
 * @example
 * ```ts
 * createIntl({ defaultLocale: "en", locales: { en }, syntax: i18nextSyntax });
 * ```
 */
export const i18nextSyntax: SyntaxAdapter<"i18next"> = /*#__PURE__*/ createI18nextSyntax();
