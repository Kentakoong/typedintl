import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config";

// No catalog: each namespace is the catalog module a module imports.
export const i18n = defineI18n({ config, load: namespaces() });
