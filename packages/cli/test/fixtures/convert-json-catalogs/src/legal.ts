import { i18n } from "./i18n";
import terms from "./locales/en/legal.json" with { type: "json" };

export const legal = (): string => i18n.intl.t.scope(terms)("terms");
