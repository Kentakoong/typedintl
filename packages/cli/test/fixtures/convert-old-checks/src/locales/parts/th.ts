import type { LocaleShape } from "@typedintl/core";
import type en from "./en.js";

const deep = { pay: "จ่าย" } as const satisfies LocaleShape<typeof en>["deep"];

export default { title: "ชื่อ", deep } satisfies LocaleShape<typeof en>;
