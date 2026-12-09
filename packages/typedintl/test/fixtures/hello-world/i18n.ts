import { defineI18n } from "@typedintl/core/providers/react";
export const { IntlProvider, useTranslations, useLocale } = defineI18n({
  messages: { hello: "Hello, {name}!" }, // default locale "en", built-in simple syntax
  load: { de: { hello: "Hallo, {name}!" } },
});
