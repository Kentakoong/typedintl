import type { LocaleShape } from "@typedintl/core";
import type { common as enCommon } from "./en";

export const common: LocaleShape<typeof enCommon> = {
  appName: "ร้าน",
  nav: { home: "หน้าแรก", checkout: "ชำระเงิน" },
};
