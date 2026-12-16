import type { SyntaxAdapter } from "../../core/types.js";
import { cachedParse, createICUAdapter, type ICUSyntaxOptions } from "./engine.js";
import { parseICU } from "./parser.js";

export type { ICUSyntaxOptions };

/**
 * Upper bound on memoized templates per adapter. Catalog templates are finite, but `format()` can
 * be called directly with dynamic strings; past this many each new one replaces a random entry.
 */
const MAX_TEMPLATES = 10_000;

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
    cachedParse((template) => parseICU(template).ir, MAX_TEMPLATES),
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
