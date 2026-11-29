import ICU from "i18next-icu";
import { INPUT } from "../scenarios.ts";
import { i18nextAdapter } from "./i18next-shared.ts";

export default i18nextAdapter({
  id: "i18next-icu",
  label: "i18next + i18next-icu",
  packages: ["i18next", "i18next-icu", "intl-messageformat"],
  plugin: () => new ICU(),
  na: { rich: "i18next-icu parses with `ignoreTag: true`; react-i18next `<Trans>` renders tags" },
  syntaxCases: (t) => ({
    plural: () => t("items", { count: INPUT.count }),
    select: () => t("invite", { gender: INPUT.gender }),
    numberDate: () => t("payment", { amount: INPUT.amount, date: INPUT.date }),
  }),
});
