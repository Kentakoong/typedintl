/**
 * `typedintl check` with namespaces imported through package imports: `#locales/checkout` inside a
 * package (its `package.json` `imports`), `@acme/ui/locales/button` from another (its `exports`).
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { checkWorkspace } from "../../src/check/workspace.js";
import { parseCliConfig, type CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { WorkspaceProject } from "../../src/project/workspace-packages.js";
import type { Diagnostic, SourceProvider } from "../../src/types.js";

const CONFIG: CliConfigInput = {
  defaultLocale: "en",
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
  workers: false,
};

const manifest = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ name: "app", imports: { "#locales/*": "./src/locales/en/*.ts" }, ...extra });

/** The main language's file. */
const main = (words: string): string =>
  `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words});\n`;

/** Another language's file, checked against the namespace `specifier` names. */
const other = (binding: string, specifier: string, words: string): string =>
  [
    'import type { TranslationOf } from "@typedintl/core";',
    `import type ${binding} from "${specifier}";`,
    "",
    `export default ${words} satisfies TranslationOf<typeof ${binding}>;`,
    "",
  ].join("\n");

const CHECKOUT_EN = `{
  title: "Checkout",
  total: "Total: {amount, number}",
  steps: { cart: { title: "Cart", hint: "Hint" }, pay: { title: "Pay" } },
  unused: "Unused",
}`;
const CHECKOUT_TH = `{
  title: "ชำระเงิน",
  total: "รวม: {amount, number}",
  steps: { cart: { title: "ตะกร้า", hint: "คำแนะนำ" }, pay: { title: "จ่าย" } },
  unused: "ไม่ใช้",
}`;

/** A locale-first app: `checkout` and `errors`, in en (main) and th. */
const app = (extra: Record<string, string> = {}): Record<string, string> => ({
  "package.json": manifest(),
  "src/locales/en/checkout.ts": main(CHECKOUT_EN),
  "src/locales/th/checkout.ts": other("checkout", "#locales/checkout", CHECKOUT_TH),
  "src/locales/en/errors.ts": main(`{ required: "Required", short: "At least {min}" }`),
  "src/locales/th/errors.ts": other(
    "errors",
    "#locales/errors",
    `{ required: "จำเป็น", short: "อย่างน้อย {min}" }`,
  ),
  ...extra,
});

/** Uses every key of `errors`, so tests about `checkout` see only its findings. */
const USES_ERRORS = [
  'import errors from "#locales/errors";',
  "const e = formErrors(errors);",
  'export const required = e("required");',
  'export const short = e("short", { min: 2 });',
  "",
].join("\n");

const summary = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.rule}:${d.key ?? `${d.file ?? ""}:${d.line ?? ""}`}`).toSorted();

const check = (files: Record<string, string>, config: CliConfigInput = CONFIG) =>
  checkProject(createMemorySourceProvider(files), config);

/** The `redundant-dynamic-prefix` findings of a result. */
const redundant = (result: { diagnostics: readonly Diagnostic[] }): Diagnostic[] =>
  result.diagnostics.filter((d) => d.rule === "redundant-dynamic-prefix");

describe("namespaces imported through package.json imports", () => {
  it("resolves #locales/<namespace> through the package's imports entry", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          "export function App() {",
          "  const t = useTranslations(checkout);",
          '  return [t("title"), t("total", { amount: 1 }), t("steps.cart.title"), t("nope")];',
          "}",
          "",
        ].join("\n"),
      }),
    );
    expect(summary(result.diagnostics)).toEqual([
      "undefined-key:checkout.nope",
      "unused-key:checkout.steps.cart.hint",
      "unused-key:checkout.steps.pay.title",
      "unused-key:checkout.unused",
    ]);
  });

  it("reads a condition object's import or default target", async () => {
    const result = await check(
      app({
        "package.json": JSON.stringify({
          name: "app",
          imports: {
            "#locales/*": { types: "./types/*.d.ts", import: "./src/locales/en/*.ts" },
          },
        }),
        "src/errors.ts": USES_ERRORS,
        "src/App.tsx":
          'import checkout from "#locales/checkout";\nuseTranslations(checkout)("nope");\n',
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    expect(summary(result.diagnostics)).toEqual(["undefined-key:checkout.nope"]);
  });

  it("resolves through the importer's nearest package.json", async () => {
    const result = await check(
      app({
        // Only the nearer package.json maps `#words/*`; the alias guess cannot tell en from th.
        "src/widget/package.json": JSON.stringify({
          name: "widget",
          imports: { "#words/*": "../locales/en/*.ts" },
        }),
        "src/widget/Widget.tsx": [
          'import checkout from "#words/checkout";',
          'import errors from "#locales/errors";',
          'export const a = useTranslations(checkout)("nope");',
          'export const b = formErrors(errors)("nope");',
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    // `#locales/errors` is not in the widget's package.json: it is not resolved there. A
    // namespace imported by another name than `#locales/<namespace>` is reported.
    expect(summary(result.diagnostics)).toEqual([
      "indirect-namespace:src/widget/Widget.tsx:4",
      "language-file-import:src/widget/Widget.tsx:1",
      "undefined-key:checkout.nope",
      "unused-namespace:src/locales/en/errors.ts:1",
    ]);
  });
});

