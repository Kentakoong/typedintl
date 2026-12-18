import type { LocaleShape } from "../../../../src/core/index.js";
import type en from "./en.js";

/** Another locale's catalog module: plain words, shaped like the default locale's. */
export default {
  title: "Kasse",
  total: "Summe: {amount}",
  items_other: "{count} Artikel",
  payment: {
    card: {
      label: "Kartennummer",
      expired: "Vor {days} Tagen abgelaufen",
    },
  },
} satisfies LocaleShape<typeof en>;
