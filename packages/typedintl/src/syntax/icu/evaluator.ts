import type { SyntaxAdapter } from "../../core/types.js";
import { createICUAdapter, type ICUSyntaxOptions, parsedTemplates } from "./engine.js";
import { parseICU } from "./parser.js";

export type { ICUSyntaxOptions };

/**
 * Create an ICU MessageFormat 1.0 syntax adapter backed by `@formatjs/icu-messageformat-parser`.
 *
 * `format()` throws `ICUSyntaxError` for malformed templates and a `[typedintl]` error for
 * unformattable params; `createIntl` catches both (see `MissingTranslationEvent.reason`).
 *
 * @param options - Named styles and formatter cache size.
 * @returns A `SyntaxAdapter<"icu">`; each instance owns its template and formatter caches.
 * @throws Never at creation.
 * @example
 * ```ts
 * const intl = createIntl({
 *   defaultLocale: "en",
 *   locales: { en: { items: "{n, plural, one {# item} other {# items}}" } },
 *   syntax: createICUSyntax({ styles: { number: { money: { style: "currency", currency: "EUR" } } } }),
 * });
 * intl.t("items", { n: 3 }); // "3 items"
 * ```
 */
export function createICUSyntax(options?: ICUSyntaxOptions): SyntaxAdapter<"icu"> {
  return createICUAdapter(
    options,
    parsedTemplates((template) => parseICU(template).ir),
  );
}

/**
 * Default ICU MessageFormat 1.0 syntax adapter (a shared `createICUSyntax()` instance).
 *
 * @example
 * ```ts
 * createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });
 * ```
 */
export const icuSyntax: SyntaxAdapter<"icu"> = /*#__PURE__*/ createICUSyntax();
