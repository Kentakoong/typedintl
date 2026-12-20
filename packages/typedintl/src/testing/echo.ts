import { isObj } from "@typedintl/shared";
import type { I18n, NamespacesSource } from "../core/define-types.js";
import { defineI18nWith } from "../core/define.js";
import { errorBindingOf } from "../core/error-binding.js";
import { simpleSyntax } from "../core/syntax.js";
import type { CatalogLoader, MissingTranslationEvent, Namespace } from "../core/types.js";
import { type NamespaceRuntimeOptions, namespaceSource } from "../namespace/runtime.js";

/** `words` with every message replaced by its dotted path below `prefix` (deep, bounded). */
function keysOf(
  words: Readonly<Record<string, unknown>>,
  prefix = "",
  depth = 0,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(words)) {
    const path = prefix + key;
    if (isObj(value)) {
      if (depth < 64) out[key] = keysOf(value, `${path}.`, depth + 1);
    } else if (typeof value === "string") out[key] = path;
  }
  return out;
}

/**
 * The `load` of a test instance whose namespaces read as their keys: `defineI18n({ load:
 * echoNamespaces() })` loads each namespace through its import (the bundler plugin's handle, or the
 * words it carries without one) as `namespaces()` does, then replaces every message with its path
 * in the namespace. A test asserts which message code chose, through the same runtime the product
 * renders with: `t("payment.card.label")` reads `"payment.card.label"` in every locale, and a key
 * the namespace lacks reads as the runtime writes a missing one (its full key), never as a key of it.
 *
 * @param options - As for `namespaces()`.
 * @returns The `load` source.
 * @example
 * ```ts
 * const i18n = defineI18n({ config, load: echoNamespaces() });
 * const t = await i18n.intl.loadNamespace(checkout);
 * expect(t("payment.title")).toBe("payment.title");
 * ```
 */
export function echoNamespaces(options: NamespaceRuntimeOptions = {}): NamespacesSource {
  return {
    kind: "typedintl/namespaces",
    resolve: (locales, defaultLocale) => {
      const source = namespaceSource(locales, defaultLocale, options);
      const inner = source.load;
      if (inner === undefined) return source;
      const load: CatalogLoader = async (locale, namespace) => {
        const words = await inner(locale, namespace);
        return namespace !== undefined && isObj(words) ? keysOf(words) : words;
      };
      return { ...source, load };
    },
  };
}

/** Same well-known symbol as `core/define.ts`: the `createIntl` options of a `defineI18n` result. */
const I18N_SETUP = Symbol.for("typedintl.i18nSetup");

/** Options for {@link createEchoI18n}. */
export interface EchoI18nOptions {
  /** Namespaces to load in every locale, for code that reads them outside React. */
  readonly namespaces?: readonly Namespace[] | undefined;
  /** The copy's `onMissing` (a recorder's). The app's own is not called. */
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
}

/**
 * An app's `i18n` again, with every message of its namespaces read as its key: the same locales,
 * default and fallback locales, syntax, time zone and `errors` binding, on an instance of its own
 * that loads through {@link echoNamespaces}. For a test that mocks the app's i18n module and whose
 * code reads words outside React (`i18n.forLocale(locale)`), next to hooks that echo keys
 * (`createUseTranslationsMock({ values: "echo" })`). Bind a framework's hooks to it as to any
 * `defineI18n` result (`createReactI18n(await createEchoI18n(i18n))`).
 *
 * @param i18n - The app's `defineI18n()` result, whose namespaces are its catalog modules.
 * @param options - `namespaces` to load in every locale first, and `onMissing`.
 * @returns The echoing i18n object, once the namespaces loaded.
 * @throws {TypeError} When `i18n` is not a `defineI18n()` result.
 * @example
 * ```ts
 * vi.mock(import("@/i18n"), async (importOriginal) => {
 *   const app = await importOriginal();
 *   const echo = await createEchoI18n(app.i18n, { namespaces: [errors] });
 *   return { ...app, i18n: createReactI18n(echo) };
 * });
 * ```
 */
export async function createEchoI18n<
  TCatalog,
  TLocale extends string,
  TDefault extends string,
  TSyntaxId extends string,
  TRegistry = never,
>(
  i18n: I18n<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry>,
  options: EchoI18nOptions = {},
): Promise<I18n<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry>> {
  const setup: unknown = isObj(i18n) ? Reflect.get(i18n, I18N_SETUP) : undefined;
  if (!isObj(setup)) {
    throw new TypeError("[typedintl] createEchoI18n takes the result of defineI18n()");
  }
  const { fallbackLocale, missing, syntax, timeZone } = setup;
  // The setup holds what `defineI18n` checked when the app was built.
  const again: unknown = {
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
    load: echoNamespaces(),
    errors: errorBindingOf(i18n),
    onMissing: options.onMissing,
    fallbackLocale,
    missing,
    timeZone,
  };
  const made: unknown = defineI18nWith(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- options read back from a defineI18n result
    again as never,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the adapter the app resolved
    isObj(syntax) ? (syntax as never) : simpleSyntax,
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- built from the same setup
  const echo = made as I18n<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry>;
  const { namespaces = [] } = options;
  if (namespaces.length > 0) {
    await Promise.all(echo.locales.map((locale) => echo.preload(locale, { namespaces })));
  }
  return echo;
}
