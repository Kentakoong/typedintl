import type { IRMessage } from "./ir.js";
import { ICU_COMPILED_VERSION } from "./packed.js";

// Defined next to the packed format so the registry chunk does not depend on the engine chunk.
export { ICU_COMPILED_VERSION };

/** Precompiled ICU messages as verbose IR (one form `registerCompiled` accepts): template to IR. */
export interface ICUCompiledMessages {
  /** Must equal {@link ICU_COMPILED_VERSION}. */
  readonly version: typeof ICU_COMPILED_VERSION;
  /** IR of every catalog template that needs parsing, keyed by the template itself. */
  readonly messages: Readonly<Record<string, IRMessage>>;
}
