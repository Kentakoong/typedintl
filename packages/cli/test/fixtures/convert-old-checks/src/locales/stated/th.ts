import type { LocaleShape, TranslationOf } from "@typedintl/core";
import type stated from "#locales/stated";
import type en from "./en.js";

const th = { title: "ชื่อ" } satisfies TranslationOf<typeof stated>;
th satisfies LocaleShape<typeof en>;
export default th;
