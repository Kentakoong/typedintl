import { defineI18nWith } from "../../../core/define.js";
import { createIntlWith } from "../../../core/intl.js";
import type { SyntaxAdapter } from "../../../core/types.js";
import { createICUAdapter, type ICUSyntaxOptions } from "../engine.js";
import { ICUNotCompiledError } from "../errors.js";
import { formatMessageWith, type FormatMessage } from "../format-message.js";
import type { ICUCreateIntl, ICUDefineI18n } from "../intl.js";
import type { ParseICUResult } from "../parser.js";
import { getCompiled } from "../registry.js";

// Same public surface as `@typedintl/core/syntax/icu` (asserted by test/icu-precompiled.test.ts), so the
// build plugin can alias that specifier here and user code type-checks identically.
export { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "../compiled.js";
export type { FormatMessage, FormatMessageOptions } from "../format-message.js";
export { ICUSyntaxError } from "../errors.js";
export type { ICUCreateIntl, ICUDefineI18n } from "../intl.js";
export type { ICUNamedStyles, IRMatch, IRMessage, IRMeta, IRPart } from "../ir.js";
export type { ParseICUResult } from "../parser.js";
export type { ParseICUParams } from "../types.js";
export type { ICUSyntaxOptions };

const NOT_REGISTERED_HINT =
  "Check that the typedintl build plugin transforms the catalog module that defines it.";

/**
 * Create an ICU adapter that formats templates precompiled by the typedintl build plugin (read
 * from the realm-global registry filled by `registerCompiled`). No ICU parser is bundled.
 *
 * A template missing from the registry makes `format()` throw `ICUNotCompiledError`, which
 * `createIntl` reports as a `"format-error"` and answers with the fallback chain.
 *
 * @param options - Named styles and formatter cache size.
 * @returns A `SyntaxAdapter<"icu">`; each instance owns its formatter caches.
 * @throws Never at creation.
 */
export function createICUSyntax(options?: ICUSyntaxOptions): SyntaxAdapter<"icu"> {
  return createICUAdapter(options, (template) => {
    const ir = getCompiled(template);
    if (ir === undefined) throw new ICUNotCompiledError(template, NOT_REGISTERED_HINT);
    return ir;
  });
}

/** Default precompiled ICU adapter (a shared `createICUSyntax()` instance). */
export const icuSyntax: SyntaxAdapter<"icu"> = /*#__PURE__*/ createICUSyntax();

/**
 * Unavailable here: ICU messages are precompiled by the typedintl build plugin, so the parser is
 * not bundled. Import from `@typedintl/core/syntax/icu` in code the plugin does not alias.
 *
 * @param _source - ICU template.
 * @returns Never.
 * @throws Error always.
 */
export function parseICU(_source: string): ParseICUResult {
  throw new Error(
    "[typedintl] parseICU is unavailable: ICU messages are precompiled by the typedintl build plugin, so the parser is not bundled. Parse at build time (`typedintl compile`), or exclude this module from the plugin with the `exclude` option.",
  );
}

/**
 * Formats one ICU message in one locale, outside any instance. Here the message must be one the
 * build plugin compiled (a catalog's text, from `bundledWords()` or `defaultWords()`):
 * `formatMessage(words.cart, { count: 2 }, "th")`. Never throws: a message it cannot format is
 * returned as it is.
 */
export const formatMessage: FormatMessage = /*#__PURE__*/ formatMessageWith(icuSyntax);

/** `createIntl` whose `syntax` defaults to `icuSyntax`: the simple syntax is not bundled. */
export const createIntl: ICUCreateIntl = (options) => createIntlWith(options, icuSyntax);

/** `defineI18n` whose `syntax` defaults to `icuSyntax`: the simple syntax is not bundled. */
export const defineI18n: ICUDefineI18n = (options) => defineI18nWith(options, icuSyntax);
