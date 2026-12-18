import { i18n, useLocale, useTranslations } from "../i18n";
import common from "../i18n/locales/en/common";

export function LocaleSwitcher() {
  const t = useTranslations(common);
  const [locale, setLocale] = useLocale(); // changes are stored and <html lang> follows
  return (
    <label>
      {t("language.label")}
      <select
        value={locale}
        onChange={(event) => {
          const next = i18n.locales.find((candidate) => candidate === event.target.value);
          if (next !== undefined) void setLocale(next);
        }}
      >
        {i18n.locales.map((code) => (
          <option key={code} value={code}>
            {t(`language.${code}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
