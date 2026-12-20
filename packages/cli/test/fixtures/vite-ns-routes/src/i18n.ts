import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config";

export const i18n = defineI18n({ config, load: namespaces() });

export type Locale = "en" | "de";
