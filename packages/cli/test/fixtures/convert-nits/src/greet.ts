import common from "@/locales/common/en";
import { i18n } from "./i18n";

export type Words = typeof common;
export const greet = (): string => i18n.intl.t.scope("common")("hello");
