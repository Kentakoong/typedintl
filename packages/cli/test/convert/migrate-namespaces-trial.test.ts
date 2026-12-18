import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  check,
  copyFixture,
  exists,
  findingLines,
  migrate,
  read,
  removeCopies,
  typeCheck,
} from "./namespaces-harness.js";

afterAll(removeCopies);

const LINE_RE = /:\d+:/u;
const withoutLine = (lines: readonly string[]): string[] =>
  lines.map((line) => line.replace(LINE_RE, ":"));

/** Types, `typedintl check` and a second run that changes nothing and reports nothing new. */
async function expectSettled(
  root: string,
  findings: readonly string[],
  ...args: string[]
): Promise<void> {
  expect(await typeCheck(root)).toBe("");
  const checked = await check(root, ...args);
  expect(checked.stdout).toMatch(/: 0 error\(s\)/u);
  const second = await migrate(root, ...args);
  expect(second.stdout).toMatch(/^0 files changed/u);
  expect(withoutLine(findingLines(second))).toEqual(withoutLine(findings));
}

const WORKSPACE_LINKS = [
  ["apps/web", "@acme/kit", "packages/kit"],
  ["apps/web", "docs-lib", "packages/docs-lib"],
] as const;

describe("migrate --to namespaces on a workspace like the trial's", () => {
  it("10h, 10k: converts a file once, as its own package's, by package name, reporting nothing twice", async () => {
    const root = await copyFixture("convert-trial-workspace", WORKSPACE_LINKS);
    const web = path.join(root, "apps/web");
    const first = await migrate(web, "--workspace");
    const findings = findingLines(first);
    expect(new Set(findings).size).toBe(findings.length);
    expect(findings.filter((line) => line.includes("relative path"))).toEqual([]);
    // The widgets package depends on the kit: by package name, though the kit's include listed it.
    const email = await read(root, "packages/widgets/src/email.ts");
    expect(email).toContain('import forms from "@acme/kit/locales/forms";');
    expect(email).toContain("useTranslations(forms)");
    const label = await read(web, "src/shared/label.ts");
    expect(label).toMatch(/import (\w+) from "@acme\/kit\/locales\/forms";/u);
    expect(label).not.toContain("../../");
  }, 120_000);

  it("10i, 10d, 10j, 10c: aliased hooks and the check's excluded tests convert; whole and foreign instances stay", async () => {
    const root = await copyFixture("convert-trial-workspace", WORKSPACE_LINKS);
    const web = path.join(root, "apps/web");
    await migrate(web, "--workspace");
    const home = await read(web, "src/home.ts");
    expect(home).toContain('import home from "#locales/home";');
    expect(home).toMatch(/import (\w+) from "@acme\/kit\/locales\/forms";/u);
    expect(home).toContain("useWords(home)");
    const test = await read(web, "src/home.test.ts");
    expect(test).toContain('useTranslations(home)("title")');
    expect(test).toContain('messages: { en: { home: { title: "Home" } } }');
    expect(await read(web, "src/docs.ts")).toContain('defineI18n({ messages: { title: "Docs" }');
  }, 120_000);

  it("keeps open the paths the workspace imports when it gives a package its first exports", async () => {
    const root = await copyFixture("convert-trial-workspace", WORKSPACE_LINKS);
    const first = await migrate(path.join(root, "apps/web"), "--workspace");
    expect(JSON.parse(await read(root, "packages/kit/package.json"))).toMatchObject({
      exports: {
        "./locales/*": "./locales/*/en.ts",
        "./locales/forms/th": "./locales/forms/th.ts",
        "./src/field": "./src/field.ts",
      },
    });
    expect(findingLines(first)).toContain(
      '../../packages/kit/package.json: had no "exports": it has "./locales/*" and the 2 other path(s) the workspace imports now, which is all another package can import of it',
    );
  }, 120_000);

  it("6a: rewrites ignoreUnused patterns of a mounted namespace to its package-qualified ids", async () => {
    const root = await copyFixture("convert-trial-workspace", WORKSPACE_LINKS);
    const web = path.join(root, "apps/web");
    await migrate(web, "--workspace");
    expect(await read(web, "typedintl.config.ts")).toContain(
      'ignoreUnused: ["packages/kit:forms.email", "home.legacy"],',
    );
  }, 120_000);

  it("leaves a workspace that type-checks, checks clean and stays as it is on a second run", async () => {
    const root = await copyFixture("convert-trial-workspace", WORKSPACE_LINKS);
    const web = path.join(root, "apps/web");
    const findings = findingLines(await migrate(web, "--workspace"));
    // Every namespace is imported by its package's name: none by a relative path.
    expect(findings.filter((line) => line.includes("by relative path"))).toEqual([]);
    expect(await typeCheck(path.join(root, "packages/kit"))).toBe("");
    expect(await typeCheck(web)).toBe("");
    // The workspace's check, which reads the package-qualified ignoreUnused ids.
    const checked = await check(root, "--workspace");
    expect(checked.stdout).toMatch(/: 0 error\(s\)/u);
    expect(checked.stdout).not.toContain("packages/kit:forms.email");
    const second = await migrate(web, "--workspace");
    expect(second.stdout).toMatch(/^0 files changed/u);
    // The package has its exports now: nothing to report again.
    expect(findingLines(second)).toEqual([]);
  }, 120_000);

  it("10e: resumes from a config whose mount entry a first run already dropped", async () => {
    const root = await copyFixture("convert-trial-workspace", WORKSPACE_LINKS);
    const web = path.join(root, "apps/web");
    const config = await read(web, "typedintl.config.ts");
    await writeFile(
      path.join(web, "typedintl.config.ts"),
      config.replace(
        /catalogs: \[[\s\S]*?\n {2}\],/u,
        'catalogs: "src/locales/{namespace}/{locale}.ts",',
      ),
    );
    await migrate(web, "--workspace");
    expect(await read(web, "src/shared/label.ts")).toMatch(
      /import (\w+) from "@acme\/kit\/locales\/forms";/u,
    );
    expect(await read(web, "src/home.ts")).toMatch(/useWords\((\w+)\)/u);
    expect(await read(web, "src/home.ts")).not.toContain('"kit.forms"');
  }, 120_000);
});

