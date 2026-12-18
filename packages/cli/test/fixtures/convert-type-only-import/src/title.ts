import { i18n } from "./i18n";
import type checkout from "./locales/checkout/en";

export type CheckoutWords = typeof checkout;

export const title = (): string => i18n.intl.t.scope("checkout")("title");
