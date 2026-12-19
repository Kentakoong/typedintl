import { i18n } from "./i18n";

export const greet = (): string => i18n.intl.t.scope("common")("hello");
