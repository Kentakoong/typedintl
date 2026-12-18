import { useState } from "react";
import { useTranslations } from "../i18n";
import home from "../i18n/locales/en/home";

export function Home() {
  const t = useTranslations(home);
  const [count, setCount] = useState(1);
  return (
    <section>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("subtitle")}</p>
      {/* Rich text: each ICU tag gets a renderer and the result is a ReactNode. */}
      <p>
        {t("terms", {
          link: (children) => (
            <a href="https://example.com/terms" rel="noreferrer">
              {children}
            </a>
          ),
        })}
      </p>
      <p>{t("inbox", { count })}</p>
      <button type="button" onClick={() => setCount((value) => value + 1)}>
        {t("actions.add")}
      </button>
      <button type="button" onClick={() => setCount(0)}>
        {t("actions.clear")}
      </button>
    </section>
  );
}
