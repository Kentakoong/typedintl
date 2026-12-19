import type { LocaleShape } from "@typedintl/core";
import type en from "./en.js";

// Words of the checkout.
export default {
  title: "ชำระเงิน",
  items: "{count} ชิ้น",
} as const satisfies LocaleShape<typeof en>;
