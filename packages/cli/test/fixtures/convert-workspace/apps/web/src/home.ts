import button from "@acme/ui/locales/button/en";
import { i18n } from "./i18n";

export function labels(): string[] {
  const t = i18n.intl.t.scope("home");
  return [t("title"), i18n.intl.t.scope(button)("cancel")];
}
