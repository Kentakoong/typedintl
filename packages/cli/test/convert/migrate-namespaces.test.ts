import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";

const here = import.meta.dirname;
const fixture = path.join(here, "../fixtures/ns-monorepo");
// Inside the package, not the OS temp dir: the copies resolve `@typedintl/core` and React's types
// from the repository's node_modules, and Node strips types only outside node_modules.
const scratch = path.join(here, "../../.tmp");
const tsc = path.join(here, "../../../../node_modules/typescript/bin/tsc");

const dirs: string[] = [];
beforeAll(async () => {
  await mkdir(scratch, { recursive: true });
});
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A fresh copy of the 0.3 monorepo, `@acme/kit` linked into the web app as pnpm would. */
async function copyFixture(): Promise<string> {
  const root = await mkdtemp(path.join(scratch, "ns-"));
  dirs.push(root);
  await cp(fixture, root, { recursive: true });
  await mkdir(path.join(root, "apps/web/node_modules/@acme"), { recursive: true });
  await symlink("../../../../packages/kit", path.join(root, "apps/web/node_modules/@acme/kit"));
  return root;
}

/** Run `typedintl migrate --to namespaces` in-process. */
async function migrate(cwd: string, ...args: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(["migrate", "--to", "namespaces", "--cwd", cwd, ...args], {
    stdout: (message) => {
      stdout.push(message);
    },
    stderr: (message) => {
      stderr.push(message);
    },
  });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

const read = (root: string, file: string): Promise<string> =>
  readFile(path.join(root, file), "utf8");

const exists = async (root: string, file: string): Promise<boolean> =>
  (await stat(path.join(root, file)).catch(() => undefined)) !== undefined;

/** `tsc --noEmit` on a migrated project: the proof that no hand edit is left. */
function typeCheck(dir: string): Promise<string> {
  const args = [tsc, "-p", dir, "--noEmit", "--pretty", "false"];
  return new Promise((resolve) => {
    execFile(process.execPath, args, { timeout: 120_000 }, (error, stdout) => {
      resolve(error === null ? "" : stdout || error.message);
    });
  });
}

describe("migrate --to namespaces on a monorepo", () => {
  let root = "";
  let first: Awaited<ReturnType<typeof migrate>>;

  beforeAll(async () => {
    root = await copyFixture();
    first = await migrate(path.join(root, "apps/web"));
  }, 60_000);

  it("reports only that the shared package's exports subpath changed", () => {
    expect(first.code).toBe(0);
    expect(first.stderr).toBe(
      '[typedintl] ../../packages/kit/package.json: "exports" "./locales/*" mapped to "./locales/*.ts": it maps to "./locales/*/en.ts" now, so other packages import its namespaces by name (<package>/locales/<namespace>)',
    );
    expect(first.stdout).toMatch(/^\d+ files changed \(0 created, 1 deleted\), 1 left to review/u);
  });

  it("writes the #locales/* imports entry of each package, and the shared package's exports", async () => {
    expect(JSON.parse(await read(root, "apps/web/package.json"))).toMatchObject({
      imports: { "#locales/*": "./src/locales/*/en.ts" },
    });
    expect(JSON.parse(await read(root, "packages/kit/package.json"))).toMatchObject({
      imports: { "#locales/*": "./locales/*/en.ts" },
      exports: { "./locales/*": "./locales/*/en.ts", "./field": "./src/email-field.tsx" },
    });
  });

  it("wraps the main language's modules in defineMessages and checks the other languages", async () => {
    // The fixture is checked out with \r\n on Windows, and the codemod keeps it.
    expect((await read(root, "apps/web/src/locales/common/en.ts")).replaceAll("\r\n", "\n")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        "// The default locale is the source of truth.",
        "export default defineMessages({",
        '  appName: "Shop",',
        '  nav: { home: "Home", checkout: "Checkout" },',
        "});",
        "",
      ].join("\n"),
    );
    expect((await read(root, "apps/web/src/locales/common/th.ts")).replaceAll("\r\n", "\n")).toBe(
      [
        'import type { TranslationOf } from "@typedintl/core";',
        'import type common from "#locales/common";',
        "",
        "export default {",
        '  appName: "ร้าน",',
        '  nav: { home: "หน้าแรก", checkout: "ชำระเงิน" },',
        "} satisfies TranslationOf<typeof common>;",
        "",
      ].join("\n"),
    );
    // Index-based shapes (`Catalog["checkout"]`) and calls (`errorMessages`) alike.
    const checkout = await read(root, "apps/web/src/locales/checkout/th.ts");
    expect(checkout).toContain('import type checkout from "#locales/checkout";');
    expect(checkout).not.toMatch(/virtual:|LocaleShape/u);
    expect(await read(root, "apps/web/src/locales/errors/en.ts")).toContain(
      "export default defineMessages(errorMessages(",
    );
    expect(await read(root, "apps/web/src/locales/errors/th.ts")).toContain(
      "export default errorMessages(",
    );
    expect(await read(root, "apps/web/src/locales/errors/th.ts")).toContain(
      "}) satisfies TranslationOf<typeof errors>;",
    );
  });

  it("drops the config keys and mount entries 0.4 removed", async () => {
    const config = await read(root, "apps/web/typedintl.config.ts");
    // A Windows checkout has CRLF line ends, which the codemod keeps.
    expect(config.replaceAll("\r\n", "\n")).toContain(
      'catalogs: [\n    { pattern: "src/locales/{namespace}/{locale}.ts" },\n  ],',
    );
    expect(config).not.toMatch(/mount|namespaces|catalogTypes|packages\/kit/u);
  });

  it("rewrites every namespace string to the import of its module", async () => {
    expect(await read(root, "apps/web/src/components/payment.tsx")).toContain(
      'import checkout from "#locales/checkout";',
    );
    expect(await read(root, "apps/web/src/components/payment.tsx")).toContain(
      'useTranslations(checkout, "payment")',
    );
    expect(await read(root, "apps/web/src/components/settings.tsx")).toContain(
      'usePageTranslations(settings, "theme")',
    );
    const routes = await read(root, "apps/web/src/routes/checkout.ts");
    expect(routes).toContain("preload(context.locale, [checkout, common])");
    expect(routes).toContain(".t.scope(checkout)");
    expect(routes).toContain("loadNamespace(settings)");
  });

  it("resolves a parent of several modules by the keys its translator reads", async () => {
    const page = await read(root, "apps/web/src/components/home-page.tsx");
    expect(page).toContain('import pagesHome from "#locales/pages/home";');
    expect(page).toContain("useTranslations(pagesHome)");
    expect(page).toContain('t("title")');
    expect(page).toContain("t(`${part}`)");
  });

  it("scopes a translator over the whole catalog to the one module its keys read", async () => {
    const route = await read(root, "apps/web/src/routes/home.ts");
    expect(route).toContain("const t = i18n.forLocale(locale).t.scope(home);");
    expect(route).toContain('return t("title");');
    expect(route).toContain("const t = i18n.forLocale(locale).t.scope(about);");
    expect(route).not.toContain('"pages.');
  });

  it("imports a shared package's namespace by its package name and converts the package", async () => {
    expect(await read(root, "apps/web/src/components/kit-banner.tsx")).toContain(
      'import forms from "@acme/kit/locales/forms";',
    );
    expect(await read(root, "packages/kit/locales/forms/en.ts")).toContain(
      "export default defineMessages({",
    );
    expect(await read(root, "packages/kit/src/email-field.tsx")).toContain(
      'import forms from "#locales/forms";',
    );
    expect(await read(root, "packages/kit/src/email-field.tsx")).toContain(
      'useTranslations(forms, "email")',
    );
  });

  it("loads namespaces from their modules, binds the errors namespace, and moves split imports", async () => {
    const setup = await read(root, "apps/web/src/i18n.ts");
    expect(setup).not.toMatch(/messages|splitNamespaces|lazyMessages|virtual:/u);
    expect(setup).toContain("load: namespaces(),");
    expect(setup).toContain('import { namespaces } from "@typedintl/core/namespace";');
    expect(setup).toContain('import errors from "#locales/errors";');
    expect(setup).toContain("bindErrors(registry, { namespace: errors })");
    const router = await read(root, "apps/web/src/router.ts");
    expect(router).toContain('from "@typedintl/core/namespace"');
    expect(router).toContain("NamespaceSet<LocaleOf<typeof i18n>>");
    const forms = await read(root, "apps/web/src/forms/signup.ts");
    expect(forms).toContain('formErrors(checkout, "payment.card")');
    expect(forms).toContain("formErrors(common)");
    expect(await exists(root, "apps/web/src/typedintl-catalogs.d.ts")).toBe(false);
  });

  it("drops the word grouping of the bundler config", async () => {
    const vite = await read(root, "apps/web/vite.config.ts");
    expect(vite).not.toMatch(/manualChunks|rollupOptions/u);
    expect(vite).toContain("sourcemap: true");
  });

  it("leaves code that type-checks: the app and the shared package", async () => {
    expect(await typeCheck(path.join(root, "apps/web"))).toBe("");
    expect(await typeCheck(path.join(root, "packages/kit"))).toBe("");
  }, 120_000);

  it("changes nothing on a second run", async () => {
    const second = await migrate(path.join(root, "apps/web"));
    expect(second.stdout).toMatch(/^0 files changed \(0 created, 0 deleted\), 0 left to review$/u);
    expect(second.stderr).toBe("");
  });
});

