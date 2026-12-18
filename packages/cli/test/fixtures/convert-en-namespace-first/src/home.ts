import home from "@/locales/pages/home/en";
import { i18n } from "./i18n";

// Through the tsconfig path alias.
export const welcome = (): string => i18n.intl.t.scope(home)("title");
