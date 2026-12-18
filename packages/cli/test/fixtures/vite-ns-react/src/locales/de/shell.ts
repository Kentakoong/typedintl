import { type TranslationOf, defineMessages } from "@typedintl/core";
import type shell from "#locales/shell";

export default defineMessages({
  appName: "Eckladen",
  hello: "Hallo {name}",
}) satisfies TranslationOf<typeof shell>;
