import { defineI18n } from "@typedintl/core";
import { namespaces } from "@typedintl/core/namespace";
import greet from "./locales/en/greet.mjs";

// Namespace mode: each namespace loads per locale through its import.
const i18n = defineI18n({ locales: ["en", "de"], load: namespaces() });
const tDe = await i18n.intl.loadNamespace(greet, "de");
const tEn = await i18n.intl.loadNamespace(greet, "en");
console.log(
  JSON.stringify({ de: tDe("hello", { name: "Ada" }), en: tEn("hello", { name: "Ada" }) }),
);
