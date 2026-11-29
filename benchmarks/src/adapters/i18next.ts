import { INPUT } from "../scenarios.ts";
import { i18nextAdapter } from "./i18next-shared.ts";

export default i18nextAdapter({
  id: "i18next",
  label: "i18next",
  packages: ["i18next"],
  notes: {
    plural: "`_zero/_one/_other` keys + `count`",
    select: "`context` keys (`invite_female`)",
    numberDate: "built-in `currency` and `datetime` formatters",
  },
  na: { rich: "no rich text in core (react-i18next `<Trans>` renders it)" },
  syntaxCases: (t) => ({
    plural: () => t("items", { count: INPUT.count }),
    select: () => t("invite", { context: INPUT.gender }),
    numberDate: () => t("payment", { amount: INPUT.amount, date: INPUT.date }),
  }),
});
