/**
 * The ICU adapter's fast path (`syntax/icu/engine.ts` in `@typedintl/core`): a template without
 * these characters is returned as-is at runtime, so it needs no IR and holds no placeholder, tag or
 * plural. The one copy the CLI's build plugins, `compile` and `check` share.
 */
export const NEEDS_PARSE_RE = /[<{}'\\]/u;

/**
 * Whether `template` goes through the ICU parser at runtime.
 *
 * @param template - Message template.
 * @returns `false` for plain text the runtime returns as-is.
 */
export const needsParse = (template: string): boolean => NEEDS_PARSE_RE.test(template);
