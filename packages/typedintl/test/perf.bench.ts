import { describe, it } from "vitest";
import { checkProject, createMemorySourceProvider } from "../../cli/src/index.js";
import { createIntl } from "../src/core/index.js";
import { createIntlFormatters } from "../src/intl/index.js";
import { createICUSyntax } from "../src/syntax/icu/index.js";

const en = {
  greeting: "Hello {name}!",
  items: "{count, plural, =0 {No items} one {# item} other {# items}}",
  price: "{amount, number, ::currency/USD .00}",
  nested: { deep: { label: "Order #{id}" } },
} as const;

const simpleIntl = createIntl({ defaultLocale: "en", locales: { en } });
const icuIntl = createIntl({ defaultLocale: "en", locales: { en }, syntax: createICUSyntax() });
const fmt = createIntlFormatters({ locale: "en-US", timeZone: "UTC" });

const syntheticFiles: Record<string, string> = {
  "locales/en.json": JSON.stringify({ title: "Home", greeting: "Hello {name}" }),
  "locales/th.json": JSON.stringify({ title: "หน้าแรก", greeting: "สวัสดี {name}" }),
};
for (let i = 0; i < 40; i++) {
  syntheticFiles[`src/Page${i}.tsx`] =
    `export function Page${i}() { return <div>{t("title")}{t("greeting", { name: "Ada" })}</div>; }`;
}
const provider = createMemorySourceProvider(syntheticFiles);

describe("typedintl performance benchmarks", () => {
  it("compares simple string key vs selector lookup", async ({ bench }) => {
    await bench.compare(
      bench("simple string key lookup", () => {
        simpleIntl.t("greeting", { name: "Ada" });
      }),
      bench("selector lookup", () => {
        simpleIntl.t(($) => $.nested.deep.label, { id: 42 });
      }),
      { time: 100 },
    );
  });

  it("benchmarks cached Intl number + date formatting", async ({ bench }) => {
    await bench("cached Intl number + plainDate", () => {
      fmt.number(12345.67);
      fmt.plainDate("2026-11-27");
    }).run({ time: 100 });
  });

  it("benchmarks ICU plural + currency skeleton (cached)", async ({ bench }) => {
    await bench("ICU plural + currency skeleton", () => {
      icuIntl.t("items", { count: 5 });
      icuIntl.t("price", { amount: 99.5 });
    }).run({ time: 100 });
  });

  it("benchmarks CLI checkProject (40 TSX + 2 JSON files)", async ({ bench }) => {
    await bench("CLI checkProject", async () => {
      await checkProject(provider, {
        defaultLocale: "en",
        locales: ["en", "th"],
        catalogs: ["locales/*.json"],
        include: ["src/**/*.tsx"],
      });
    }).run({ time: 150 });
  });
});
