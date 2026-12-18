import type { LocaleShape } from "@typedintl/core";
import type { forms as enForms } from "./en";

export const forms: LocaleShape<typeof enForms> = {
  required: "จำเป็น",
  email: { label: "อีเมล", invalid: "อีเมลไม่ถูกต้อง" },
};
