import { ICU_COMPILED_VERSION, parseICU } from "@typedintl/core/syntax/icu";
import { packCompiled, type PackEntry } from "@typedintl/core/syntax/icu/build";

export { NEEDS_PARSE_RE, needsParse } from "../catalog/icu-fast-path.js";

/** Parses templates to IR for one typedintl version (the app's own, when the plugins load it). */
export interface IcuCompiler {
  /** Template to IR; throws on an invalid template. */
  readonly parse: (template: string) => unknown;
  /** `ICU_COMPILED_VERSION` of the runtime that reads this IR. */
  readonly version: number;
  /**
   * Encodes templates as the runtime's compact registry payload (`packCompiled` from
   * `@typedintl/core/syntax/icu/build`). Without it, registrations carry verbose IR at `version`.
   */
  readonly pack?: ((templates: readonly string[]) => RegistryPayload) | undefined;
  /**
   * Like `pack`, for entries that carry the IR from `parse` (so templates are not parsed twice)
   * and an optional `ref` expression emitted instead of the template. Preferred over `pack`.
   */
  readonly packEntries?: ((entries: readonly PackInput[]) => RegistryPayload) | undefined;
}

/** One template for {@link IcuCompiler.packEntries}. */
export interface PackInput {
  /** The template. */
  readonly template: string;
  /** An expression that evaluates to `template` where the registration runs, such as `home.title`. */
  readonly ref?: string | undefined;
  /** The IR `parse` returned for `template`. */
  readonly ir?: unknown;
}

/** The two `registerCompiled` arguments: a JavaScript expression and its format version. */
export interface RegistryPayload {
  /** JavaScript expression emitted as the first `registerCompiled` argument. */
  readonly source: string;
  /** Format version, the second `registerCompiled` argument. */
  readonly version: number;
}

/** IR objects the bundled compiler produced, so `packEntries` reuses them with their type. */
const bundledIR = new WeakMap<object, NonNullable<PackEntry["ir"]>>();

const toPackEntry = ({ template, ref, ir }: PackInput): PackEntry => ({
  template,
  ref,
  ir: typeof ir === "object" && ir !== null ? bundledIR.get(ir) : undefined,
});

/** Compiler of the typedintl copy the CLI itself resolves. */
export const bundledCompiler: IcuCompiler = {
  parse: (template) => {
    const { ir } = parseICU(template);
    bundledIR.set(ir, ir);
    return ir;
  },
  version: ICU_COMPILED_VERSION,
  pack: (templates) => packCompiled(templates),
  packEntries: (entries) => packCompiled(entries.map((entry) => toPackEntry(entry))),
};
