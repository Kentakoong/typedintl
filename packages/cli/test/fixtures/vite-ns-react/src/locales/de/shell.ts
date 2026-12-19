import type { TranslationOf } from "@typedintl/core";
import type shell from "#locales/shell";

export default {
  appName: "Eckladen",
  hello: "Hallo {name}",
} satisfies TranslationOf<typeof shell>;
