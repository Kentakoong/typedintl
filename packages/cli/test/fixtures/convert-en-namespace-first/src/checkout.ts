import { i18n } from "./i18n";
import checkout from "./locales/checkout/en";

export const title = (): string => i18n.intl.t.scope(checkout)("title");
