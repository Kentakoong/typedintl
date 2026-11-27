import type { SyntaxAdapter } from "../../../core/types.js";
import { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "../compiled.js";
import { createICUAdapter, type ICUSyntaxOptions } from "../engine.js";
import type { IRMessage } from "../ir.js";

export { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "../compiled.js";
export { ICUSyntaxError } from "../errors.js";
export type { ICUNamedStyles, IRMatch, IRMessage, IRMeta, IRPart } from "../ir.js";
export type { ParseICUParams } from "../types.js";
export type { ICUSyntaxOptions };

/** Options for {@link createICURuntimeSyntax}. */
export interface ICURuntimeSyntaxOptions extends ICUSyntaxOptions {
  /** Output of `typedintl compile`. */
  readonly compiled: ICUCompiledMessages;
  /**
   * Parser for templates missing from `compiled` (e.g. strings loaded from a TMS at runtime).
   * Pass `parseICU` from `typedintl/syntax/icu` to opt back into runtime parsing; without it, an
   * unknown template makes `format()` throw, which `createIntl` reports as a `"format-error"`
   * and answers with the fallback chain.
   */
  readonly parse?: ((template: string) => { readonly ir: IRMessage }) | undefined;
}

/** Bound on templates memoized through the `parse` fallback (they may be dynamic). */
const MAX_PARSED = 10_000;

const readVersion = (compiled: { readonly version: unknown }): unknown => compiled.version;

/** Error thrown for a template that is neither precompiled nor parseable (no `parse` option). */
export class ICUNotCompiledError extends Error {
  /** The template that was not found in the compiled map. */
  readonly template: string;

  /** @param template - Template missing from the compiled map. */
  constructor(template: string) {
    super(
      `[typedintl] ICU template is not precompiled: "${template}". Re-run \`typedintl compile\`, or pass \`parse\` to createICURuntimeSyntax.`,
    );
    this.name = "ICUNotCompiledError";
    this.template = template;
  }
}

/**
 * Create an ICU adapter that formats templates precompiled by `typedintl compile`, without
 * bundling the ICU parser. Same syntax id (`"icu"`) and param types as `icuSyntax`, so catalogs
 * keep their inferred params.
 *
 * @param options - Compiled messages, optional runtime `parse`, named styles and cache size.
 * @returns A `SyntaxAdapter<"icu">`.
 * @throws Error at creation when `compiled.version` does not match this runtime (re-run
 * `typedintl compile`).
 * @example
 * ```ts
 * import { createICURuntimeSyntax } from "typedintl/syntax/icu/runtime";
 * import { compiled } from "./i18n/icu.compiled.js";
 *
 * const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: createICURuntimeSyntax({ compiled }) });
 * ```
 */
export function createICURuntimeSyntax(options: ICURuntimeSyntaxOptions): SyntaxAdapter<"icu"> {
  const version = readVersion(options.compiled);
  if (version !== ICU_COMPILED_VERSION) {
    throw new Error(
      `[typedintl] Compiled ICU messages have IR version ${String(version)}, but this typedintl runtime expects ${ICU_COMPILED_VERSION}: they were compiled with a different typedintl version than the app uses. Install matching versions of typedintl and @typedintl/cli and re-run \`typedintl compile\`.`,
    );
  }
  const known = new Map<string, IRMessage>(Object.entries(options.compiled.messages));
  const parsed = new Map<string, IRMessage>();
  const { parse } = options;
  return createICUAdapter(options, (template) => {
    const found = known.get(template);
    if (found !== undefined) return found;
    if (parse === undefined) throw new ICUNotCompiledError(template);
    let ir = parsed.get(template);
    if (ir === undefined) {
      ir = parse(template).ir;
      if (parsed.size >= MAX_PARSED) parsed.clear();
      parsed.set(template, ir);
    }
    return ir;
  });
}