/** A workspace: `apps/web` imports its own namespaces and those `packages/ui` exports. */
function workspace(): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "root", private: true }),
    "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
    "packages/ui/package.json": JSON.stringify({
      name: "@acme/ui",
      imports: { "#locales/*": "./locales/*/en.ts" },
      exports: { "./locales/*": { types: "./types/*.d.ts", default: "./locales/*/en.ts" } },
    }),
    "packages/ui/typedintl.config.json": JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th"],
      catalogs: "locales/{namespace}/{locale}.ts",
      include: ["src/**/*.tsx"],
    }),
    "packages/ui/locales/button/en.ts": main(`{ ok: "OK", cancel: "Cancel" }`),
    "packages/ui/locales/button/th.ts": other(
      "button",
      "#locales/button",
      `{ ok: "ตกลง", cancel: "ยกเลิก" }`,
    ),
    "packages/ui/src/Button.tsx": [
      'import button from "#locales/button";',
      'export const cancel = useTranslations(button)("cancel");',
      "",
    ].join("\n"),
    "apps/web/package.json": JSON.stringify({
      name: "web",
      imports: { "#locales/*": "./locales/*/en.ts" },
    }),
    "apps/web/typedintl.config.json": JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th"],
      catalogs: "locales/{namespace}/{locale}.ts",
      include: ["src/**/*.tsx"],
    }),
    "apps/web/locales/pages/index/en.ts": main(`{ hero: "Welcome" }`),
    "apps/web/locales/pages/index/th.ts": other(
      "index",
      "#locales/pages/index",
      `{ hero: "ยินดีต้อนรับ" }`,
    ),
    "apps/web/src/App.tsx": [
      'import home from "#locales/pages/index";',
      'import button from "@acme/ui/locales/button";',
      'export const a = useTranslations(home)("hero");',
      'export const b = useTranslations(button)("ok");',
      'export const c = useTranslations(button)("nope");',
      "",
    ].join("\n"),
  };
}

const checkAll = (files: Record<string, string>) =>
  checkWorkspace(createMemorySourceProvider(files), {
    configure: (config) => ({ ...config, workers: false }),
  });

