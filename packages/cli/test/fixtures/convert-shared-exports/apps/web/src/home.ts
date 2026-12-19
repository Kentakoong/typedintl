import labels from "../../../packages/kit/src/locales/labels/en";
import forms from "../../../packages/text/locales/forms/en";
import { i18n } from "./i18n";

export const home = (): string[] => [
  i18n.intl.t.scope(labels)("save"),
  i18n.intl.t.scope(forms)("required"),
  i18n.intl.t.scope("home")("title"),
];
