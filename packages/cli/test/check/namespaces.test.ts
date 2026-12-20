/**
 * `typedintl check` with namespaces passed by value: `useTranslations(checkout)` where `checkout`
 * is the default import of a default-locale catalog module. The keys read through it are checked
 * against that module, and three rules keep the namespaces direct imports.
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { checkWorkspace } from "../../src/check/workspace.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

const CONFIG: CliConfigInput = {
  defaultLocale: "en",
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
  workers: false,
};

/** A default-locale namespace module. */
const handle = (words: string): string =>
  `import { defineMessages } from "@typedintl/core";\nexport default defineMessages(${words});\n`;

/** Another language of the namespace `#locales/<namespace>` names, checked against it. */
const plain = (namespace: string, words: string): string =>
  [
    'import type { TranslationOf } from "@typedintl/core";',
    `import type ns from "#locales/${namespace}";`,
    `export default ${words} satisfies TranslationOf<typeof ns>;`,
    "",
  ].join("\n");

/** The package's `imports` entry for locale-first catalogs under `src/locales`. */
const MANIFEST = JSON.stringify({
  name: "app",
  imports: { "#locales/*": "./src/locales/en/*.ts" },
});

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

const catalogs = (extra: Record<string, string> = {}): Record<string, string> => ({
  "package.json": MANIFEST,
  "src/locales/en/checkout.ts": handle(CHECKOUT_EN),
  "src/locales/th/checkout.ts": plain("checkout", CHECKOUT_TH),
  "src/locales/en/errors.ts": handle(`{ required: "Required", short: "At least {min}" }`),
  "src/locales/th/errors.ts": plain("errors", `{ required: "จำเป็น", short: "อย่างน้อย {min}" }`),
  ...extra,
});