describe("namespaces of another workspace package, through its exports", () => {
  it("resolves <package>/locales/<namespace> and the package's own #locales", async () => {
    const result = await checkAll(workspace());
    expect(summary(result.diagnostics)).toEqual(["undefined-key:packages/ui:button.nope"]);
  });

  it("counts the package's own reads of its namespace when only the app is checked", async () => {
    // `cancel` is read only by packages/ui/src/Button.tsx, which the app's include does not scan.
    const result = await checkWorkspace(createMemorySourceProvider(workspace()), {
      packages: ["apps/web"],
      configure: (config) => ({ ...config, workers: false }),
    });
    expect(summary(result.diagnostics)).toEqual(["undefined-key:packages/ui:button.nope"]);
  });

  it("leaves another package's keys out of unused-key when not every project is checked", async () => {
    // `cancel` is read by packages/ui itself, and some other app may read what no one here does.
    const files = workspace();
    files["packages/ui/locales/button/en.ts"] = main(
      `{ ok: "OK", cancel: "Cancel", spare: "Spare" }`,
    );
    files["packages/ui/locales/button/th.ts"] = other(
      "button",
      "#locales/button",
      `{ ok: "ตกลง", cancel: "ยกเลิก", spare: "สำรอง" }`,
    );
    const result = await checkWorkspace(createMemorySourceProvider(files), {
      packages: ["apps/web"],
      configure: (config) => ({ ...config, workers: false }),
    });
    expect(summary(result.diagnostics)).toEqual(["undefined-key:packages/ui:button.nope"]);
  });

  it("reports a package's key no project reads when the whole workspace is checked", async () => {
    const files = workspace();
    files["packages/ui/src/Button.tsx"] = "export const none = 1;\n";
    const result = await checkAll(files);
    expect(
      result.diagnostics.map((d) => `${d.rule}:${d.file ?? ""}:${d.line ?? ""}`).toSorted(),
    ).toEqual([
      "undefined-key:apps/web/src/App.tsx:5",
      "unused-key:packages/ui/locales/button/en.ts:3",
    ]);
  });

  it("names a shared package's dynamicPrefixes entry the packages that import it make redundant", async () => {
    // packages/ui reads `cancel` and apps/web reads `ok`: run together, nothing under `button` is
    // unused without the entry, though packages/ui alone needs it.
    const files = workspace();
    files["packages/ui/typedintl.config.json"] = JSON.stringify({
      ...JSON.parse(files["packages/ui/typedintl.config.json"] ?? "{}"),
      dynamicPrefixes: ["button"],
    });
    const all = await checkAll(files);
    expect(redundant(all)).toMatchObject([
      { key: "button", file: "packages/ui/typedintl.config.json", severity: "info" },
    ]);
    expect(redundant(all)[0]?.message).toBe(
      '"dynamicPrefixes" entry "button" is no longer needed: the 2 key(s) under it are all read from source, here or by the packages that import them. Remove it from the config.',
    );
    // Not every package checked: another one may be the reader.
    const some = await checkWorkspace(createMemorySourceProvider(files), {
      packages: ["packages/ui"],
      configure: (config) => ({ ...config, workers: false }),
    });
    expect(redundant(some)).toEqual([]);
    // A key no package reads still needs the entry.
    files["apps/web/src/App.tsx"] = (files["apps/web/src/App.tsx"] ?? "").replace(
      'useTranslations(button)("ok")',
      '"ok"',
    );
    expect(redundant(await checkAll(files))).toEqual([]);
  });

  it("counts only an importer's reads from source, not keys it leaves unreported", async () => {
    // apps/web stops reading `ok`, but reports no unused key for it: by rule, ignoreUnused or its
    // own dynamicPrefixes. packages/ui's entry is then what keeps `ok` from being reported.
    const files = workspace();
    files["packages/ui/typedintl.config.json"] = JSON.stringify({
      ...JSON.parse(files["packages/ui/typedintl.config.json"] ?? "{}"),
      dynamicPrefixes: ["button"],
    });
    files["apps/web/src/App.tsx"] = (files["apps/web/src/App.tsx"] ?? "").replace(
      'useTranslations(button)("ok")',
      '"ok"',
    );
    const webConfig = files["apps/web/typedintl.config.json"] ?? "{}";
    for (const quiet of [
      `"rules": { "unused-key": "off" }`,
      `"ignoreUnused": ["@acme/ui:button.*", "button.*"]`,
      `"dynamicPrefixes": ["button"]`,
    ]) {
      files["apps/web/typedintl.config.json"] = webConfig.replace(/^\{/u, `{${quiet},`);
      // oxlint-disable-next-line no-await-in-loop -- one config after the other
      expect(redundant(await checkAll(files))).toEqual([]);
    }
  });

  it("matches ignoreUnused against another package's keys with or without the package prefix", async () => {
    const files = workspace();
    files["packages/ui/src/Button.tsx"] = "export const none = 1;\n";
    const withIgnore = (ignoreUnused: string[]) =>
      checkWorkspace(createMemorySourceProvider(files), {
        configure: (config, dir) => ({
          ...config,
          workers: false,
          ...(dir === "apps/web" ? { ignoreUnused } : {}),
        }),
      });
    const unused = async (ignoreUnused: string[]) =>
      (await withIgnore(ignoreUnused)).diagnostics.filter((d) => d.rule === "unused-key").length;
    // Merged, a key is unused only when every project that loads it says so: web's ignore wins.
    expect(await unused([])).toBe(1);
    expect(
      await Promise.all(
        [["button.cancel"], ["packages/ui:button.cancel"], ["button.*"], ["packages/ui:*"]].map(
          (ignoreUnused) => unused(ignoreUnused),
        ),
      ),
    ).toEqual([0, 0, 0, 0]);
  });

  it("checks another project's namespace in that project's locales, when the include spans its sources", async () => {
    // apps/web (en, th, ja) scans everything under it, so also apps/web/admin (en, th), whose
    // source imports its own namespace: web compares it in en and th only.
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "root", private: true }),
      "pnpm-workspace.yaml": 'packages:\n  - "apps/web"\n  - "apps/web/admin"\n',
      "apps/web/package.json": JSON.stringify({
        name: "web",
        imports: { "#locales/*": "./locales/*/en.ts" },
      }),
      "apps/web/typedintl.config.json": JSON.stringify({
        defaultLocale: "en",
        locales: ["en", "th", "ja"],
        catalogs: "locales/{namespace}/{locale}.ts",
        include: ["**/*.tsx"],
      }),
      "apps/web/locales/home/en.ts": main(`{ hero: "Welcome" }`),
      "apps/web/locales/home/th.ts": other("home", "#locales/home", `{ hero: "ยินดีต้อนรับ" }`),
      "apps/web/locales/home/ja.ts": other("home", "#locales/home", `{ hero: "ようこそ" }`),
      "apps/web/src/App.tsx": [
        'import home from "#locales/home";',
        'export const a = useTranslations(home)("hero");',
        "",
      ].join("\n"),
      "apps/web/admin/package.json": JSON.stringify({
        name: "admin",
        imports: { "#locales/*": "./locales/*/en.ts" },
      }),
      "apps/web/admin/typedintl.config.json": JSON.stringify({
        defaultLocale: "en",
        locales: ["en", "th"],
        catalogs: "locales/{namespace}/{locale}.ts",
        include: ["src/**/*.tsx"],
      }),
      "apps/web/admin/locales/panel/en.ts": main(`{ title: "Panel", save: "Save" }`),
      "apps/web/admin/locales/panel/th.ts": other("panel", "#locales/panel", `{ title: "แผง" }`),
      "apps/web/admin/src/Panel.tsx": [
        'import panel from "#locales/panel";',
        'export const a = useTranslations(panel)("title");',
        'export const b = useTranslations(panel)("save");',
        "",
      ].join("\n"),
    };
    const result = await checkWorkspace(createMemorySourceProvider(files), {
      packages: ["apps/web"],
      configure: (config) => ({ ...config, workers: false }),
    });
    // th lacks `save`, at admin's th file; no ja findings for admin's namespace.
    expect(
      result.diagnostics.map((d) => `${d.rule}:${d.locale ?? ""}:${d.key ?? ""}:${d.file ?? ""}`),
    ).toEqual(["missing-key:th:apps/web/admin:panel.save:apps/web/admin/locales/panel/th.ts"]);
  });
});

