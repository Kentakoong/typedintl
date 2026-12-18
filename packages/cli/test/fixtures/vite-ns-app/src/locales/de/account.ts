import { type TranslationOf, defineMessages } from "@typedintl/core";
import type account from "#locales/account";

export default defineMessages({ title: "Dein Konto", logout: "Abmelden" }) satisfies TranslationOf<
  typeof account
>;