describe("migrate --to namespaces: the deepest module and form errors", () => {
  it("10a: picks the nested namespace every key read lives in, not the parent", async () => {
    const root = await copyFixture("convert-deepest-module");
    const first = await migrate(root);
    const home = await read(root, "src/home.ts");
    expect(home).toContain('import home from "#locales/pages/home";');
    expect(home).toContain("const t = useTranslations(home);");
    expect(home).toContain('return [t("title"), t("body")];');
    expect(await read(root, "src/pages.ts")).toContain("useTranslations(pages)");
    await expectSettled(root, findingLines(first));
  }, 120_000);

  it("3: writes form error encoders in the value form, with the subtree as an argument", async () => {
    const root = await copyFixture("convert-deepest-module");
    await migrate(root);
    const form = await read(root, "src/form.ts");
    expect(form).toContain('formErrors(payment, "billing")');
    expect(form).toContain("formErrors(payment);");
    expect(form).not.toMatch(/LookupPath|WordsOf/u);
  }, 120_000);
});

describe("migrate --to namespaces: catalogue indexes and split options", () => {
  it("15: gives namespacePreloadLinks in a route's head() the page's route ids", async () => {
    const root = await copyFixture("convert-split-index");
    await migrate(root);
    const route = await read(root, "routes/root.tsx");
    expect(route).toContain('from "@typedintl/core/namespace/chunks";');
    expect(route).toContain("head: ({ match, matches }: {");
    expect(route).toContain(
      "namespacePreloadLinks(match.context.namespaces, { routes: matches.map((entry) => entry.routeId) })",
    );
    const second = await migrate(root);
    expect(second.stdout).toMatch(/^0 files changed/u);
  }, 120_000);

  it("10f, 10g, 10b: passes split options on, deletes orphaned indexes and reports whole-catalogue types", async () => {
    const root = await copyFixture("convert-split-index");
    const first = await migrate(root);
    const setup = await read(root, "src/i18n.ts");
    expect(setup).toContain("load: namespaces(splitOptions)");
    expect(setup).not.toMatch(/lazyMessages|\.\/catalog"|core\/split/u);
    expect(await read(root, "src/split-options.ts")).toContain(
      'import type { NamespaceRuntimeOptions as SplitNamespacesOptions } from "@typedintl/core/namespace";',
    );
    expect(await exists(root, "src/locale-catalogs/en.ts")).toBe(false);
    expect(await exists(root, "src/locale-catalogs/th.ts")).toBe(false);
    expect(await exists(root, "src/locales/index.ts")).toBe(true);
    const findings = findingLines(first);
    expect(findings.toSorted()).toEqual([
      "src/catalog.ts:1: imports src/locales/index.ts, a whole catalogue built of namespace modules: the types it derives from it no longer hold the words",
      "src/locales/index.ts:4: builds a whole catalogue of namespace modules (common), whose default exports are namespaces now: type the words of each with WordsOf<typeof common>, or delete it",
    ]);
    await expectSettled(root, findings);
  }, 120_000);
});
