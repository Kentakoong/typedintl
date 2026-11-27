import { checkout as enCheckout } from "./locales/en/checkout";
import { common as enCommon } from "./locales/en/common";
import { errors as enErrors } from "./locales/en/errors";
import { fields as enFields } from "./locales/en/fields";
import { home as enHome } from "./locales/en/home";
import { signup as enSignup } from "./locales/en/signup";
import { validation as enValidation } from "./locales/en/validation";

/**
 * The default locale is bundled inline: its type is what types every `t()` call, and it ends
 * every fallback chain. Other locales are loaded on demand (see `index.ts`).
 */
export const en = {
  common: enCommon,
  home: enHome,
  checkout: enCheckout,
  signup: enSignup,
  fields: enFields,
  validation: enValidation,
  errors: enErrors,
} as const;

/** Every supported locale. Adding one here makes `loaders.ts` and `locales.ts` demand its files. */
export const locales = ["en", "de"] as const;
export type Locale = (typeof locales)[number];
