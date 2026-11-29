import { createTranslator } from "use-intl/core";
import { type Adapter, lengthOf } from "../adapter.ts";
import { deepMerge, type icu } from "../messages.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT, strong, TIME_ZONE } from "../scenarios.ts";

type En = (typeof icu)["en"];

/** `createTranslator` as next-intl's docs show; a new translator per locale, like `IntlProvider`. */
const translator = (locale: string, messages: En) =>
  createTranslator({ locale, messages, timeZone: TIME_ZONE });

const adapter: Adapter = {
  id: "use-intl",
  label: "use-intl (next-intl core)",
  packages: ["use-intl", "intl-messageformat"],
  notes: {
    missing: "de messages deep-merged over en at load, as the next-intl docs suggest",
    rich: "`t.markup`",
  },
  async cases() {
    const en = await loadCatalog<En>("use-intl", "scenario", "en");
    const de = deepMerge(en, await loadCatalog("use-intl", "scenario", "de"));
    const t = translator("en", en);
    const tDe = translator("de", de);
    return {
      simple: () => t("simple"),
      nested: () => t("nested.deep.title"),
      interpolation: () => t("greeting", INPUT.greeting),
      plural: () => t("items", { count: INPUT.count }),
      select: () => t("invite", { gender: INPUT.gender }),
      numberDate: () => t("payment", { amount: INPUT.amount, date: INPUT.date }),
      rich: () => t.markup("terms", { b: strong }),
      missing: () => tDe("onlyEn"),
      switchLocale: () => {
        const first = translator("de", de)("simple");
        return `${first}|${translator("en", en)("simple")}`;
      },
      coldStart: () => translator("en", en)("greeting", INPUT.greeting),
    };
  },
  async scale(set, messages) {
    const ts = [
      createTranslator({
        locale: "en",
        messages: await loadCatalog("use-intl", set, "en"),
        timeZone: TIME_ZONE,
      }),
      createTranslator({
        locale: "de",
        messages: await loadCatalog("use-intl", set, "de"),
        timeZone: TIME_ZONE,
      }),
    ] as unknown as ((key: string, params?: object) => string)[];
    const formatAll = (): number => {
      let total = 0;
      for (const t of ts) {
        for (const message of messages) {
          total += lengthOf(
            message.kind === "text"
              ? t(message.key)
              : t(message.key, message.kind === "interp" ? INPUT.greeting : { count: INPUT.count }),
          );
        }
      }
      return total;
    };
    return { retain: ts, formatAll };
  },
};

export default adapter;
