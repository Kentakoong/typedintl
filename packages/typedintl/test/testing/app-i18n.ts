// An app's i18n module, for the typed `vi.mock(import(...))` fixtures in vi-mock.test-d.ts: the
// hooks bound by `createReactIntl`, React's `defineI18n` and `createNextIntl`. Never executed.
import { createIntl, defineI18n } from "@typedintl/core";
import { createNextIntl } from "@typedintl/core/providers/next";
import { createReactIntl, defineI18n as defineReactI18n } from "@typedintl/core/providers/react";

export const en = { pages: { home: { title: "Home", greeting: "Hello {name}" } } } as const;

export const intl = createIntl({ defaultLocale: "en", locales: { en, th: undefined } });

export const { useLocale, useTranslations } = createReactIntl(intl);

export const react = defineReactI18n({ messages: en, locales: ["en", "th"] });

export const next = createNextIntl(defineI18n({ messages: en, locales: ["en", "th"] }));
