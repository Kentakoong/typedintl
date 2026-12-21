import { useParams } from "@tanstack/react-router";
import { bundledWords } from "@typedintl/core/namespace";
import fatal from "#locales/fatal";
import { i18n } from "../i18n";

/**
 * The router's error page. It renders when something threw, so it never suspends: its words are
 * bundled, read by locale as it renders. In the browser the page's language came with the page;
 * another one reads as English until its words loaded (a switch to it starts their load).
 */
export function Fatal() {
  const { locale } = useParams({ strict: false });
  const copy = bundledWords(fatal)[i18n.isLocale(locale) ? locale : i18n.defaultLocale];
  if (copy === undefined) return null;
  return (
    <main>
      <h1 data-testid="fatal-title">{copy.title}</h1>
      <p>{copy.hint}</p>
    </main>
  );
}
