import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config";

/** A new instance: the server render and the browser each have their own. */
export const createI18n = () => defineI18n({ config, load: namespaces() });

export type I18n = ReturnType<typeof createI18n>;
export type Locale = (typeof config.locales)[number];
