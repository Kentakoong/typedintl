import type { TranslationOf } from "@typedintl/core";
import type common from "#locales/common";

export default {
  appName: "Eckladen",
  hello: "Hallo {name}",
} satisfies TranslationOf<typeof common>;
