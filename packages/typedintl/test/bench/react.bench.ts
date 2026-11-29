import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { IntlProvider, useTranslations } from "../../src/providers/react/index.js";

const intl = createIntl({ defaultLocale: "en", locales: { en: { greeting: "Hello {name}!" } } });

function Item({ index }: { readonly index: number }): ReactNode {
  const translate = useTranslations<{ greeting: string }>();
  return createElement("li", null, translate("greeting", { name: `#${String(index)}` }));
}

const tree = createElement(
  IntlProvider,
  { intl },
  createElement(
    "ul",
    null,
    Array.from({ length: 100 }, (_, index) => createElement(Item, { key: index, index })),
  ),
);

describe("React provider", () => {
  it("benchmarks SSR of 100 useTranslations consumers", async ({ bench }) => {
    await bench("renderToString 100 consumers", () => {
      renderToString(tree);
    }).run({ time: 150 });
  });
});
