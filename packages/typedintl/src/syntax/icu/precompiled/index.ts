import type { SyntaxAdapter } from "../../../core/types.js";
import { createICUAdapter, type ICUSyntaxOptions } from "../engine.js";
import { ICUNotCompiledError } from "../errors.js";
import type { ParseICUResult } from "../parser.js";
import { getCompiled } from "../registry.js";

// Same public surface as `typedintl/syntax/icu` (asserted by test/icu-precompiled.test.ts), so the
// build plugin can alias that specifier here and user code type-checks identically.
export { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "../compiled.js";
export { ICUSyntaxError } from "../errors.js";
export type { ICUNamedStyles, IRMatch, IRMessage, IRMeta, IRPart } from "../ir.js";
export type { ParseICUResult } from "../parser.js";
export type { ParseICUParams } from "../types.js";
export type { ICUSyntaxOptions };

const NOT_REGISTERED_HINT =
  "It is missing from the build plugin's registry: check that the typedintl build plugin transforms the catalog module that defines it.";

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
export const icuSyntax: SyntaxAdapter<"icu"> = createICUSyntax();

/**
 * Unavailable here: ICU messages are precompiled by the typedintl build plugin, so the parser is
 * not bundled. Import from `typedintl/syntax/icu` in code the plugin does not alias.
 *
 * @param _source - ICU template.
 * @returns Never.
 * @throws Error always.
 */
export function parseICU(_source: string): ParseICUResult {
  throw new Error(
    "[typedintl] parseICU is unavailable: ICU messages are precompiled by the typedintl build plugin, which replaces `typedintl/syntax/icu` with a runtime that bundles no parser. Parse at build time (`typedintl compile`), or exclude this module from the plugin with the `exclude` option.",
  );
}
