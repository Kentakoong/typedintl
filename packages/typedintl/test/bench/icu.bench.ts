import { describe, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { registerCompiled } from "../../src/syntax/icu/runtime/index.js";

// ICU formatting hot paths: the full parser adapter and the precompiled (packed registry) one,
// in steady state and on first use (decode + Intl setup).

const MESSAGES = {
  plain: "Hello {name}, welcome back!",
  plural: "{count, plural, =0 {No items} one {# item} other {# items}} in your cart",
  select: "{gender, select, female {She} male {He} other {They}} replied",
  number: "Total: {amount, number, ::currency/EUR .00}",
  date: "Due {due, date, ::yyyyMMMd}",
  rich: "Read the <link>terms of {site}</link> and <b>agree</b>",
} as const;
const PARAMS = {
  name: "Ada",
  count: 3,
  gender: "female",
  amount: 1234.5,
  due: new Date(Date.UTC(2026, 10, 29)),
  site: "Shop",
  link: (chunks: unknown) => ({ link: chunks }),
  b: (chunks: unknown) => ({ b: chunks }),
};

const packed = packCompiled(Object.values(MESSAGES));
const payload: unknown = JSON.parse(packed.source);
if (!Array.isArray(payload)) throw new TypeError("packCompiled did not return an array");
registerCompiled(payload, packed.version);

const full = createICUSyntax();
const pre = precompiled.createICUSyntax();
const intl = createIntl({ defaultLocale: "en", locales: { en: MESSAGES }, syntax: pre });

const entries = Object.entries(MESSAGES);

describe("ICU formatting", () => {
  for (const [name, template] of entries) {
    it(`steady state: ${name}`, async ({ bench }) => {
      await bench.compare(
        bench(`full ${name}`, () => {
          full.format(template, PARAMS, "en");
        }),
        bench(`precompiled ${name}`, () => {
          pre.format(template, PARAMS, "en");
        }),
        { time: 150 },
      );
    });
  }

  it("steady state: t() over every kind, and formatToParts with tags", async ({ bench }) => {
    await bench.compare(
      bench("t() x6 (precompiled)", () => {
        for (const [key] of entries) Reflect.apply(intl.t, undefined, [key, PARAMS]);
      }),
      bench("formatToParts rich (precompiled)", () => {
        pre.formatToParts?.(MESSAGES.rich, PARAMS, "en");
      }),
      { time: 150 },
    );
  });

  it("first call: decode + Intl setup on a fresh adapter", async ({ bench }) => {
    // Re-registering drops the decoded IR, so each round decodes again.
    await bench.compare(
      bench("first call x6 (precompiled: decode + Intl)", () => {
        registerCompiled(payload, packed.version);
        const adapter = precompiled.createICUSyntax();
        for (const [, template] of entries) adapter.format(template, PARAMS, "de");
      }),
      bench("first call x6 (full: parse + Intl)", () => {
        const adapter = createICUSyntax();
        for (const [, template] of entries) adapter.format(template, PARAMS, "de");
      }),
      { time: 300 },
    );
  });
});
