/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "../fixtures/hello-world/App";
import { IntlProvider, useLocale, useTranslations } from "../fixtures/hello-world/i18n";

function HelloWithLocale() {
  const t = useTranslations();
  const [locale] = useLocale();
  const typed: "en" | "de" = locale;
  return <p>{`${typed}: ${String(t("hello", { name: "Ada" }))}`}</p>;
}

// The fixture is the getting-started hello world, verbatim: it must compile (type tests) and run.
describe("hello world", () => {
  it("renders the default locale with params", () => {
    expect(renderToString(<App />)).toBe("<p>Hello, Ada!</p>");
  });

  it("renders the loaded locale and types the locale union", () => {
    expect(
      renderToString(
        <IntlProvider locale="de">
          <HelloWithLocale />
        </IntlProvider>,
      ),
    ).toBe("<p>de: Hallo, Ada!</p>");
  });
});
