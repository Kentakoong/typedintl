import notice from "#locales/notice";
import { useTranslations } from "../i18n";

/**
 * On every page, with bundled words. A server-rendered page hydrates with the words it carried.
 * After a link to another language the render waits for that language's words, as for any
 * namespace, and shows English only if they could not be fetched.
 */
export function Footer() {
  const t = useTranslations(notice);
  return <footer data-testid="notice">{t("demo")}</footer>;
}