describe("migrate --to namespaces --workspace", () => {
  it("converts every package with a config: barrels, named exports, glob loading", async () => {
    const root = await copyFixture();
    const result = await migrate(root, "--workspace");
    expect(result.stderr).toContain('"exports" "./locales/*" mapped to "./locales/*.ts"');
    const shop = (file: string) => read(root, `apps/shop/${file}`);
    expect(await shop("src/i18n.ts")).not.toMatch(/messages|glob|locales\/en/u);
    expect(await shop("src/home.tsx")).toContain("const tCart = useTranslations(cart);");
    expect(await shop("src/signup.ts")).toContain('formErrors(home, "form")');
    expect(await shop("src/locales/de/cart.ts")).toContain(
      "} satisfies TranslationOf<typeof cart>;",
    );
    expect(await shop("src/locales/de/home.ts")).toContain(
      'import type home from "#locales/home";',
    );
    expect(JSON.parse(await shop("package.json"))).toMatchObject({
      imports: { "#locales/*": "./src/locales/en/*.ts" },
    });
    expect(await exists(root, "apps/shop/src/locales/en/index.ts")).toBe(false);
    expect(await exists(root, "apps/shop/src/locales/de/index.ts")).toBe(false);
    expect(await shop("typedintl.config.ts")).not.toContain("lazy");
    const vite = await shop("vite.config.ts");
    expect(vite).not.toContain("words");
    expect(vite).toContain('{ name: "react", test: /react-dom/ },');
    expect(await typeCheck(path.join(root, "apps/shop"))).toBe("");
    expect(await typeCheck(path.join(root, "apps/web"))).toBe("");
    expect((await migrate(root, "--workspace")).stdout).toMatch(/^0 files changed/u);
  }, 180_000);
});

