import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu";

export const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
