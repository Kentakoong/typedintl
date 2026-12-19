import type { LocaleShape } from "@typedintl/core";
import type en from "./en.js";

export default { title: "มีบางอย่างผิดพลาด", retry: "ลองใหม่" } as const satisfies LocaleShape<
  typeof en
>;
