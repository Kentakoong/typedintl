import { type TranslationOf, defineMessages } from "@typedintl/core";
import type common from "#locales/common";

export default defineMessages({
  appName: "Eckladen",
  hello: "Hallo {name}",
}) satisfies TranslationOf<typeof common>;