/** A one-package app with `pages.home` and `pages.about`, and `files` as its sources. */
async function app(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(scratch, "ns-small-"));
  dirs.push(root);
  const write = async (file: string, content: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  };
  await write("package.json", '{ "name": "small", "private": true }\n');
  // Its own workspace: the repository around the copy is not one of its packages.
  await write("pnpm-workspace.yaml", "packages: []\n");
  await write(
    "typedintl.config.json",
    JSON.stringify({
      locales: ["en", "th"],
      catalogs: "src/locales/{namespace}/{locale}.ts",
      catalogTypes: "src/catalogs.d.ts",
    }),
  );
  await write("src/locales/pages/home/en.ts", 'export default { title: "Home" } as const;\n');
  await write("src/locales/pages/about/en.ts", 'export default { title: "About" } as const;\n');
  await Promise.all(Object.entries(files).map(([file, content]) => write(file, content)));
  return root;
}

/** A `defineI18n` setup loading with `splitNamespaces(catalogs<options>)`. */
/** Text with Windows line endings. */
const crlf = (text: string): string => text.replaceAll("\n", "\r\n");

const setup = (options: string): Record<string, string> => ({
  "src/i18n.ts": [
    'import { defineI18n } from "@typedintl/core";',
    'import { splitNamespaces } from "@typedintl/core/split";',
    'import catalogs from "virtual:typedintl/catalogs";',
    `export const i18n = defineI18n({ config: {}, load: splitNamespaces(catalogs${options}) });`,
    "",
  ].join("\n"),
});

