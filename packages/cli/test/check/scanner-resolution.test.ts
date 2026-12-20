import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

function refs(code: string, file = "src/App.tsx"): string[] {
  return scanSourceFile(file, code).references.map(
    (ref) =>
      `${ref.kind}:${ref.key}${ref.matchValue === undefined ? "" : `=${ref.matchValue}`}${
        ref.params === undefined ? "" : `(${ref.params.join(",")})`
      }`,
  );
}

const rules = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((diag) => `${diag.rule}:${diag.key ?? diag.file ?? ""}`);

const CATALOG = catalogModule({
  home: { title: "Home", greeting: "Hi {name}" },
  a: { x: "X", y: "Y" },
  b: "B",
  status: { open: "Open", "404": "Missing" },
});

describe("scanner: JSX in .js files and parse errors (CLI-01)", () => {
  it.each(["src/App.js", "src/App.mjs", "src/App.cjs"])("parses JSX in %s", (file) => {
    const code = `const App = () => <h1>{t("home.title")}</h1>;\n${
      file.endsWith(".cjs") ? "module.exports = App;" : "export default App;"
    }`;
    const result = scanSourceFile(file, code);
    expect(result.parseErrors).toEqual([]);
    expect(result.references.map((ref) => ref.key)).toEqual(["home.title"]);
  });

  it("reports a syntax error as source-parse-error instead of passing silently", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": CATALOG,
      "src/App.tsx": `export const App = () => <div>{t("home.title")}</div;\nt("nope.key");\n`,
    });
    const result = await checkProject(sources, { ignoreUnused: ["a.", "b", "status.", "home."] });
    const parseError = result.diagnostics.find((diag) => diag.rule === "source-parse-error");
    expect(parseError).toMatchObject({ severity: "error", file: "src/App.tsx", line: 1 });
    expect(result.passed).toBe(false);
  });

  it("checks a .js React file end to end", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ home: { title: "Home" } }),
      "src/App.js": `export default function App() { return <h1>{t("home.title")}{t("home.nope")}</h1>; }`,
    });
    const result = await checkProject(sources);
    expect(rules(result.diagnostics)).toEqual(["undefined-key:home.nope"]);
  });
});

describe("scanner: hook namespaces (CLI-02)", () => {
  it("reads a static namespace from getTranslations({ locale, namespace })", () => {
    expect(
      refs(`
        export default async function Page({ locale }) {
          const t = await getTranslations({ locale, namespace: "home" });
          const u = await getTranslations({ locale });
          const w = useTranslations("home", intl.loadNamespace("home"));
          const v = useTranslations(intl.loadNamespace("home"));
          return [t("title"), u("b"), w("greeting", { name }), v("a.x")];
        }
      `),
    ).toEqual(["key:home.title()", "key:b()", "key:home.greeting(name)", "key:a.x()"]);
  });

  it("makes a translator with a dynamic namespace opaque (no references, a dynamic-key note)", async () => {
    const code = `
      export async function A(ns, opts) {
        const t = await getTranslations(ns);
        const s = await getTranslations({ locale: "en", namespace: ns });
        const r = useTranslations({ ...opts });
        return [t("title"), s("title"), r("title")];
      }
    `;
    const scan = scanSourceFile("src/App.tsx", code);
    expect(scan.references).toEqual([]);
    expect(scan.dynamicKeys.map((finding) => finding.reason)).toEqual([
      "namespace",
      "namespace",
      "namespace",
    ]);
    const result = await checkProject(
      createMemorySourceProvider({ "locales/en.ts": CATALOG, "src/App.tsx": code }),
      { rules: { "unused-key": "off" } },
    );
    expect(result.errors).toBe(0);
    expect(result.diagnostics.every((diag) => diag.rule === "dynamic-key")).toBe(true);
  });

  it("resolves a namespace held in a const", () => {
    expect(
      refs(`
        const NS = "home";
        const t = useTranslations(NS);
        t("title");
      `),
    ).toEqual(["key:home.title()"]);
  });
});

