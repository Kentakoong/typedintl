import i18next, { type i18n, type InitOptions, type Module, type TFunction } from "i18next";
import { type Adapter, type Cases, lengthOf } from "../adapter.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT } from "../scenarios.ts";

type Catalog = Record<string, unknown>;

export interface I18nextVariant {
  readonly id: string;
  readonly label: string;
  readonly packages: readonly string[];
  /** A new plugin instance per i18next instance (e.g. `new ICU()`), or none. */
  readonly plugin?: () => Module;
  /** Formats the scenarios that differ between i18next's own syntax and ICU. */
  readonly syntaxCases: (t: TFunction) => Cases;
  readonly notes?: Adapter["notes"];
  readonly na?: Adapter["na"];
}

/**
 * Synchronous init with bundled resources, the documented client setup without a backend.
 * `escapeValue: false` as react-i18next recommends (React escapes); no other library escapes.
 */
export function createI18next(
  variant: I18nextVariant,
  resources: Record<string, Catalog>,
  lng: string,
): i18n {
  const instance = i18next.createInstance();
  const plugin = variant.plugin?.();
  if (plugin) instance.use(plugin);
  const options: InitOptions = {
    lng,
    fallbackLng: "en",
    resources: {
      en: { translation: resources["en"] ?? {} },
      de: { translation: resources["de"] ?? {} },
    },
    initAsync: false,
    interpolation: { escapeValue: false },
  };
  void instance.init(options);
  return instance;
}

export function i18nextAdapter(variant: I18nextVariant): Adapter {
  return {
    id: variant.id,
    label: variant.label,
    packages: variant.packages,
    ...(variant.notes ? { notes: variant.notes } : {}),
    ...(variant.na ? { na: variant.na } : {}),
    async cases() {
      const resources = {
        en: await loadCatalog(variant.id, "scenario", "en"),
        de: await loadCatalog(variant.id, "scenario", "de"),
      };
      const instance = createI18next(variant, resources, "en");
      const deInstance = createI18next(variant, resources, "de");
      const t = instance.t.bind(instance) as TFunction;
      return {
        simple: () => t("simple"),
        nested: () => t("nested.deep.title"),
        interpolation: () => t("greeting", INPUT.greeting),
        ...variant.syntaxCases(t),
        missing: () => deInstance.t("onlyEn"),
        switchLocale: () => {
          void instance.changeLanguage("de");
          const first = instance.t("simple");
          void instance.changeLanguage("en");
          return `${first}|${instance.t("simple")}`;
        },
        coldStart: () => createI18next(variant, resources, "en").t("greeting", INPUT.greeting),
      };
    },
    async scale(set, messages) {
      const resources = {
        en: await loadCatalog(variant.id, set, "en"),
        de: await loadCatalog(variant.id, set, "de"),
      };
      const instance = createI18next(variant, resources, "en");
      const fixed = {
        en: instance.getFixedT("en") as unknown as (key: string, params?: object) => string,
        de: instance.getFixedT("de") as unknown as (key: string, params?: object) => string,
      };
      const formatAll = (): number => {
        let total = 0;
        for (const t of [fixed.en, fixed.de]) {
          for (const message of messages) {
            total += lengthOf(
              message.kind === "text"
                ? t(message.key)
                : t(
                    message.key,
                    message.kind === "interp" ? INPUT.greeting : { count: INPUT.count },
                  ),
            );
          }
        }
        return total;
      };
      return { retain: instance, formatAll };
    },
  };
}
