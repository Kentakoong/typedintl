import { type TranslationOf, defineMessages } from "@typedintl/core";
import type shell from "#locales/shell";

export default defineMessages({
  appName: "ร้านหัวมุม",
  hello: "สวัสดี {name}",
}) satisfies TranslationOf<typeof shell>;
