import { type TranslationOf, defineMessages } from "@typedintl/core";
import type greet from "#locales/greet";

export default defineMessages({ hello: "สวัสดี {name}" }) satisfies TranslationOf<typeof greet>;
