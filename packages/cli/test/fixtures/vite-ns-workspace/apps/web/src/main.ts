import { defineI18n } from "@typedintl/core";
import { namespaces } from "@typedintl/core/namespace";
import forms from "../../../packages/kit/locales/en/forms";
import config from "../typedintl.config";
import home from "./locales/en/home";

const i18n = defineI18n({ config, load: namespaces() });

/** The app's words and the kit package's, in `locale`. */
async function render(locale: "en" | "de"): Promise<string> {
  await i18n.intl.setLocale(locale);
  const [tHome, tForms] = await Promise.all([
    i18n.intl.loadNamespace(home),
    i18n.intl.loadNamespace(forms),
  ]);
  return `${tHome("title")} | ${tForms("email.label")}`;
}

declare global {
  /** The renderer, for the test that runs the built app. */
  var renderSignup: typeof render | undefined;
}
globalThis.renderSignup = render;
