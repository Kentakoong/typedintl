import { i18nObject } from "typesafe-i18n";
import { date, number } from "typesafe-i18n/formatters";
import { extendDictionary } from "typesafe-i18n/utils";
import { type Adapter, lengthOf } from "../adapter.ts";
import type { typesafe } from "../messages.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT } from "../scenarios.ts";

type En = (typeof typesafe)["en"];
type Translations = Parameters<typeof i18nObject>[1];
type Fn = (params?: object) => string;
type LL = Record<string, Fn> & { nested: { deep: { title: Fn } } };

/** What the generated `formatters.ts` `initFormatters(locale)` returns. */
const initFormatters = (locale: string) => ({
  currency: number(locale, { style: "currency", currency: "EUR" }),
  longDate: date(locale, { dateStyle: "long" }),
});

const object = (locale: string, translations: unknown, formatters: object): LL =>
  i18nObject(locale, translations as Translations, formatters as never) as unknown as LL;

const call = (fn: Fn | undefined, params?: object): string => {
  if (fn === undefined) throw new Error("missing typesafe-i18n message");
  return fn(params);
};

const adapter: Adapter = {
  id: "typesafe-i18n",
  label: "typesafe-i18n",
  packages: ["typesafe-i18n"],
  notes: {
    plural: "`{{count:zero|one|other}}` plural syntax",
    select: "switch-case syntax `{gender|{female: …}}`",
    numberDate: "`typesafe-i18n/formatters` (`number`, `date`)",
    missing: "`extendDictionary(en, de)` at load, the documented way to fall back",
    coldStart: "includes `initFormatters`",
  },
  na: { rich: "no rich text support" },
  async cases() {
    const en = await loadCatalog<En>("typesafe-i18n", "scenario", "en");
    const de = extendDictionary(en, await loadCatalog("typesafe-i18n", "scenario", "de"));
    const formatters = { en: initFormatters("en"), de: initFormatters("de") };
    const LL = object("en", en, formatters.en);
    const LLde = object("de", de, formatters.de);
    return {
      simple: () => call(LL["simple"]),
      nested: () => LL.nested.deep.title(),
      interpolation: () => call(LL["greeting"], INPUT.greeting),
      plural: () => call(LL["items"], { count: INPUT.count }),
      select: () => call(LL["invite"], { gender: INPUT.gender }),
      numberDate: () => call(LL["payment"], { amount: INPUT.amount, date: INPUT.date }),
      missing: () => call(LLde["onlyEn"]),
      switchLocale: () => {
        const first = call(object("de", de, formatters.de)["simple"]);
        return `${first}|${call(object("en", en, formatters.en)["simple"])}`;
      },
      coldStart: () => call(object("en", en, initFormatters("en"))["greeting"], INPUT.greeting),
    };
  },
  async scale(set, messages) {
    const objects = [
      object("en", await loadCatalog("typesafe-i18n", set, "en"), {}),
      object("de", await loadCatalog("typesafe-i18n", set, "de"), {}),
    ];
    const formatAll = (): number => {
      let total = 0;
      for (const LL of objects) {
        for (const message of messages) {
          total += lengthOf(
            call(
              LL[message.key],
              message.kind === "text"
                ? undefined
                : message.kind === "interp"
                  ? INPUT.greeting
                  : { count: INPUT.count },
            ),
          );
        }
      }
      return total;
    };
    return { retain: objects, formatAll };
  },
};

export default adapter;
