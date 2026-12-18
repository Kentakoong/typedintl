import common from "@/locales/en/common";
import { i18n } from "./i18n";

export const greet = (name: string): string => i18n.intl.t.scope(common)("hello", { name });
