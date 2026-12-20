import { createIntl } from "../core/intl.js";
import type {
  CreateIntlOptions,
  IntlInstance,
  MissingBehavior,
  MissingTranslationEvent,
  StrictParams,
  SyntaxAdapter,
} from "../core/types.js";

/** Options for `createTestIntl`; every field is optional. */
export interface TestIntlOptions<
  TLocales extends Record<string, object | undefined> = Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
> {
  /**
   * Initial locale.
   *
   * @default The first key of `locales`, else `"en"`
   */
  readonly defaultLocale?: TDefaultLocale | undefined;
  /** See `CreateIntlOptions.fallbackLocale`. */
  readonly fallbackLocale?: (keyof TLocales & string) | undefined;
  /**
   * Catalogs.
   *
   * @default { en: {} }
   */
  readonly locales?: TLocales | undefined;
  /** See `CreateIntlOptions.syntax`. */
  readonly syntax?: TSyntax | undefined;
  /** See `CreateIntlOptions.load`. */
  readonly load?: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>["load"];
  /** Called in addition to recording the event in `missing`. */
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
  /** See `CreateIntlOptions.missing`. */
  readonly missing?: MissingBehavior | undefined;
  /**
   * See `CreateIntlOptions.strictParams`. A test instance throws on a bad param, so the test
   * fails; pass `"warn"` or `false` for a test that passes bad params on purpose.
   *
   * @default "throw"
   */
  readonly strictParams?: StrictParams | undefined;
}

/**
 * Create an instance for tests that records every missing-translation event.
 *
 * @param options - Same as `createIntl`, all optional.
 * @returns An `IntlInstance` plus a `missing` array of recorded events.
 * @example
 * ```ts
 * const intl = createTestIntl({ locales: { en: { hi: "Hi {name}" } } });
 * intl.t("hi", { name: "Ada" });
 * expect(intl.missing).toEqual([]);
 * ```
 */
export function createTestIntl<
  TLocales extends Record<string, object | undefined> = { readonly en: Record<string, never> },
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
>(
  options: TestIntlOptions<TLocales, TDefaultLocale, TSyntax> = {},
): IntlInstance<NonNullable<TLocales[TDefaultLocale]>, keyof TLocales & string, TSyntax["id"]> & {
  readonly missing: MissingTranslationEvent[];
} {
  const missing: MissingTranslationEvent[] = [];
  const defaultLocales: Record<string, object | undefined> = options.locales ?? { en: {} };
  const firstLocale = options.defaultLocale ?? Object.keys(defaultLocales)[0] ?? "en";
  const instance = createIntl({
    ...options,
    defaultLocale: firstLocale,
    locales: defaultLocales,
    strictParams: options.strictParams ?? "throw",
    onMissing: (e) => {
      missing.push(e);
      options.onMissing?.(e);
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bind generic TLocales/TDefaultLocale test contract onto created instance
  const typedInstance = instance as unknown as IntlInstance<
    NonNullable<TLocales[TDefaultLocale]>,
    keyof TLocales & string,
    TSyntax["id"]
  >;
  return Object.assign(typedInstance, { missing });
}