describe("scanner: conditional, logical and const keys (CLI-06)", () => {
  it("references both branches and resolves const strings", () => {
    expect(
      refs(`
        const K = "a.x";
        const P = "home";
        t(c ? "a.x" : "a.y");
        t(a || "b");
        t(flag && "home.title");
        t(K);
        t(\`\${P}.greeting\`, { name });
        t(P + ".title");
      `),
    ).toEqual([
      "key:a.x()",
      "key:a.y()",
      "key:b()",
      "key:home.title()",
      "key:a.x()",
      "key:home.greeting(name)",
      "key:home.title()",
    ]);
  });

  it("does not resolve let bindings or keys with no static lead, and reports them as dynamic-key", () => {
    const scan = scanSourceFile(
      "src/App.tsx",
      `
        let L = "a.x";
        t(L);
        t(\`\${ns}.title\`);
        t(item.labelKey);
        // typedintl-ignore-next-line
        t(silenced);
      `,
    );
    expect(scan.references).toEqual([]);
    expect(scan.dynamicKeys.map((finding) => finding.expression)).toEqual([
      "t(L)",
      "t(`${ns}.title`)",
      "t(item.labelKey)",
    ]);
  });

  it("lets a comment above a multi-line call, or above its key, silence a dynamic key", () => {
    const scan = scanSourceFile(
      "src/App.tsx",
      `
        // typedintl-ignore-next-line -- above the call
        t(
          aboveCall,
        );
        t(
          // typedintl-ignore-next-line -- above the key
          aboveKey,
        );
        t(
          reported,
        );
      `,
    );
    expect(scan.dynamicKeys.map((finding) => finding.expression)).toEqual(["t( reported, )"]);
    expect(scan.suppressions?.map((comment) => comment.used)).toEqual([true, true]);
  });

  it("follows a module-level const copied into a local, for a key, a prefix and a namespace", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ a: { x: "X" } }),
        "src/App.tsx": [
          'import { useTranslations } from "@typedintl/core/providers/react";',
          'const MISSING = "a.missing";',
          'const BASE = "a";',
          'const NS = "a";',
          "export function App() {",
          "  const key = MISSING;",
          "  const prefix = BASE;",
          "  const ns = NS;",
          "  const tn = useTranslations(ns);",
          '  return [t(key), t(`${prefix}.gone`), tn("lost"), tn("x")];',
          "}",
        ].join("\n"),
      }),
      {},
    );
    expect(
      result.diagnostics
        .filter((d) => d.rule === "undefined-key" || d.rule === "dynamic-key")
        .map((d) => `${d.rule}:${d.key ?? ""}`),
    ).toEqual(["undefined-key:a.missing", "undefined-key:a.gone", "undefined-key:a.lost"]);
  });

  it("catches undefined keys inside conditionals and marks both branches used", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": catalogModule({ a: { x: "X", y: "Y" } }),
        "src/App.tsx": `t(c ? "a.x" : "a.nope"); t(d ? "a.y" : other);`,
      }),
      { failOnWarnings: true },
    );
    expect(rules(result.diagnostics)).toEqual(["dynamic-key:src/App.tsx", "undefined-key:a.nope"]);
    expect(result.diagnostics[0]?.severity).toBe("info");
  });
});

describe("scanner: messagesOf views (CLI-07)", () => {
  it("resolves view calls, match values and reads", () => {
    expect(
      refs(`
        const m = messagesOf(t);
        m.home.title();
        m.home.greeting({ name });
        m.status(404);
        m.status("open", { x });
        m.status(code, params);
        m.status(value);
        const h = messagesOf(useTranslations("home"));
        h.title();
        render(m.a);
        m.errors[code]();
      `),
    ).toEqual([
      "key:home.title()",
      "key:home.greeting(name)",
      "match:status=404",
      "match:status=open",
      "match:status",
      "message:status",
      "key:home.title()",
      "message:a",
    ]);
  });

  it("reports undefined view keys and missing params, and counts views as usage", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "locales/en.ts": CATALOG,
        "src/App.tsx": `
          const m = messagesOf(intl.t);
          m.home.title();
          m.home.greeting({});
          m.home.nope();
          m.status(404);
          m.status(code);
          render(m.a);
          m.b();
        `,
      }),
    );
    expect(rules(result.diagnostics)).toEqual([
      "undefined-key:home.nope",
      "missing-param:home.greeting",
    ]);
  });
});

describe("scanner: shadowed translators", () => {
  it("does not read an inner non-translator or a parameter as the outer translator", () => {
    const code = `
const t = useTranslations("home");
export function A() { return t("title"); }
export function B() { const t = (k) => k.toUpperCase(); return t("raw.label"); }
export function C(t) { return t("other.key"); }
export function D({ t }) { return t("b"); }
export function E(tHome) { return tHome("x"); }
const tHome = useTranslations("a");
for (const t of fns) { t("loop.key"); }
try { run(); } catch (t) { t("caught.key"); }
switch (kind) { case 1: { const t = useTranslations("a"); t("x"); } }
t("greeting");
`;
    expect(refs(code)).toEqual([
      "key:home.title()",
      "key:other.key()",
      "key:b()",
      "key:a.x()",
      "key:home.greeting()",
    ]);
  });

  it("keeps an outer const string from leaking into a function whose parameter shadows it", () => {
    const code = `
const K = "home.title";
export function A(K) { return t(K); }
t(K);
`;
    expect(refs(code)).toEqual(["key:home.title()"]);
  });
});
