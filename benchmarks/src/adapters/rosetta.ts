import rosetta from "rosetta";
import { type Adapter, lengthOf } from "../adapter.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT } from "../scenarios.ts";

type Dict = Record<string, unknown>;

const adapter: Adapter = {
  id: "rosetta",
  label: "rosetta (baseline)",
  packages: ["rosetta"],
  notes: {
    plural: "function value with `Intl.PluralRules` (app code)",
    select: "function value (app code)",
    numberDate: "function value with cached `Intl` formatters (app code)",
  },
  na: { rich: "no rich text support", missing: "no fallback locale" },
  async cases() {
    const dict = {
      en: await loadCatalog<Dict>("rosetta", "scenario", "en"),
      de: await loadCatalog<Dict>("rosetta", "scenario", "de"),
    };
    const i18n = rosetta(dict);
    i18n.locale("en");
    return {
      simple: () => i18n.t("simple"),
      nested: () => i18n.t("nested.deep.title"),
      interpolation: () => i18n.t("greeting", INPUT.greeting),
      plural: () => i18n.t("items", { count: INPUT.count }),
      select: () => i18n.t("invite", { gender: INPUT.gender }),
      numberDate: () => i18n.t("payment", { amount: INPUT.amount, date: INPUT.date }),
      switchLocale: () => {
        i18n.locale("de");
        const first = i18n.t("simple");
        i18n.locale("en");
        return `${first}|${i18n.t("simple")}`;
      },
      coldStart: () => {
        const fresh = rosetta(dict);
        fresh.locale("en");
        return fresh.t("greeting", INPUT.greeting);
      },
    };
  },
  async scale(set, messages) {
    const i18n = rosetta({
      en: await loadCatalog<Dict>("rosetta", set, "en"),
      de: await loadCatalog<Dict>("rosetta", set, "de"),
    });
    const formatAll = (): number => {
      let total = 0;
      for (const locale of ["en", "de"]) {
        i18n.locale(locale);
        for (const message of messages) {
          total += lengthOf(
            message.kind === "text"
              ? i18n.t(message.key)
              : i18n.t(
                  message.key,
                  message.kind === "interp" ? INPUT.greeting : { count: INPUT.count },
                ),
          );
        }
      }
      i18n.locale("en");
      return total;
    };
    return { retain: i18n, formatAll };
  },
};

export default adapter;
