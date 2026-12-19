import checkout from "#locales/checkout";
import { i18n } from "./i18n";

export const pay = (amount: number): string => i18n.intl.t.scope(checkout)("pay", { amount });