const summary = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.rule}:${d.key ?? `${d.file ?? ""}:${d.line ?? ""}`}`).toSorted();

describe("namespaces passed by value", () => {
  it("checks the keys read through an imported namespace against its module", async () => {
    const sources = createMemorySourceProvider(
      catalogs({
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          'import errors from "#locales/errors";',
          "export function App({ id }: { id: string }) {",
          "  const t = useTranslations(checkout);",
          "  const e = formErrors(errors);",
          '  e("required");',
          '  e("short", { min: 2 });',
          '  return [t("title"), t("total", { amount: 1 }), t("total"), t("nope"), t(`steps.${id}.title`)];',
          "}",
          "",
        ].join("\n"),
      }),
    );
    const result = await checkProject(sources, CONFIG);
    // The template marks `steps.*.title` used, not the rest of `steps`.
    expect(summary(result.diagnostics)).toEqual([
      "missing-param:checkout.total",
      "undefined-key:checkout.nope",
      "unused-key:checkout.steps.cart.hint",
      "unused-key:checkout.unused",
    ]);
  });

  it("counts bundledWords(ns) as a use of the whole namespace", async () => {
    const sources = createMemorySourceProvider(
      catalogs({
        "src/error-page.ts": [
          'import checkout from "#locales/checkout";',
          "export const copy = bundledWords(checkout);",
          "",
        ].join("\n"),
      }),
    );
    const result = await checkProject(sources, CONFIG);
    expect(summary(result.diagnostics)).toEqual([
      "unused-key:errors.required",
      "unused-key:errors.short",
      "unused-namespace:src/locales/en/errors.ts:1",
    ]);
  });

  it("follows subtrees, t.scope, loadNamespace, getTranslations and preload", async () => {
    const sources = createMemorySourceProvider(
      catalogs({
        "src/server.ts": [
          'import checkout from "#locales/checkout";',
          "export async function load(intl: Intl) {",
          '  const cart = useTranslations(checkout, "steps.cart");',
          '  cart("title");',
          "  const scoped = intl.t.scope(checkout);",
          '  scoped("total", { amount: 1 });',
          "  const loaded = await intl.loadNamespace(checkout);",
          '  loaded("steps.pay.title");',
          "  const server = await getTranslations(checkout);",
          '  server("missing");',
          '  const { t } = await getTranslations({ locale: "en", namespace: checkout });',
          '  t("unused");',
          '  await namespaces.preload("en", [checkout]);',
          '  return intl.t.scope(checkout, "steps")("cart.title");',
          "}",
          "",
        ].join("\n"),
      }),
    );
    const result = await checkProject(sources, CONFIG);
    expect(summary(result.diagnostics)).toEqual([
      "undefined-key:checkout.missing",
      "unused-key:checkout.steps.cart.hint",
      "unused-key:checkout.title",
      "unused-key:errors.required",
      "unused-key:errors.short",
      "unused-namespace:src/locales/en/errors.ts:1",
    ]);
  });

  it("reports namespace arguments that are not direct default imports", async () => {
    const sources = createMemorySourceProvider(
      catalogs({
        "src/locales/index.ts": 'export { default as checkout } from "./en/checkout";\n',
        "src/App.tsx": [
          'import { checkout as fromBarrel } from "./locales";',
          'import checkout from "#locales/checkout";',
          'import errors from "#locales/errors";',
          'import thai from "./locales/th/checkout";',
          'import api from "./api";',
          "export function App({ admin }: { admin: boolean }) {",
          "  useTranslations(fromBarrel);",
          '  useTranslations("checkout");',
          "  const picked = admin ? checkout : errors;",
          "  useTranslations(picked);",
          "  useTranslations(thai);",
          "  useTranslations(api);",
          '  bindErrors(registry, { namespace: "errors" });',
          "  bindErrors(registry, { namespace: errors });",
          '  bindErrors(registry, { namespace: [errors, "checkout"] });',
          '  namespaces.preload("en", [checkout, picked]);',
          '  return useTranslations(checkout)("title");',
          "}",
          "",
        ].join("\n"),
        "src/api.ts": "export default {};\n",
      }),
    );
    const result = await checkProject(sources, CONFIG);
    const indirect = result.diagnostics.filter((d) => d.rule === "indirect-namespace");
    expect(indirect.map((d) => `${d.line}:${d.column}`)).toEqual([
      "7:19",
      "8:19",
      "10:19",
      "11:19",
      "12:19",
      "13:37",
      "15:46",
      "16:39",
    ]);
    expect(indirect.every((d) => d.severity === "error")).toBe(true);
    expect(indirect[0]?.message).toContain("`fromBarrel` is not a default import of a catalog");
    expect(indirect[3]?.message).toContain('is the "th" catalog');
    expect(indirect[4]?.message).toContain('"./api") is not a catalog module');
    // Not reported twice as a namespace that is not static.
    expect(result.diagnostics.some((d) => d.rule === "dynamic-key")).toBe(false);
    // The barrel and the th import name language files by their paths.
    expect(summary(result.diagnostics.filter((d) => d.rule === "language-file-import"))).toEqual([
      "language-file-import:src/App.tsx:4",
      "language-file-import:src/locales/index.ts:1",
    ]);
  });

  it("reports words read off a namespace import and modules nothing imports", async () => {
    const sources = createMemorySourceProvider(
      catalogs({
        "src/locales/en/legal.ts": handle(`{ terms: "Terms" }`),
        "src/locales/th/legal.ts": plain("legal", `{ terms: "ข้อกำหนด" }`),
        "src/App.tsx": [
          'import checkout from "#locales/checkout";',
          'import errors from "#locales/errors";',
          'import i18n from "./i18n";',
          "export const title = checkout.title;",
          'export const other = errors["required"];',
          "export const locale = i18n.locale;",
          'export const t = useTranslations(checkout)("title");',
          "",
        ].join("\n"),
        "src/i18n.ts": "export default { locale: 'en' };\n",
      }),
    );
    const result = await checkProject(sources, CONFIG);
    const rules = result.diagnostics.filter((d) => d.rule !== "unused-key");
    expect(summary(rules)).toEqual([
      "namespace-member-read:src/App.tsx:4",
      "namespace-member-read:src/App.tsx:5",
      "unused-namespace:src/locales/en/legal.ts:1",
    ]);
    const read = rules.find((d) => d.rule === "namespace-member-read");
    expect(read?.severity).toBe("error");
    expect(read?.message).toContain("`checkout.title` reads a namespace's words directly");
    expect(rules.find((d) => d.rule === "unused-namespace")?.severity).toBe("warning");
  });

  it("resolves path aliases by the end of a catalog module's path", async () => {
    const sources = createMemorySourceProvider(
      catalogs({
        "src/App.tsx": [
          'import checkout from "@/locales/en/checkout.js";',
          'import errors from "~/locales/en/errors";',
          'export const a = useTranslations(checkout)("nope");',
          'export const b = formErrors(errors)("required");',
          "",
        ].join("\n"),
      }),
    );
    const result = await checkProject(sources, { ...CONFIG, rules: { "unused-key": "off" } });
    // Resolved, and reported for naming the language files by their paths.
    expect(summary(result.diagnostics)).toEqual([
      "language-file-import:src/App.tsx:1",
      "language-file-import:src/App.tsx:2",
      "undefined-key:checkout.nope",
    ]);
    expect(result.diagnostics[0]?.message).toBe(
      '"@/locales/en/checkout.js" imports the main language\'s file (en) of namespace "checkout" by its path: import "#locales/checkout" instead, a name that holds no language (the active language\'s words are loaded for it).',
    );
  });

  it("leaves projects without namespace modules as they were", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ home: { title: "Home" } }),
      "locales/th.ts": catalogModule({ home: { title: "หน้าแรก" } }),
      "src/App.tsx": [
        'import en from "../locales/en";',
        'import i18n from "./i18n";',
        'import ns from "./ns";',
        "export const words = en.home;",
        "export const locale = i18n.locale;",
        'export const a = useTranslations("home")("title");',
        "export const b = useTranslations(ns);",
        "",
      ].join("\n"),
      "src/i18n.ts": "export default {};\n",
      "src/ns.ts": 'export default "home";\n',
    });
    const result = await checkProject(sources, {
      locales: ["en", "th"],
      catalogs: "locales/{locale}.ts",
      include: ["src/**/*.{ts,tsx}"],
      workers: false,
    });
    expect(summary(result.diagnostics)).toEqual(["dynamic-key:src/App.tsx:7"]);
  });
});

/** A workspace: an app that imports the namespaces of a shared package with its own config. */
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
      locales: ["en", "th", "de", "ja"],
      catalogs: "locales/{namespace}/{locale}.ts",
      rules: { "no-files": "off" },
    }),
    "packages/ui/locales/button/en.ts": handle(`{ ok: "OK", cancel: "Cancel" }`),
    "packages/ui/locales/button/th.ts": plain("button", `{ ok: "ตกลง", cancel: "ยกเลิก" }`),
    "packages/ui/locales/button/de.ts": plain("button", `{ ok: "OK" }`),
    "packages/ui/locales/button/ja.ts": plain("button", `{ ok: "OK" }`),
    "packages/ui/locales/dialog/en.ts": handle(`{ close: "Close" }`),
    "packages/ui/locales/dialog/th.ts": plain("dialog", `{ close: "ปิด" }`),
    "packages/ui/locales/unused/en.ts": handle(`{ x: "X" }`),
    "packages/ui/locales/unused/th.ts": plain("unused", `{ x: "X" }`),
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
    "apps/web/locales/pages/index/en.ts": handle(`{ hero: "Welcome" }`),
    "apps/web/locales/pages/index/th.ts": plain("pages/index", `{ hero: "ยินดีต้อนรับ" }`),
    "apps/web/src/App.tsx": [
      'import home from "#locales/pages/index";',
      'import button from "@acme/ui/locales/button";',
      'import dialog from "@acme/ui/locales/dialog";',
      'export const a = useTranslations(home)("hero");',
      'export const b = useTranslations(button)("ok");',
      'export const c = useTranslations(button)("nope");',
      'export const d = useTranslations(dialog)("close");',
      "",
    ].join("\n"),
  };
}

describe("namespaces of another workspace package", () => {
  it("checks them in the app's declared locales, under the package's own config", async () => {
    const result = await checkWorkspace(createMemorySourceProvider(workspace()), {
      configure: (config) => ({ ...config, workers: false }),
    });
    expect(result.packages.map((pkg) => pkg.dir)).toEqual(["apps/web", "packages/ui"]);
    const web = result.diagnostics.filter((d) => d.file?.startsWith("apps/web/") === true);
    expect(summary(web)).toEqual(["undefined-key:packages/ui:button.nope"]);
    // The app checks th and en only; the package checks its four locales once, itself.
    expect(result.packages[0]?.stats.locales).toEqual(["en", "th"]);
    // de and ja lack words; `cancel` is used nowhere (reported once); `unused` is imported nowhere.
    expect(
      summary(result.diagnostics.filter((d) => d.file?.startsWith("packages/") === true)),
    ).toEqual([
      "missing-key:button.cancel",
      "missing-key:button.cancel",
      "missing-key:dialog.close",
      "missing-key:dialog.close",
      "missing-key:unused.x",
      "missing-key:unused.x",
      "unused-key:packages/ui:button.cancel",
      "unused-key:unused.x",
      "unused-namespace:packages/ui/locales/unused/en.ts:1",
    ]);
  });

  it("reports the keys a shared namespace has that no package uses", async () => {
    const files = workspace();
    files["apps/web/src/App.tsx"] = [
      'import button from "@acme/ui/locales/button";',
      'export const b = useTranslations(button)("ok");',
      "",
    ].join("\n");
    const result = await checkWorkspace(createMemorySourceProvider(files), {
      configure: (config) => ({ ...config, workers: false, rules: { "missing-key": "off" } }),
    });
    expect(
      summary(
        result.diagnostics.filter((d) => d.rule === "unused-key" || d.rule === "unused-namespace"),
      ),
    ).toEqual([
      "unused-key:dialog.close",
      "unused-key:packages/ui:button.cancel",
      "unused-key:pages.index.hero",
      "unused-key:unused.x",
      "unused-namespace:apps/web/locales/pages/index/en.ts:1",
      "unused-namespace:packages/ui/locales/dialog/en.ts:1",
      "unused-namespace:packages/ui/locales/unused/en.ts:1",
    ]);
  });
});

/** A shared package with its own config, whose namespaces `apps/web` imports by value. */
const sharedUi = (locales: readonly string[]): Record<string, string> => ({
  "package.json": JSON.stringify({ name: "root", private: true }),
  "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
  "apps/web/package.json": JSON.stringify({ name: "web" }),
  "packages/ui/package.json": JSON.stringify({
    name: "@acme/ui",
    exports: { "./locales/*": "./locales/*.ts" },
  }),
  "packages/ui/typedintl.config.json": JSON.stringify({
    locales,
    catalogs: [{ pattern: "locales/{namespace}/{locale}.ts" }, { pattern: "locales/{locale}.ts" }],
    rules: { "no-files": "off", "unused-key": "off" },
  }),
  ...Object.fromEntries(
    locales.flatMap((locale) => [
      [
        `packages/ui/locales/button/${locale}.ts`,
        locale === "en"
          ? 'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ ok: "OK" });\n'
          : `export default { ok: "OK ${locale}" };\n`,
      ],
      [
        `packages/ui/locales/${locale}.ts`,
        locale === "en"
          ? 'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ close: "Close" });\n'
          : `export default { close: "Close ${locale}" };\n`,
      ],
    ]),
  ),
});

describe("namespace-first catalogs with a shared package", () => {
  it("checks namespace-first catalogs and the namespaces an app imports from a shared package", async () => {
    const memory = createMemorySourceProvider({
      ...sharedUi(["en", "th"]),
      "apps/web/typedintl.config.json": JSON.stringify({
        locales: ["en", "th"],
        catalogs: [{ pattern: "locales/{namespace}/{locale}.ts" }],
        include: ["src/**/*.tsx"],
        workers: false,
      }),
      "apps/web/locales/pages/auth/en.ts":
        'export default { title: "Sign in", extra: "x" } as const;\n',
      "apps/web/locales/pages/auth/th.ts": 'export default { title: "เข้าสู่ระบบ" };\n',
      "apps/web/locales/pages/courses/[courseId]/edit/en.ts": catalogModule({ save: "Save" }),
      "apps/web/locales/pages/courses/[courseId]/edit/th.ts": catalogModule({ save: "บันทึก" }),
      "apps/web/src/App.tsx": [
        'import button from "@acme/ui/locales/button/en";',
        'import ui from "../../../packages/ui/locales/en";',
        'export const A = () => t("pages.auth.title");',
        'export const B = () => t("pages.courses.[courseId].edit.save");',
        'export const C = () => useTranslations(button)("ok");',
        'export const D = () => useTranslations(ui)("close");',
        'export const E = () => t("pages.auth.nope");',
        'export const F = () => useTranslations(ui)("nope");',
        "",
      ].join("\n"),
    });
    const result = await checkWorkspace(memory);
    const rules = result.diagnostics.map(
      (diagnostic) => `${diagnostic.rule}:${diagnostic.key ?? ""}`,
    );
    // The package's second, whole-locale pattern, its plain th file and the app's path import of
    // a language file are not the namespace form.
    expect(rules.toSorted()).toEqual([
      "language-file-form:",
      "language-file-import:",
      "locale-imports-entry:",
      "missing-key:pages.auth.extra",
      "undefined-key:packages/ui.nope",
      "undefined-key:pages.auth.nope",
      "unused-key:pages.auth.extra",
    ]);
  });

  it("checks only the app's declared locales of a shared namespace that ships more, index folders included", async () => {
    const memory = createMemorySourceProvider({
      ...sharedUi(["en", "th", "de", "ja"]),
      "apps/web/typedintl.config.json": JSON.stringify({
        locales: ["en", "th"],
        catalogs: "locales/{namespace}/{locale}.ts",
        include: ["src/**/*.tsx"],
        workers: false,
      }),
      "apps/web/locales/pages/auth/en.ts": 'export default { title: "Sign in" } as const;\n',
      "apps/web/locales/pages/auth/th.ts": 'export default { title: "เข้าสู่ระบบ" };\n',
      "apps/web/locales/pages/index/en.ts": 'export default { hero: "Welcome" } as const;\n',
      "apps/web/locales/pages/index/th.ts": 'export default { hero: "ยินดีต้อนรับ" };\n',
      "apps/web/src/App.tsx": [
        'import button from "@acme/ui/locales/button/en";',
        'import ui from "@acme/ui/locales/en";',
        'export const A = () => t("pages.auth.title");',
        'export const B = () => useTranslations(button)("ok");',
        'export const C = () => t("pages.index.hero");',
        'export const D = () => useTranslations(ui)("close");',
        "",
      ].join("\n"),
    });
    const result = await checkWorkspace(memory);
    const [web, ui] = result.packages;
    expect(web?.dir).toBe("apps/web");
    expect(web?.stats.locales).toEqual(["en", "th"]);
    expect(web?.stats.totalKeys).toBe(4);
    expect(ui?.stats.locales).toEqual(["de", "en", "ja", "th"]);
    // Only the form rules (as above, with th, de and ja files): nothing about de and ja's words.
    expect(result.diagnostics.map((diagnostic) => diagnostic.rule).toSorted()).toEqual([
      "language-file-form",
      "language-file-form",
      "language-file-form",
      "language-file-import",
      "locale-imports-entry",
    ]);
  });
});
