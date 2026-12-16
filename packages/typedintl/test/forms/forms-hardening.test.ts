import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  decodeError,
  encodeError,
  formatError,
  mapValibotIssue,
  toServerValidateResult,
  typedResolver,
  type StandardSchemaIssue,
  type StandardSchemaV1,
} from "../../src/forms/index.js";
import { syntheticCatalog, tscStats } from "../helpers/tsc-program.js";

/** A params object nested `depth` levels deep: `{ next: { next: ... } }`. */
function nested(depth: number): Record<string, unknown> {
  let value: Record<string, unknown> = { leaf: true };
  for (let level = 0; level < depth; level++) value = { next: value };
  return value;
}

/** A Standard Schema whose validation always fails with the given issues. */
function failingSchema(
  issues: readonly StandardSchemaIssue[],
): StandardSchemaV1<Record<string, unknown>> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: () => ({ issues }),
    },
  };
}

describe("forms hardening", () => {
  it("encodes deeply nested params without overflowing the stack", () => {
    // 20k levels used to throw RangeError (maximum call stack size exceeded).
    const encoded = encodeError({ code: "validation.custom", params: nested(20_000) });
    const decoded = decodeError(encoded);
    expect(decoded?.code).toBe("validation.custom");
    // Values past 64 levels become null.
    let cursor: unknown = decoded?.params;
    let depth = 0;
    while (typeof cursor === "object" && cursor !== null && "next" in cursor) {
      cursor = cursor.next;
      depth++;
    }
    expect(depth).toBe(64);
    expect(cursor).toBeNull();
  });

  it("treats a failed validation without issues as a form-level error", async () => {
    const resolver = typedResolver(failingSchema([]));
    const result = await resolver({ name: "x" });
    expect(result.values).toEqual({});
    expect(Object.keys(result.errors)).toEqual(["root"]);
    expect(result.errors["root"]).toMatchObject({ type: "validation.invalid" });
  });

  it("does not copy Valibot's `received` (the user's input) into error params", () => {
    const mapped = mapValibotIssue({
      kind: "validation",
      type: "regex",
      input: "hunter2",
      expected: "/^[a-z]{12,}$/",
      received: '"hunter2"',
      message: "Invalid format",
    });
    expect(mapped.params).toEqual({ expected: "/^[a-z]{12,}$/" });
    expect(encodeError(mapped)).not.toContain("hunter2");
  });

  it("hides a resolved field error that carries the server's own text with untranslated: hide", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: { hello: "Hello" } } });
    // A resolver field error with an empty key passed the server's message through.
    const map = toServerValidateResult({
      fields: [{ bracketPath: "email", key: "", message: "<b>raw server text</b>" }],
    });
    const value = map.fields["email"];
    expect(formatError(value, intl.t, { untranslated: "hide" })).toBe("");
    expect(formatError(value, intl.t)).toBe("<b>raw server text</b>");
    // A resolved field error translated from the catalog stays final copy.
    const translated = toServerValidateResult({
      fields: [{ bracketPath: "email", key: "errors.validation.email", message: "Bad email" }],
    });
    expect(formatError(translated.fields["email"], intl.t, { untranslated: "hide" })).toBe(
      "Bad email",
    );
  });

  it(
    "a tiError call does not type every key of the registered catalog",
    { timeout: 180_000 },
    () => {
      // The catalog overload spread a tuple per key: one call on an 8.2k-key registered catalog cost
      // ~538k instantiations. The key is now a type parameter inferred from `code`.
      const catalog = syntheticCatalog(
        40,
        50,
        (section, key) => `Hello {name} ${section}.${key}`,
        false,
      );
      const usage = [
        `import { createIntl } from "@typedintl/core";`,
        `import { tiError } from "@typedintl/core/forms";`,
        `import { en } from "./catalog.js";`,
        `export const intl = createIntl({ defaultLocale: "en", locales: { en } });`,
        `declare module "@typedintl/core" { interface Register { intl: typeof intl } }`,
      ].join("\n");
      const without = tscStats({
        "catalog.ts": catalog.source,
        "usage.ts": `${usage}\nvoid tiError;\n`,
      });
      const withCall = tscStats({
        "catalog.ts": catalog.source,
        "usage.ts": `${usage}\nexport const out = tiError("${catalog.keyOf(3, 1)}", { name: "Ada" });\n`,
      });
      const added = withCall.instantiations - without.instantiations;
      if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
        process.stdout.write(`[types] one tiError call: ${added} instantiations\n`);
      }
      // ~16k (TS 7.0); ~34k before catalog key unions were built from the leaves up.
      expect(added).toBeLessThan(25_000);
    },
  );
});
