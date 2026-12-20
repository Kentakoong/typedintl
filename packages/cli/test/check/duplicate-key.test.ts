import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

const at = (diag: Diagnostic): string => `${diag.file}:${diag.line}:${diag.column} ${diag.key}`;

async function duplicateDiagnostics(files: Record<string, string>): Promise<Diagnostic[]> {
  const result = await checkProject(createMemorySourceProvider(files), {
    rules: { "unused-key": "off", "no-files": "off" },
  });
  return result.diagnostics.filter((diag) => diag.rule === "duplicate-key");
}

/** The `duplicate-key` findings of a `checkout` namespace beside its child `checkout.payment`. */
async function overlap(parent: string, child: string): Promise<string[]> {
  const result = await checkProject(
    createMemorySourceProvider({
      "locales/checkout/en.ts": `export default ${parent};\n`,
      "locales/checkout/payment/en.ts": `export default ${child};\n`,
    }),
    {
      catalogs: "locales/{namespace}/{locale}.ts",
      rules: { "unused-key": "off", "no-files": "off" },
    },
  );
  return result.diagnostics
    .filter((diag) => diag.rule === "duplicate-key")
    .map((diag) => `${diag.severity}:${diag.key}`);
}

describe("duplicate-key (CLI-10)", () => {
  it("reports a dotted key next to the nested one, at both locations", async () => {
    const diags = await duplicateDiagnostics({
      "locales/en.ts": 'export default {\n  "a.b": "dotted",\n  a: { b: "nested" },\n};\n',
    });
    expect(diags.map((diag) => at(diag))).toEqual([
      "locales/en.ts:3:11 a.b",
      "locales/en.ts:2:10 a.b",
    ]);
    expect(diags.every((diag) => diag.severity === "error" && diag.locale === "en")).toBe(true);
  });

  it("reports the same key from two files of one namespace", async () => {
    const diags = await duplicateDiagnostics({
      "locales/en/home.mts": 'export default { title: "From MTS" };\n',
      "locales/en/home.ts": 'export default { title: "From TS" };\n',
    });
    expect(diags.map((diag) => at(diag))).toEqual([
      "locales/en/home.ts:1:25 home.title",
      "locales/en/home.mts:1:25 home.title",
    ]);
    expect(diags[0]?.message).toContain("replaces the one at locales/en/home.mts:1:25");
  });

  it("is silent for distinct keys, and for a JSON file next to a namespace module", async () => {
    expect(
      await duplicateDiagnostics({
        "locales/en.ts": 'export default { a: { b: "x" }, ab: "y" };\n',
      }),
    ).toEqual([]);
    // JSON catalogs are no longer loaded, so the JSON copy defines nothing.
    expect(
      await duplicateDiagnostics({
        "locales/en/home.json": '{ "title": "From JSON" }',
        "locales/en/home.ts": 'export default { title: "From TS" };\n',
      }),
    ).toEqual([]);
  });

  it("errs on a namespace's key that collides with a deeper namespace, and warns on a disjoint one", async () => {
    // Both load into one tree and both survive: only export and import cannot tell them apart.
    expect(await overlap('{ payment: { foo: "Foo" } }', '{ bar: "Bar" }')).toEqual([
      "warning:checkout.payment.foo",
    ]);
    // A message where the other has words: whichever loads last hides the other.
    expect(await overlap('{ payment: "Pay" }', '{ bar: "Bar" }')).toEqual([
      "error:checkout.payment",
    ]);
    expect(await overlap('{ payment: { bar: { deep: "Deep" } } }', '{ bar: "Bar" }')).toEqual([
      "error:checkout.payment.bar.deep",
    ]);
    // The same key in both: the later one replaces the other.
    expect(await overlap('{ payment: { bar: "Mine" } }', '{ bar: "Bar" }')).toContain(
      "error:checkout.payment.bar",
    );
  });
});
