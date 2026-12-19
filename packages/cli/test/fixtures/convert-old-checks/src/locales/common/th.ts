import type { LocaleShape } from "@typedintl/core";
import type en from "./en.js";

/** Read by a tool of the app. */
export type Source = typeof en;

export default {
  save: "บันทึก",
} as const satisfies LocaleShape<typeof en>;
