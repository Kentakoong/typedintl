import type { i18n } from "./i18n.ts";
import emails from "./locales/en/emails.ts";

/** Render a plain-text email in the recipient's locale (`i18n.forLocale(locale)`). */
export async function renderWelcomeEmail(
  intl: ReturnType<typeof i18n.forLocale>,
  name: string,
  credits: number,
) {
  const t = await intl.loadNamespace(emails);
  return {
    subject: t("welcome.subject", { name }),
    text: `${t("welcome.body", { name, credits })}\n\n${t("welcome.signature")}`,
  };
}