/** An app whose `useWords` hook (`definition`) forwards the namespace its callers pass. */
const forwards = (definition: string): Record<string, string> =>
  app({
    "src/use-words.ts": [
      'import type { Namespace } from "@typedintl/core";',
      'import { useTranslations } from "@typedintl/core/providers/react";',
      definition,
      "",
    ].join("\n"),
    "src/App.tsx": [
      'import checkout from "#locales/checkout";',
      'import errors from "#locales/errors";',
      'import { useWords } from "./use-words";',
      "export function App() {",
      "  const t = useWords(checkout);",
      '  return [t("title"), t("total", { amount: 1 }), t("steps.cart.title"), t("steps.cart.hint"), t("steps.pay.title"), t("unused")];',
      "}",
      'export const e = useWords(errors)("required");',
      'export const f = useWords(errors)("short", { min: 1 });',
      "",
    ].join("\n"),
  });

/** Review fixes: each test failed before its fix. */
describe("namespace check fixes", () => {
  it("counts `import { default as home }` as a default import", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/App.tsx": [
          'import { default as checkout } from "#locales/checkout";',
          'export const a = useTranslations(checkout)("nope");',
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    expect(summary(result.diagnostics)).toEqual(["undefined-key:checkout.nope"]);
  });

  it("counts a namespace imported only with import() as used", async () => {
    const result = await check(
      app({
        "src/App.tsx": [
          "export async function load() {",
          '  const { default: checkout } = await import("#locales/checkout");',
          '  const errors = await import("#locales/errors").then((m) => m.default);',
          "  return [checkout, errors];",
          "}",
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    expect(result.diagnostics.filter((d) => d.rule === "unused-namespace")).toEqual([]);
  });

  it("matches one key segment per template expression", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/locales/en/checkout.ts": main(
          `{ steps: { cart: { title: "Cart" }, pay: { card: { title: "Card" } } } }`,
        ),
        "src/locales/th/checkout.ts": other(
          "checkout",
          "#locales/checkout",
          `{ steps: { cart: { title: "ตะกร้า" }, pay: { card: { title: "บัตร" } } } }`,
        ),
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          "export const a = (id: string) => useTranslations(checkout)(`steps.${id}.title`);",
          "",
        ].join("\n"),
      }),
    );
    expect(summary(result.diagnostics)).toEqual(["unused-key:checkout.steps.pay.card.title"]);
  });

  it("lists the workspace's catalogs only for specifiers that can name a namespace", async () => {
    let listings = 0;
    const kit = createMemorySourceProvider({
      "package.json": JSON.stringify({ name: "@acme/kit" }),
      "locales/en/forms.ts": main(`{ email: "Email" }`),
    });
    const counted: SourceProvider = {
      ...kit,
      listFiles: (patterns, ignore) => {
        listings++;
        return kit.listFiles(patterns, ignore);
      },
    };
    const project: WorkspaceProject = {
      dir: "packages/kit",
      sources: counted,
      config: parseCliConfig({ locales: ["en"], catalogs: "locales/{locale}/{namespace}.ts" }),
    };
    const result = await checkProject(
      createMemorySourceProvider(
        app({
          "src/errors.ts": USES_ERRORS,
          "src/App.tsx": [
            'import React from "react";',
            'import { useQuery } from "@tanstack/react-query";',
            'import { format } from "date-fns/format";',
            'import checkout from "#locales/checkout";',
            'export const a = [React, useQuery, format, useTranslations(checkout)("title")];',
            "",
          ].join("\n"),
        }),
      ),
      { ...CONFIG, rules: { "unused-key": "off" } },
      { workspace: () => Promise.resolve({ dir: "apps/web", projects: [project] }) },
    );
    expect(summary(result.diagnostics)).toEqual([]);
    expect(listings).toBe(0);
  });

  it("sees aliased translation hooks", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/App.tsx": [
          'import { useTranslations as useT } from "@typedintl/react";',
          'import checkout from "#locales/checkout";',
          "export function App() {",
          "  const words = useT(checkout);",
          '  return [words("title"), words("nope"), useT("checkout")];',
          "}",
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    expect(summary(result.diagnostics)).toEqual([
      "indirect-namespace:src/App.tsx:5",
      "undefined-key:checkout.nope",
    ]);
  });

  it("scores x.scope(sub) of a scoped translator relative to its scope", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          "export async function App(intl: Intl) {",
          "  const t = useTranslations(checkout);",
          '  const steps = t.scope("steps");',
          '  const cart = steps.scope("cart");',
          '  const pay = useTranslations(checkout, "steps").scope("pay");',
          "  const loaded = await intl.loadNamespace(checkout);",
          '  const server = (await getTranslations(checkout)).scope("steps");',
          '  const viaIntl = intl.t.scope(checkout).scope("steps").scope("cart");',
          '  return [t("title"), t("total", { amount: 1 }), t("unused"), cart("title"), cart("hint"), pay("title"), steps("nope"), loaded.scope("steps")("nope2"), server("nope3"), viaIntl("nope4"), t.scope("steps.cart")("title"), t.scope("nope5")];',
          "}",
          "",
        ].join("\n"),
      }),
    );
    expect(summary(result.diagnostics)).toEqual([
      "undefined-key:checkout.nope5",
      "undefined-key:checkout.steps.cart.nope4",
      "undefined-key:checkout.steps.nope",
      "undefined-key:checkout.steps.nope2",
      "undefined-key:checkout.steps.nope3",
    ]);
  });

  it("follows translators destructured from await Promise.all([...])", async () => {
    const result = await check(
      app({
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          'import errors from "#locales/errors";',
          "export async function load(intl: Intl) {",
          "  const [t, e, other] = await Promise.all([",
          "    intl.loadNamespace(checkout),",
          "    getTranslations(errors),",
          "    fetch('/x'),",
          "  ]);",
          '  return [t("title"), t("nope"), e("required"), e("short", { min: 1 }), other];',
          "}",
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    expect(summary(result.diagnostics)).toEqual(["undefined-key:checkout.nope"]);
  });

  it("reports a key missing from a namespace with no file in a locale at the namespace's own file", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/locales/en/legal.ts": main(`{ terms: "Terms" }`),
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          'import legal from "#locales/legal";',
          'export const a = useTranslations(checkout)("title");',
          'export const b = useTranslations(legal)("terms");',
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    // At the th file the namespace lacks, so `overrides` for th files apply to it.
    const missing = result.diagnostics.filter((d) => d.rule === "missing-key");
    expect(missing.map((d) => `${d.key}:${d.file}:${d.line}`)).toEqual([
      "legal.terms:src/locales/th/legal.ts:undefined",
    ]);
    expect(missing[0]?.message).toBe(
      'Missing key "legal.terms" in locale "th" (present in "en"). There is no "th" file for namespace "legal".',
    );
  });
  it("lets a configured translation hook forward its namespace parameter", async () => {
    const hooks = { ...CONFIG, translationHooks: ["useWords"] };
    // The hook's own call passes a parameter: its callers' namespaces are checked instead.
    const results = await Promise.all(
      [
        "export function useWords<W>(namespace: Namespace<W>) {\n  return useTranslations(namespace);\n}",
        "export const useWords = <W,>(namespace: Namespace<W>) => useTranslations(namespace);",
      ].map((definition) => check(forwards(definition), hooks)),
    );
    for (const result of results) expect(summary(result.diagnostics)).toEqual([]);
    // Not a configured hook: the parameter is still an indirect namespace.
    const plain = await check(
      forwards(
        "export function useWords<W>(namespace: Namespace<W>) {\n  return useTranslations(namespace);\n}",
      ),
    );
    expect(summary(plain.diagnostics)).toContain("indirect-namespace:src/use-words.ts:4");
  });
  it("lets a parameter be forwarded to a call that only loads a namespace", async () => {
    const result = await check(
      app({
        "src/errors.ts": USES_ERRORS,
        "src/App.tsx": [
          'import type { Namespace } from "@typedintl/core";',
          'import checkout from "#locales/checkout";',
          "export const options = {",
          "  loadNamespace: (namespace, locale) =>",
          "    i18n.intl.loadNamespace(namespace, i18n.isLocale(locale) ? locale : undefined),",
          "};",
          "export const load = (namespace: Namespace, locale: string) =>",
          "  Promise.all([intl.loadNamespace(namespace), namespaces.preload(locale, [namespace])]);",
          "export async function warm({ namespace }: { namespace: Namespace }) {",
          "  await intl.loadNamespace(namespace);",
          "}",
          'export const a = useTranslations(checkout)("title");',
          "",
        ].join("\n"),
      }),
      { ...CONFIG, rules: { "unused-key": "off" } },
    );
    expect(summary(result.diagnostics)).toEqual([]);
  });

  it("says a parameter forwarded to a hook needs the function in translationHooks", async () => {
    const result = await check(
      forwards(
        "export function useWords<W>(namespace: Namespace<W>) {\n  return useTranslations(namespace);\n}",
      ),
      { ...CONFIG, rules: { "unused-key": "off", "undefined-key": "off" } },
    );
    expect(result.diagnostics.map((d) => [d.rule, d.message])).toEqual([
      [
        "indirect-namespace",
        "`namespace` is a parameter: the namespace each caller passes is not followed, so the keys read through it are not checked. A function that forwards its namespace to useTranslations is a translation hook: add its name to translationHooks, and its callers' namespaces are checked.",
      ],
    ]);
  });
});
