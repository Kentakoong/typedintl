import { locales, useLocale, useOnLocaleChange, useTranslations } from "../i18n";
import { persistLocale } from "../i18n/locale-storage";

export function LocaleSwitcher() {
  const t = useTranslations("common");
  const [locale, setLocale] = useLocale();
  // Runs after every locale change (not on mount): persist it and update <html lang>.
  useOnLocaleChange(persistLocale);

  return (
    <label>
      {t("language.label")}
      <select
        value={locale}
        onChange={(event) => {
          const next = locales.find((candidate) => candidate === event.target.value);
          if (next !== undefined) void setLocale(next);
        }}
      >
        {locales.map((code) => (
          <option key={code} value={code}>
            {t(`language.${code}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
