import type { LocaleShape } from "@typedintl/core";
import type en from "../en/checkout";

export default {
  title: "Zur Kasse gehen",
  payment: { submit: "Jetzt {amount, number} bezahlen" },
} satisfies LocaleShape<typeof en>;
