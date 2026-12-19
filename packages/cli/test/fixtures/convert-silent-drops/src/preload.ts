import { createNamespaceSet } from "@typedintl/core/namespace";
import { i18n } from "./i18n";
import common from "./locales/common/en";

const namespaces = createNamespaceSet(i18n);

// One entry is a namespace string, the other a namespace's import already.
export const ready = (): unknown => namespaces.preload("en", ["checkout", common]);
