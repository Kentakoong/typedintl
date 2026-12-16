import { describe, expect, it } from "vitest";
import { syntheticCatalog, tscStats } from "../helpers/tsc-program.js";

const message = (section: number, key: number): string =>
  key % 5 === 0
    ? `{count, plural, =0 {None in ${section}} one {# item ${key}} other {# items ${key}}}`
    : `Hello {firstName} {lastName}, notice ${key} in section ${section}`;

/** Params of the message `message` builds for `key`. */
const paramsOf = (key: number): string =>
  key % 5 === 0 ? `{ count: 2 }` : `{ firstName: "Ada", lastName: "Lovelace" }`;

type Style = "simple" | "icu" | "messagesOf" | "descriptor" | "selector";

/**
 * Instantiations one call adds on a 2,000-key flat catalog: the program with the call minus the same
 * program without it (which includes type-checking typedintl's sources).
 */
function oneCall(style: Style): number {
  const catalog = syntheticCatalog(40, 50, message, true);
  const key = catalog.keyOf(3, 1);
  const icu = style === "icu";
  const usage = [
    `import { createIntl, messagesOf, msg } from "@typedintl/core";`,
    icu ? `import { icuSyntax } from "@typedintl/core/syntax/icu";` : "",
    `import { en } from "./catalog.js";`,
    `const { t } = createIntl({ defaultLocale: "en", locales: { en }${icu ? ", syntax: icuSyntax" : ""} });`,
    `const m = messagesOf(t);`,
    `void msg;`,
  ].join("\n");
  const params = `{ firstName: "Ada", lastName: "Lovelace" }`;
  const call = {
    simple: `t("${key}", ${params})`,
    icu: `t("${key}", ${params})`,
    messagesOf: `m.${key}(${params})`,
    descriptor: `t(msg("${key}", ${params}))`,
    selector: `t(($) => $.${key}, ${params})`,
  }[style];
  const without = tscStats({
    "catalog.ts": catalog.source,
    "usage.ts": `${usage}\nvoid t; void m;\n`,
  });
  const withCall = tscStats({
    "catalog.ts": catalog.source,
    "usage.ts": `${usage}\nvoid m;\nexport const out = ${call};\n`,
  });
  const added = withCall.instantiations - without.instantiations;
  if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
    process.stdout.write(`[types] one ${style} call: ${added} instantiations\n`);
  }
  return added;
}

describe("type-checking cost", () => {
  it("a single call does not type every message of the catalog", { timeout: 120_000 }, () => {
    // The string-key overload's `P` constraint and params were evaluated with `TPath` still at its
    // constraint (every key), and the descriptor overload fell back to every key for a string
    // argument: one ICU call with params added ~660k instantiations on 2,000 keys. Then ~45k; ~28k
    // since key unions are built from the leaves up; ~27k with the string-key overload tried first.
    // A selector-only program now also builds the key union (~26k, once per translator) as the
    // string-key overload refuses the selector; after a string call, a selector call costs ~430
    // more than before, and each later one ~60 more.
    const budgets = {
      simple: 29_500,
      icu: 30_500,
      messagesOf: 13_700,
      descriptor: 16_000,
      selector: 76_000,
    } as const satisfies Record<Style, number>;
    for (const style of ["simple", "icu", "messagesOf", "descriptor", "selector"] as const) {
      expect(oneCall(style)).toBeLessThan(budgets[style]);
    }
  });

  it("thousands of root calls on 25,000 keys stay within budget", { timeout: 300_000 }, () => {
    const sections = 250;
    const catalog = syntheticCatalog(sections, 100, message, false);
    const calls = 2000;
    const call = (index: number): string => {
      const section = index % sections;
      const key = (index * 7) % 100;
      const params = key % 5 === 0 ? `{ count: 2 }` : `{ firstName: "Ada", lastName: "Lovelace" }`;
      return `t("${catalog.keyOf(section, key)}", ${params})`;
    };
    const head = [
      `import { createIntl } from "@typedintl/core";`,
      `import { icuSyntax } from "@typedintl/core/syntax/icu";`,
      `import { en } from "./catalog.js";`,
      `const { t } = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });`,
    ].join("\n");
    // One array of calls: a statement per call would also measure TypeScript's control-flow walk
    // back to `t` from each reference, which grows with the number of statements before it.
    const one = tscStats({
      "catalog.ts": catalog.source,
      "usage.ts": `${head}\nexport const out = [${call(0)}];\n`,
    });
    const many = tscStats({
      "catalog.ts": catalog.source,
      "usage.ts": [
        head,
        `export const out = [`,
        ...Array.from({ length: calls }, (_, index) => `  ${call(index)},`),
        `];`,
        // A mistyped key, and a plain string narrowed by `t.has` over the whole translator, typed
        // every message of the catalog (millions of instantiations, then "excessively deep").
        `// @ts-expect-error a mistyped key`,
        `export const typo = t("s1.nope", { firstName: "Ada" });`,
        `export const narrowed = (code: string) => (t.has(code) ? t(code) : "");`,
        "",
      ].join("\n"),
    });
    const instantiations = (many.instantiations - one.instantiations) / calls;
    const milliseconds = ((many.checkTime - one.checkTime) * 1000) / calls;
    // Check time is logged, not asserted: it moves with machine load. The instantiation count is
    // deterministic and is the guard.
    process.stdout.write(
      `[types] ${calls} root calls on 25,000 keys: ${instantiations.toFixed(0)} instantiations, ${milliseconds.toFixed(3)} ms per call\n`,
    );
    // ~243 instantiations (parsing each call's message included; ~291 before the string-key
    // overload was tried first). Before, the mistyped key alone added ~2,900 per call.
    expect(instantiations).toBeLessThan(270);
  });

  it("scopes, t.has and t.match on 25,000 keys stay within budget", { timeout: 300_000 }, () => {
    const sections = 250;
    const catalog = syntheticCatalog(sections, 100, message, false);
    const source = catalog.source.replace(
      / as const;\n$/u,
      `;\nexport const en = { ...base, status: { "200": "OK", "404": "Not found {path}" } } as const;\n`,
    );
    const files = (usage: string) => ({
      "catalog.ts": source.replace("export const en =", "const base ="),
      "usage.ts": [
        `import { createIntl } from "@typedintl/core";`,
        `import { icuSyntax } from "@typedintl/core/syntax/icu";`,
        `import { en } from "./catalog.js";`,
        `const { t } = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });`,
        usage,
        "",
      ].join("\n"),
    });
    const declared = tscStats(files("void t;")).instantiations;
    const used = tscStats(
      files(
        [
          `const scoped = t.scope("s3");`,
          `export const out = [`,
          ...Array.from({ length: 30 }, (_, key) => `  scoped("k${key}", ${paramsOf(key)}),`),
          `];`,
          `export const has = scoped.has("k4");`,
          `export const narrowed = (code: string) => (t.has(code) ? t(code) : "");`,
          `export const matched = [t.match("status", "200"), t.match("status", "404", { path: "/x" })];`,
        ].join("\n"),
      ),
    ).instantiations;
    if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
      process.stdout.write(
        `[types] one scope with 30 calls, t.has and t.match on 25,000 keys: ${used - declared} instantiations\n`,
      );
    }
    // ~218k: key unions are built from the leaves up, levels of only strings add no list, map or
    // scope paths, and alias bodies over the catalog are not re-instantiated per call. Was ~1.1M.
    expect(used - declared).toBeLessThan(240_000);
  });
});
