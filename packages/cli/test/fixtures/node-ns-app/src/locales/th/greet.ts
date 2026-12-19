import type { TranslationOf } from "@typedintl/core";
import type greet from "#locales/greet";

export default { hello: "สวัสดี {name}" } satisfies TranslationOf<typeof greet>;
