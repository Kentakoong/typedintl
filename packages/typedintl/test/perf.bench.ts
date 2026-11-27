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

const thousand: Record<string, string> = {};
for (let i = 0; i < 1000; i++) thousand[`m${i}`] = `Hello {name} number ${i}`;
const icuThousand = createIntl({
  defaultLocale: "en",
  locales: { en: thousand },
  syntax: createICUSyntax(),
});
const namespaceData = (i: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: 200 }, (_, k) => [`k${k}`, `v${i}-${k}`]));
const hoistedSelector = ($: { nested: { deep: { label: unknown } } }): unknown =>
  $.nested.deep.label;

describe("core runtime scaling", () => {
  it("benchmarks ICU t() across 1000 distinct messages (beyond the old 256-entry LRU)", async ({
    bench,
  }) => {
    let i = 0;
    await bench("ICU t() over 1000 messages", () => {
      Reflect.apply(icuThousand.t, undefined, [`m${i++ % 1000}`, { name: "Ada" }]);
    }).run({ time: 100 });
  });

  it("benchmarks loading 80 namespaces of 200 keys (linear merge)", async ({ bench }) => {
    await bench("loadNamespace x80", async () => {
      const intl = createIntl({
        defaultLocale: "en",
        locales: { en: {} },
        load: (_l, ns) => namespaceData(Number(ns?.slice(2))),
      });
      await Promise.all(Array.from({ length: 80 }, (_, n) => intl.loadNamespace(`ns${n}`)));
    }).run({ time: 150 });
  });

  it("benchmarks a hoisted selector (memoized key)", async ({ bench }) => {
    await bench("hoisted selector lookup", () => {
      Reflect.apply(simpleIntl.t, undefined, [hoistedSelector, { id: 42 }]);
    }).run({ time: 100 });
  });
});
