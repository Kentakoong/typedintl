import { defineI18n } from "@typedintl/core";
import { namespaces } from "@typedintl/core/namespace";
import { emailFieldWords } from "@fixture/kit/email-field";
import forms from "@fixture/kit/locales/forms";
import home from "#locales/home";
import config from "../typedintl.config";

const i18n = defineI18n({ config, load: namespaces() });

/** The app's words and the kit package's, in `locale`. */
async function render(locale: "en" | "de"): Promise<string> {
  await i18n.intl.setLocale(locale);
  const [tHome, tForms, tField] = await Promise.all([
    i18n.intl.loadNamespace(home),
    i18n.intl.loadNamespace(forms),
    i18n.intl.loadNamespace(emailFieldWords),
  ]);
  return `${tHome("title")} | ${tForms("email.label")} | ${tField("email.required")}`;
}

declare global {
  /** The renderer, for the test that runs the built app. */
  var renderSignup: typeof render | undefined;
}
globalThis.renderSignup = render;
