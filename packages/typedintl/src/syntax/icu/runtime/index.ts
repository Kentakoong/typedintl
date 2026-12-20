// The registry the build plugins' catalog modules import: `registerCompiled` fills it, and
// `@typedintl/core/syntax/icu/precompiled` reads it. No ICU parser or formatter is bundled.
export { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "../compiled.js";
export { ICUNotCompiledError, ICUSyntaxError } from "../errors.js";
export { hasCompiled, registerCompiled } from "../registry.js";
export type { ICUSyntaxOptions } from "../engine.js";
export type { ICUPackedMessages } from "../packed.js";
export type { ICUNamedStyles, IRMatch, IRMessage, IRMeta, IRPart } from "../ir.js";
export type { ParseICUParams } from "../types.js";
