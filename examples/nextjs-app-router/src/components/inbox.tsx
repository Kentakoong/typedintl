"use client";

import { useState } from "react";
import { useTranslations } from "../i18n";

/** A Client Component: `useTranslations` is typed against the default catalog, scoped to "home". */
export function Inbox() {
  const t = useTranslations("home");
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
