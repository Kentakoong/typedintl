import type { LocaleShape, TranslationOf } from "@typedintl/core";
import type payment from "#locales/payment";
import type en from "./en.js";

export default {
  card: "บัตร",
} as const satisfies LocaleShape<typeof en> satisfies TranslationOf<typeof payment>;
