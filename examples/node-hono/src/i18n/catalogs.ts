import type { LocaleShape } from "typedintl";
import { common as deCommon } from "./locales/de/common.ts";
import { emails as deEmails } from "./locales/de/emails.ts";
import { errors as deErrors } from "./locales/de/errors.ts";
import { fields as deFields } from "./locales/de/fields.ts";
import { common as enCommon } from "./locales/en/common.ts";
import { emails as enEmails } from "./locales/en/emails.ts";
import { errors as enErrors } from "./locales/en/errors.ts";
import { fields as enFields } from "./locales/en/fields.ts";

export const en = {
  common: enCommon,
  errors: enErrors,
  fields: enFields,
  emails: enEmails,
} as const;

/** A server has no bundle-size pressure: every locale is inline and checked at compile time. */
export const de = {
  common: deCommon,
  errors: deErrors,
  fields: deFields,
  emails: deEmails,
} satisfies LocaleShape<typeof en>;

export const locales = ["en", "de"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = "en" satisfies Locale;
