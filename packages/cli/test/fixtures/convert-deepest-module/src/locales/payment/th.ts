import type { LocaleShape } from "@typedintl/core";
import type en from "./en";

export default {
  billing: { required: "ต้องมี {field}", card: "บัตร" },
  title: "จ่าย",
} satisfies LocaleShape<typeof en>;