describe("migrate --to namespaces reports instead of guessing", () => {
  it("leaves a parent read across modules, and an unknown namespace, as they are", async () => {
    const both = [
      'import { useTranslations } from "./i18n";',
      'export const Both = () => { const t = useTranslations("pages"); return [t("home.title"), t("about.title")]; };',
      'export const Lost = () => useTranslations("nowhere");',
      "",
    ].join("\n");
    const root = await app({ "src/both.ts": both });
    const result = await migrate(root);
    expect(await read(root, "src/both.ts")).toBe(both);
    expect(result.stderr).toContain(
      'src/both.ts:2: "pages" holds no words itself (the namespaces are below it), and its keys reach pages.home, pages.about: left as it is',
    );
    expect(result.stderr).toContain(
      'src/both.ts:3: useTranslations(): no catalog module holds namespace "nowhere"',
    );
    expect(await read(root, "typedintl.config.json")).not.toContain("catalogTypes");
  });

  it("writes nothing with --dry-run and prints the changes", async () => {
    const root = await app({});
    const result = await migrate(root, "--dry-run");
    expect(result.stdout).toContain("[dry-run] 4 files to change");
    expect(result.stdout).toContain(
      '+ { "name": "small", "private": true, "imports": { "#locales/*": "./src/locales/*/en.ts" } }',
    );
    expect(result.stdout).toContain("M src/locales/pages/home/en.ts");
    expect(result.stdout).toContain('+ export default defineMessages({ title: "Home" });');
    expect(await read(root, "src/locales/pages/home/en.ts")).toBe(
      'export default { title: "Home" } as const;\n',
    );
  });

  it("leaves a whole-catalog app as it is", async () => {
    const root = await app({
      "src/i18n.ts": [
        'import { defineI18n } from "@typedintl/core";',
        'import * as en from "./locales/en";',
        "export const i18n = defineI18n({ locales: ['en', 'th'], messages: en, load: { th: () => import(\"./locales/th\") } });",
        "",
      ].join("\n"),
    });
    await writeFile(
      path.join(root, "typedintl.config.json"),
      JSON.stringify({ locales: ["en", "th"], catalogs: "src/locales/{namespace}/{locale}.ts" }),
    );
    const result = await migrate(root);
    expect(result.stdout).toMatch(/^0 files changed/u);
    expect(result.stderr).toContain("keeps a whole catalog");
  });

  it("carries the runtime options of splitNamespaces over to namespaces()", async () => {
    const root = await app(
      setup(
        ', { pattern: "x", preloadFallbacks: true, onRenderLoad: report, localeSwitch: "loaded", freeze: false }',
      ),
    );
    const result = await migrate(root);
    expect(result.stderr).toBe("");
    expect(await read(root, "src/i18n.ts")).toContain(
      '{ load: namespaces({ preloadFallbacks: true, onRenderLoad: report, localeSwitch: "loaded" })',
    );
  });

  it("keeps a file's \\r\\n line endings (a Windows checkout)", async () => {
    const root = await app(
      Object.fromEntries(Object.entries(setup("")).map(([file, text]) => [file, crlf(text)])),
    );
    await migrate(root);
    const written = await read(root, "src/i18n.ts");
    expect(written).toContain("load: namespaces()");
    expect(written.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("reports an option it cannot carry, and passes options given by name on", async () => {
    const unknown = await migrate(await app(setup(", { preloadFallbacks: true, extra: 1 }")));
    expect(unknown.stderr).toContain('option "extra" has no namespaces() equivalent');
    const opaque = await app(setup(", options"));
    const result = await migrate(opaque);
    expect(result.stderr).toBe("");
    expect(await read(opaque, "src/i18n.ts")).toContain("load: namespaces(options)");
  });
});
