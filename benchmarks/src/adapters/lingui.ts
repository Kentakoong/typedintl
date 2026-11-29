import { type Messages, setupI18n } from "@lingui/core";
import { type Adapter, lengthOf } from "../adapter.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT } from "../scenarios.ts";

const FORMATS = { formats: { eur: { style: "currency", currency: "EUR" } } } as const;

const adapter: Adapter = {
  id: "lingui",
  label: "Lingui (compiled catalogs)",
  packages: ["@lingui/core", "@lingui/cli"],
  notes: {
    missing: "filled from en at compile time (`fallbackLocales`)",
    numberDate: "named format `eur` passed in `formats` (Lingui has no ICU number skeletons)",
  },
  na: { rich: "core leaves `<0>…</0>` tags to the React `<Trans>` component" },
  async cases() {
    const messages = {
      en: await loadCatalog<Messages>("lingui", "scenario", "en"),
      de: await loadCatalog<Messages>("lingui", "scenario", "de"),
    };
    const i18n = setupI18n({ locale: "en", messages });
    const deI18n = setupI18n({ locale: "de", messages });
    return {
      simple: () => i18n._("simple"),
      nested: () => i18n._("nested.deep.title"),
      interpolation: () => i18n._("greeting", INPUT.greeting),
      plural: () => i18n._("items", { count: INPUT.count }),
      select: () => i18n._("invite", { gender: INPUT.gender }),
      numberDate: () => i18n._("payment", { amount: INPUT.amount, date: INPUT.date }, FORMATS),
      missing: () => deI18n._("onlyEn"),
      switchLocale: () => {
        i18n.activate("de");
        const first = i18n._("simple");
        i18n.activate("en");
        return `${first}|${i18n._("simple")}`;
      },
      coldStart: () => setupI18n({ locale: "en", messages })._("greeting", INPUT.greeting),
    };
  },
  async scale(set, messages) {
    const i18n = setupI18n({
      locale: "en",
      messages: {
        en: await loadCatalog<Messages>("lingui", set, "en"),
        de: await loadCatalog<Messages>("lingui", set, "de"),
      },
    });
    const formatAll = (): number => {
      let total = 0;
      for (const locale of ["en", "de"]) {
        i18n.activate(locale);
        for (const message of messages) {
          total += lengthOf(
            message.kind === "text"
              ? i18n._(message.key)
              : i18n._(
                  message.key,
                  message.kind === "interp" ? INPUT.greeting : { count: INPUT.count },
                ),
          );
        }
      }
      i18n.activate("en");
      return total;
    };
    return { retain: i18n, formatAll };
  },
};

export default adapter;
