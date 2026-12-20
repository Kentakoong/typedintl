import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

async function paramDiagnostics(
  catalog: Record<string, unknown>,
  code: string,
  config: CliConfigInput = {},
): Promise<Diagnostic[]> {
  const sources = createMemorySourceProvider({
    "locales/en.ts": catalogModule(catalog),
    "src/App.tsx": code,
  });
  const result = await checkProject(sources, { workers: false, ...config });
  return result.diagnostics.filter((d) => d.rule === "missing-param" || d.rule === "unknown-param");
}

const summarize = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.severity} ${d.rule} ${d.key ?? ""}: ${d.message}`);

describe("scanner param extraction", () => {
  it("records statically known param names and skips dynamic ones", () => {
    const scan = scanSourceFile(
      "a.tsx",
      `
        t("a");
        t("b", { x: 1, "y": 2, z });
        t("c", { ...rest, x: 1 });
        t("d", params);
        t("e", { [k]: 1 });
        const s = t.scope("ns"); s("f", { q: 1 });
        <T id="g" params={{ name }} />;
        <T id="h" />;
        <T id="i" {...props} />;
        <T id={"j"} params={p} />;
      `,
    );
    const byKey = Object.fromEntries(scan.references.map((ref) => [ref.key, ref.params]));
    expect(byKey).toEqual({
      a: [],
      b: ["x", "y", "z"],
      c: undefined,
      d: undefined,
      e: undefined,
      ns: undefined,
      "ns.f": ["q"],
      g: ["name"],
      h: [],
      i: undefined,
      j: undefined,
    });
  });
});

describe("missing-param / unknown-param", () => {
  it("checks ICU arguments, plural/select names and tags", async () => {
    const diagnostics = await paramDiagnostics(
      {
        greet: "Hi {name}",
        cart: "{n, plural, one {# item} other {# items}} for {g, select, a {A} other {B}}",
        rich: "Read <link>the docs</link>",
      },
      `
        t("greet", { name: "Ada" });
        t("greet", { nam: "Ada" });
        t("cart", { n: 1 });
        t("rich", { link: (c) => c });
        <T id="rich" />;
        t("greet", { ...p });
      `,
    );
    expect(summarize(diagnostics)).toEqual([
      `error missing-param greet: Missing param 'name' for "greet".`,
      `warning unknown-param greet: Unknown param 'nam' for "greet" (not used by the "en" message).`,
      `error missing-param cart: Missing param 'g' for "cart".`,
      `error missing-param rich: Missing param 'link' for "rich".`,
    ]);
    expect(diagnostics[0]).toMatchObject({ file: "src/App.tsx", line: 3 });
  });

  it("checks i18next {{placeholders}} and requires count for plural forms", async () => {
    const diagnostics = await paramDiagnostics(
      {
        hello: "Hello {{name}}, {{- raw}} on {{when, datetime}} from {{user.city}}",
        items_one: "{{count}} item in {{place}}",
        items_other: "{{count}} items in {{place}}",
      },
      `
        t("hello", { name: 1, raw: 2, when: 3, user: {} });
        t("items", { place: "box" });
        t("items", { count: 2, place: "box", extra: true });
      `,
      { syntax: "i18next" },
    );
    expect(summarize(diagnostics)).toEqual([
      `error missing-param items: Missing param 'count' for "items".`,
      `warning unknown-param items: Unknown param 'extra' for "items" (not used by the "en" message).`,
    ]);
  });

  it("checks simple-syntax placeholders and honours rule overrides", async () => {
    const catalog = { msg: "Hi {a} and {b}" };
    const code = `t("msg", { a: 1, c: 3 });`;
    expect(summarize(await paramDiagnostics(catalog, code, { syntax: "simple" }))).toEqual([
      `error missing-param msg: Missing param 'b' for "msg".`,
      `warning unknown-param msg: Unknown param 'c' for "msg" (not used by the "en" message).`,
    ]);
    const tuned = await paramDiagnostics(catalog, code, {
      syntax: "simple",
      rules: { "missing-param": "warning", "unknown-param": "off" },
    });
    expect(summarize(tuned)).toEqual([`warning missing-param msg: Missing param 'b' for "msg".`]);
  });

  it("lists every missing name and skips undefined keys", async () => {
    const diagnostics = await paramDiagnostics(
      { two: "{a} {b}" },
      `t("two"); t("nope", { x: 1 });`,
    );
    expect(summarize(diagnostics)).toEqual([
      `error missing-param two: Missing params 'a', 'b' for "two".`,
    ]);
  });
});
