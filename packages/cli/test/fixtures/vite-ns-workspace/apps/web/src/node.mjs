/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-type-assertion -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
import { emailFieldWords } from "@fixture/kit/email-field";
import forms from "@fixture/kit/locales/forms";
// The app under plain Node.js (`node src/node.mjs <locale>`): with `--import @typedintl/cli/register`
// each import of a namespace module is a handle with a loader per locale; without it, the default
// locale's words.
import { defineI18n } from "@typedintl/core";
import { namespaces } from "@typedintl/core/namespace";
import home from "#locales/home";

const HANDLE = Symbol.for("typedintl.namespace");
/**
 * The id and locales of what an import of a namespace module became.
 *
 * @param {object} value - The import.
 * @returns {{ id: unknown, locales: string[] }} Its id, and the locales it has a loader for.
 */
const info = (value) => {
  /** @type {{ id?: unknown, loaders?: object }} */
  const state = Reflect.get(value, HANDLE) ?? {};
  return { id: state.id, locales: Object.keys(state.loaders ?? {}).toSorted() };
};

const i18n = defineI18n({ locales: ["en", "de"], load: namespaces() });
const locale = /** @type {"en" | "de"} */ (process.argv[2] ?? "en");
await i18n.intl.setLocale(locale);
const [tHome, tForms, tField] = await Promise.all([
  i18n.intl.loadNamespace(home),
  i18n.intl.loadNamespace(forms),
  i18n.intl.loadNamespace(emailFieldWords),
]);
console.log(
  JSON.stringify({
    namespaces: { home: info(home), forms: info(forms), sameForms: emailFieldWords === forms },
    words: `${tHome("title")} | ${tForms("email.label")} | ${tField("email.required")}`,
  }),
);
