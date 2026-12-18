import { lazy, Suspense, useState } from "react";
import { Home } from "./components/home";
import { LocaleSwitcher } from "./components/locale-switcher";
import { SignUpForm } from "./components/signup-form";
import { useTranslations } from "./i18n";
import common from "./i18n/locales/en/common";

const Checkout = lazy(() => import("./components/checkout"));

type Page = "home" | "checkout" | "signUp";
const pages = ["home", "checkout", "signUp"] as const satisfies readonly Page[];

export function App() {
  const t = useTranslations(common);
  const [page, setPage] = useState<Page>("home");
  return (
    <>
      <header>
        <strong>{t("appName")}</strong>
        <nav>
          {pages.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={name === page}
              onClick={() => setPage(name)}
            >
              {t(`nav.${name}`)}
            </button>
          ))}
        </nav>
        <LocaleSwitcher />
      </header>
      <main>
        {page === "home" ? <Home /> : null}
        {page === "signUp" ? <SignUpForm /> : null}
        {page === "checkout" ? (
          <Suspense fallback={<p>{t("loading")}</p>}>
            <Checkout />
          </Suspense>
        ) : null}
      </main>
    </>
  );
}
