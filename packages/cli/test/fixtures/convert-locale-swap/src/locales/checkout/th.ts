import type { TranslationOf } from "@typedintl/core";
import type checkout from "#locales/checkout";

export default {
  title: "ชำระเงิน",
  pay: "จ่าย {amount, number}",
} satisfies TranslationOf<typeof checkout>;
