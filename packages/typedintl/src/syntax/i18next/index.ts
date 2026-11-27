import { own, primitiveStr } from "@typedintl/shared";
import type { LeafPaths, LookupPath, SyntaxAdapter } from "typedintl";
import { getPluralRules } from "../plural-rules.js";

type Trim<S extends string> = S extends ` ${infer R}`
  ? Trim<R>
  : S extends `${infer L} `
    ? Trim<L>
    : S;

type ExtractI18nextPlaceholders<S extends string> = string extends S
  ? never
  : S extends `${string}{{${infer K}}}${infer Rest}`
    ? | (Trim<K> extends "" | `${string}{{${string}` ? never : Trim<K>)
      | ExtractI18nextPlaceholders<Rest>
    : never;

/** Params of an i18next message: every `{{name}}` placeholder as `string | number`. */
export type ParseI18nextParams<S extends string> = string extends S
  ? { readonly [key: string]: unknown }
  : [ExtractI18nextPlaceholders<S>] extends [never]
    ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
      Record<never, never>
    : { readonly [K in ExtractI18nextPlaceholders<S>]: string | number };

type PluralSuffix = "zero" | "one" | "two" | "few" | "many" | "other";

type PluralBase<P> = P extends `${infer Base}_${PluralSuffix}` ? Base : never;

type Prettify<T> = { [K in keyof T]: T[K] };

/**
 * Plural base keys (`item` for `item_one` / `item_other`) that are not catalog leaves themselves,
 * mapped to `count: number` plus the merged params of every plural variant.
 */
export type I18nextPluralKeys<TCatalog> = {
  readonly [B in Exclude<PluralBase<LeafPaths<TCatalog>>, LeafPaths<TCatalog>>]: Prettify<
    { readonly count: number } & Omit<
      ParseI18nextParams<
        LookupPath<TCatalog, Extract<LeafPaths<TCatalog>, `${B}_${PluralSuffix}`>> & string
      >,
      "count"
    >
  >;
};

declare module "typedintl" {
  interface SyntaxParamMap<S extends string> {
    i18next: ParseI18nextParams<S>;
  }
  interface SyntaxKeyMap<TCatalog> {
    i18next: I18nextPluralKeys<TCatalog>;
  }
}

const I18NEXT_RE = /\{\{([^{}]+)\}\}/gu;

/**
 * Create an i18next-compatible syntax adapter: `{{var}}` interpolation and
 * `_zero`/`_one`/`_two`/`_few`/`_many`/`_other` plural keys selected by a numeric `count` param.
 *
 * @returns A `SyntaxAdapter<"i18next">`.
 * @throws Never; `format` leaves unknown placeholders verbatim.
 * @example
 * ```ts
 * const intl = createIntl({
 *   defaultLocale: "en",
 *   locales: { en: { item_one: "{{count}} item", item_other: "{{count}} items" } },
 *   syntax: i18nextSyntax(),
 * });
 * intl.t("item", { count: 2 }); // "2 items"
 * ```
 */
export function i18nextSyntax(): SyntaxAdapter<"i18next"> {
  return {
    id: "i18next",
    resolveKey(key, locale, params, has) {
      const n = own(params, "count");
      if (typeof n === "number") {
        if (n === 0 && has(`${key}_zero`)) return `${key}_zero`;
        const c = `${key}_${getPluralRules(locale).select(n)}`;
        if (has(c)) return c;
        if (has(`${key}_other`)) return `${key}_other`;
      }
      return undefined;
    },
    format(template, params) {
      if (!params) return template;
      return template.replaceAll(I18NEXT_RE, (m, k: string) => {
        const text = primitiveStr(own(params, k.trim()));
        return text ?? m;
      });
    },
  };
}

/**
 * Alias of {@link i18nextSyntax}, matching the `create<Name>Syntax` naming of `createICUSyntax`.
 *
 * @see i18nextSyntax
 */
export const createI18nextSyntax: typeof i18nextSyntax = i18nextSyntax;
