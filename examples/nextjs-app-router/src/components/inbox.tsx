"use client";

import { useState } from "react";
import { useTranslations } from "../i18n";
import home from "../i18n/locales/en/home";

/** A Client Component: `useTranslations(home)` is typed by the `home` namespace's words. */
export function Inbox() {
  const t = useTranslations(home);
  const [count, setCount] = useState(1);
  return (
    <section>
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
