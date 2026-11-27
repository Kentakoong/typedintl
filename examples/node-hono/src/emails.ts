import type { i18n } from "./i18n.ts";

/** Render a plain-text email with the recipient's locale (`i18n.forLocale(locale)`). */
export function renderWelcomeEmail(
  { t }: ReturnType<typeof i18n.forLocale>,
  name: string,
  credits: number,
) {
  return {
    subject: t("emails.welcome.subject", { name }),
    text: `${t("emails.welcome.body", { name, credits })}\n\n${t("emails.welcome.signature")}`,
  };
}
