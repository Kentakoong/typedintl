import { useTranslations } from "../i18n";

const home = "home";

export function HomePage({ part }: { part: "title" | "intro" }) {
  // `pages` holds no words itself: pages.home and pages.about are the modules.
  const t = useTranslations("pages");
  return (
    <section data-page={home}>
      <h1>{t("home.title")}</h1>
      <p>{t(`home.${part}`)}</p>
    </section>
  );
}
