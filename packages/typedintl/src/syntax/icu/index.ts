import { defineI18nWith } from "../../core/define.js";
import { createIntlWith } from "../../core/intl.js";
import { icuSyntax } from "./evaluator.js";
import type { ICUCreateIntl, ICUDefineI18n } from "./intl.js";

export { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "./compiled.js";
export { ICUSyntaxError } from "./errors.js";
export { createICUSyntax, icuSyntax, type ICUSyntaxOptions } from "./evaluator.js";
export type { ICUCreateIntl, ICUDefineI18n } from "./intl.js";
export type { ICUNamedStyles, IRMatch, IRMessage, IRMeta, IRPart } from "./ir.js";
export { parseICU, type ParseICUResult } from "./parser.js";
export type { ParseICUParams } from "./types.js";

/** `createIntl` whose `syntax` defaults to `icuSyntax`: the simple syntax is not bundled. */
export const createIntl: ICUCreateIntl = (options) => createIntlWith(options, icuSyntax);

/** `defineI18n` whose `syntax` defaults to `icuSyntax`: the simple syntax is not bundled. */
export const defineI18n: ICUDefineI18n = (options) => defineI18nWith(options, icuSyntax);
