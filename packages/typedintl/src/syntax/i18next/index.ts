import { createBoundedCache, own, primitiveStr } from "@typedintl/shared";
import type { SyntaxAdapter } from "typedintl";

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

export type ParseI18nextParams<S extends string> = string extends S
  ? { readonly [key: string]: unknown }
  : [ExtractI18nextPlaceholders<S>] extends [never]
    ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
      Record<never, never>
    : { readonly [K in ExtractI18nextPlaceholders<S>]: string | number };

declare module "typedintl" {
  interface SyntaxParamMap<S extends string> {
    i18next: ParseI18nextParams<S>;
  }
}

const I18NEXT_RE = /\{\{([^{}]+)\}\}/gu;

/** Create an i18next-compatible syntax adapter (`{{var}}` + `_zero`/`_one`/`_two`/`_few`/`_many`/`_other` plurals). */
export function i18nextSyntax(): SyntaxAdapter<"i18next"> {
  const pr = createBoundedCache<Intl.PluralRules>();
  return {
    id: "i18next",
    resolveKey(key, locale, params, has) {
      const n = own(params, "count");
      if (typeof n === "number") {
        if (n === 0 && has(`${key}_zero`)) return `${key}_zero`;
        const c = `${key}_${pr.get(locale, () => new Intl.PluralRules(locale)).select(n)}`;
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
