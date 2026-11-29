import { createIntl } from "typedintl";
import { getDateTimeFormat, getNumberFormat } from "typedintl/intl";
import { type Adapter, lengthOf } from "../adapter.ts";
import type { simple } from "../messages.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT, strong } from "../scenarios.ts";

type En = (typeof simple)["en"];
type PluralKey = "zero" | "one" | "other";

const EUR: Intl.NumberFormatOptions = { style: "currency", currency: "EUR" };
const LONG_DATE: Intl.DateTimeFormatOptions = { dateStyle: "long" };
const RULES = { en: new Intl.PluralRules("en"), de: new Intl.PluralRules("de") };

/** App code: the simple syntax has no plural logic, so the variant is chosen with `t.match`. */
const pluralKey = (locale: "en" | "de", count: number): PluralKey =>
  count === 0 ? "zero" : (RULES[locale].select(count) as PluralKey);

const adapter: Adapter = {
  id: "typedintl-simple",
  label: "typedintl (simple syntax)",
  packages: ["typedintl"],
  notes: {
    plural: "`t.match` + `Intl.PluralRules` in app code (the simple syntax has no plural)",
    select: "`t.match` on a sub-object",
    numberDate: "values pre-formatted with `typedintl/intl` cached formatters",
  },
  async cases() {
    const en = await loadCatalog<En>("typedintl-simple", "scenario", "en");
    const de = await loadCatalog<Partial<En>>("typedintl-simple", "scenario", "de");
    const locales = { en, de };
    const intl = createIntl({ defaultLocale: "en", locales });
    const deIntl = createIntl({ defaultLocale: "en", locale: "de", locales });
    const { t } = intl;
    return {
      simple: () => t("simple"),
      nested: () => t("nested.deep.title"),
      interpolation: () => t("greeting", INPUT.greeting),
      plural: () =>
        t.match("items", pluralKey(intl.getLocale(), INPUT.count), { count: INPUT.count }),
      select: () => t.match("invite", INPUT.gender),
      numberDate: () => {
        const locale = intl.getLocale();
        return t("payment", {
          amount: getNumberFormat(locale, EUR).format(INPUT.amount),
          date: getDateTimeFormat(locale, LONG_DATE).format(INPUT.date),
        });
      },
      rich: () => t("terms", { b: strong }) as string,
      missing: () => deIntl.t("onlyEn"),
      switchLocale: () => {
        void intl.setLocale("de");
        const first = t("simple");
        void intl.setLocale("en");
        return `${first}|${t("simple")}`;
      },
      coldStart: () => createIntl({ defaultLocale: "en", locales }).t("greeting", INPUT.greeting),
    };
  },
  async scale(set, messages) {
    const en = await loadCatalog<Record<string, unknown>>("typedintl-simple", set, "en");
    const de = await loadCatalog<Record<string, unknown>>("typedintl-simple", set, "de");
    const intl = createIntl({ defaultLocale: "en", locales: { en, de } });
    // Untyped access: the scale catalogs are generated, so keys are plain strings here.
    const t = intl.t as unknown as ((key: string, params?: object) => string) & {
      match: (key: string, value: string, params?: object) => string;
    };
    const formatAll = (): number => {
      let total = 0;
      for (const locale of ["en", "de"] as const) {
        void intl.setLocale(locale);
        for (const message of messages) {
          if (message.kind === "text") total += lengthOf(t(message.key));
          else if (message.kind === "interp") total += lengthOf(t(message.key, INPUT.greeting));
          else {
            total += lengthOf(
              t.match(message.key, pluralKey(locale, INPUT.count), { count: INPUT.count }),
            );
          }
        }
      }
      void intl.setLocale("en");
      return total;
    };
    return { retain: intl, formatAll };
  },
};

export default adapter;
