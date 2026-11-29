import { describe, expect, it } from "vitest";
import { simpleSyntax } from "../../src/core/syntax.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import { ICUSyntaxError, parseICU } from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { growthBelow, midpoint } from "../helpers/complexity.js";

const TIMEOUT = 120_000;

describe("parsers stay linear on adversarial input", () => {
  const adversarial = {
    simple: [
      (size: number) => "<a".repeat(size),
      (size: number) => "{".repeat(size) + "}".repeat(size),
      (size: number) => "<b>".repeat(size) + "x" + "</i>".repeat(size),
    ],
    i18next: [
      (size: number) => "{{".repeat(size),
      (size: number) => "{{a".repeat(size) + "}}",
      (size: number) => "{{ ".repeat(size) + "x }}".repeat(size),
    ],
    icu: [
      (size: number) => `${"{a} ".repeat(size)}{`,
      (size: number) => `${"{a, select, other {x}} ".repeat(size)}{a, plural, other {`,
      (size: number) => `${"<b>x</b>".repeat(size)}<b>`,
      (size: number) => "''{a}'x".repeat(size),
      (size: number) =>
        `${"{a, select, other {".repeat(15)}x${"}}".repeat(15)}`.repeat(Math.ceil(size / 30)),
      (size: number) => "{n, plural, other {# # #}} ".repeat(size),
    ],
  } as const;
  const params = { a: "A", b: (chunks: unknown) => chunks };

  it("simpleSyntax", { timeout: TIMEOUT }, () => {
    const threshold = midpoint(4, 16);
    const growth = growthBelow(
      (size) => {
        for (const make of adversarial.simple) simpleSyntax.format(make(size), params, "en");
      },
      [10_000, 40_000],
      threshold,
      { label: "simpleSyntax adversarial 10k->40k" },
    );
    expect(growth.ratio).toBeLessThan(threshold);
  });

  it("i18nextSyntax", { timeout: TIMEOUT }, () => {
    const syntax = i18nextSyntax();
    const threshold = midpoint(4, 16);
    const growth = growthBelow(
      (size) => {
        for (let round = 0; round < 10; round++) {
          for (const make of adversarial.i18next) syntax.format(make(size), params, "en");
        }
      },
      [10_000, 40_000],
      threshold,
      { label: "i18nextSyntax adversarial 10k->40k" },
    );
    expect(growth.ratio).toBeLessThan(threshold);
  });

  it("parseICU (unclosed, deeply nested and quoted input)", { timeout: TIMEOUT }, () => {
    const unexpected: unknown[] = [];
    const parse = (template: string): void => {
      try {
        parseICU(template);
      } catch (error) {
        // Bounded failure is fine; anything but a syntax error (e.g. a stack overflow) is not.
        if (!(error instanceof ICUSyntaxError)) unexpected.push(error);
      }
    };
    const threshold = midpoint(4, 16);
    const growth = growthBelow(
      (size) => {
        for (const make of adversarial.icu) parse(make(size));
      },
      [1000, 4000],
      threshold,
      { label: "parseICU adversarial 1k->4k" },
    );
    expect(growth.ratio).toBeLessThan(threshold);
    expect(unexpected).toEqual([]);
  });

  it("the packed decoder is linear in message size", { timeout: TIMEOUT }, () => {
    let serial = 0;
    /** Pre-packed fresh templates per size: each is decoded on its first (timed) lookup. */
    const queue = new Map<number, { template: string; packed: unknown[] }[]>();
    const prepare = (size: number, count: number): void => {
      const list = queue.get(size) ?? [];
      for (let index = 0; index < count; index++) {
        serial++;
        const body = Array.from(
          { length: size },
          (_, part) =>
            [`{v${part % 7}}`, `{n, plural, one {# a${part}} other {# b}}`, ` t${part} `][part % 3],
        ).join("");
        const template = `dec${serial} ${body}`;
        // Without `ref`s the packed source is plain JSON.
        const value: unknown = JSON.parse(packCompiled([template]).source);
        list.push({ template, packed: Array.isArray(value) ? value : [] });
      }
      queue.set(size, list);
    };
    const sizes = [100, 400] as const;
    const batch = 20;
    // Warm-up + 5 rounds, for up to 3 attempts.
    for (const size of sizes) prepare(size, batch * 18);
    const threshold = midpoint(4, 16);
    const growth = growthBelow(
      (size) => {
        for (let index = 0; index < batch; index++) {
          const next = queue.get(size)?.pop();
          if (next === undefined) throw new Error("decoder queue ran dry");
          registerCompiled(next.packed, 2);
          precompiled.icuSyntax.format(next.template, { n: 2, v0: "a" }, "en");
        }
      },
      sizes,
      threshold,
      { label: "packed decode 100->400 parts" },
    );
    expect(growth.ratio).toBeLessThan(threshold);
  });
});
