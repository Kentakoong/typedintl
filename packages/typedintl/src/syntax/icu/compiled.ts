import type { IRMessage } from "./ir.js";

/**
 * Format version of {@link ICUCompiledMessages}. Bumped whenever the IR shape changes, so a stale
 * `typedintl compile` output is rejected instead of misformatting.
 */
export const ICU_COMPILED_VERSION = 1;

/** Precompiled ICU messages written by `typedintl compile`: template string to IR. */
export interface ICUCompiledMessages {
  /** Must equal {@link ICU_COMPILED_VERSION}. */
  readonly version: typeof ICU_COMPILED_VERSION;
  /** IR of every catalog template that needs parsing, keyed by the template itself. */
  readonly messages: Readonly<Record<string, IRMessage>>;
}
