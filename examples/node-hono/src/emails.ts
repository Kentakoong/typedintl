import type { RequestIntl } from "./i18n/index.ts";

/** Render a plain-text email with the recipient's locale. */
export function renderWelcomeEmail(intl: RequestIntl, name: string, credits: number) {
  const { t } = intl;
  return {
    subject: t("emails.welcome.subject", { name }),
    text: `${t("emails.welcome.body", { name, credits })}\n\n${t("emails.welcome.signature")}`,
  };
}
