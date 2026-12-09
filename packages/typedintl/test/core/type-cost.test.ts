import { describe, expect, it } from "vitest";
import { syntheticCatalog, tscStats } from "../helpers/tsc-program.js";

const message = (section: number, key: number): string =>
  key % 5 === 0
    ? `{count, plural, =0 {None in ${section}} one {# item ${key}} other {# items ${key}}}`
    : `Hello {firstName} {lastName}, notice ${key} in section ${section}`;

type Style = "simple" | "icu" | "messagesOf" | "descriptor";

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
    // argument: one ICU call with params added ~660k instantiations on 2,000 keys. Now ~33k.
    for (const style of ["simple", "icu", "messagesOf", "descriptor"] as const) {
      expect(oneCall(style)).toBeLessThan(100_000);
    }
  });
});
