import type { TranslationOf } from "@typedintl/core";
import type shell from "#locales/shell";

export default {
  appName: "ร้านหัวมุม",
  hello: "สวัสดี {name}",
} satisfies TranslationOf<typeof shell>;
