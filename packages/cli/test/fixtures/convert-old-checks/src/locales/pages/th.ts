import type { LocaleShape } from "@typedintl/core";
import type en from "./en.js";

const th = {
  home: "หน้าแรก",
} as const satisfies LocaleShape<typeof en>;

export default th;
