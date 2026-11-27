import type { LocaleShape } from "typedintl";
import { checkout as deCheckout } from "./locales/de/checkout";
import { common as deCommon } from "./locales/de/common";
import { home as deHome } from "./locales/de/home";
import { product as deProduct } from "./locales/de/product";
import { checkout as enCheckout } from "./locales/en/checkout";
import { common as enCommon } from "./locales/en/common";
import { home as enHome } from "./locales/en/home";
import { product as enProduct } from "./locales/en/product";

/** One catalog per locale: shared namespace (`common`) plus one per feature. */
export const en = {
  common: enCommon,
  home: enHome,
  checkout: enCheckout,
  product: enProduct,
} as const;

/** Checked against the default locale: a missing or extra key anywhere is a compile error. */
export const de = {
  common: deCommon,
  home: deHome,
  checkout: deCheckout,
  product: deProduct,
} satisfies LocaleShape<typeof en>;
