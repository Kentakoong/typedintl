/**
 * `typedintl check --workspace` reuses work across packages: one parse per shared catalog file and
 * one per ICU message, and small packages scan on the shared worker pool. None of that may change
 * a byte of the report, and an entry is reused only for the same file with the same content.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWorkspace } from "../../src/check/workspace.js";
import { runCli, type CliIo } from "../../src/cli.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";
import type { SourceProvider } from "../../src/types.js";

const LOCALES = ["en", "th", "fr"] as const;
const SHARED_COMMON_EN = "packages/i18n/locales/common/en.ts";

/** A default-locale namespace module of `words`. */
const namespaceModule = (words: Record<string, string>): string =>
  `import { defineMessages } from "@typedintl/core";\nexport default defineMessages(${JSON.stringify(words)});\n`;

/** Another language's file of the namespace `#locales/<namespace>` names. */
const translation = (namespace: string, words: string): string =>
  [
    'import type { TranslationOf } from "@typedintl/core";',
    `import type ${namespace} from "#locales/${namespace}";`,
    `export default ${words} satisfies TranslationOf<typeof ${namespace}>;`,
    "",
  ].join("\n");

/** The `package.json` entries that name a package's namespaces (`#locales/page`). */
const LOCALE_IMPORTS = { "#locales/*": "./locales/*/en.ts" };

/** Shared messages: plain, params, plurals and selects, with gaps and mistakes in some locales. */
function sharedCommon(locale: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let index = 0; index < 40; index++) {
    if (locale === "th" && index % 13 === 5) continue; // missing in th
    const kind = index % 4;
    if (kind === 0) out[`k${index}`] = `Message ${index} (${locale})`;
    else if (kind === 1) out[`k${index}`] = `Hello {name}, item ${index} (${locale})`;
    else if (kind === 2) {
      out[`k${index}`] =
        locale === "fr" && index === 10
          ? "{count, plural, other {# items}}"
          : `{count, plural, one {# item} other {# items ${index}}}`;
    } else out[`k${index}`] = `{gender, select, male {He} female {She} other {They}} ${index}`;
  }
  out["k1"] = locale === "fr" ? "Bonjour {nom}" : `Hello {name} (${locale})`; // param parity
  if (locale === "fr") out["k3"] = "{gender, select, male {Il} other {Elle}"; // ICU syntax error
  if (locale === "en") out["onlyEn"] = "Only in en"; // extra in en
  return out;
}

function sharedNav(locale: string): string {
  const entries = Array.from(
    { length: 12 },
    (_, index) => `  n${index}: "Nav ${index} ${index % 3 === 0 ? "{count, number}" : locale}",`,
  );
  const words = `{\n${entries.join("\n")}\n  nested: { deep: { leaf: "Leaf ${locale}" } },\n}`;
  return locale === "en"
    ? `import { defineMessages } from "@typedintl/core";\nexport default defineMessages(${words});\n`
    : translation("nav", words);
}

/** Call arguments matching each kind of shared message (`k<i>` is kind `i % 4`). */
const COMMON_PARAMS = ["", ', { name: "n" }', ", { count: 2 }", ', { gender: "x" }'] as const;

/**
 * One app: its own `page` namespace, plus the shared package's `common` and `nav` namespaces,
 * imported by package name.
 */
function writeApp(write: (file: string, content: string) => void, dir: string, files: number) {
  const locales = dir.endsWith("c") ? ["en", "th"] : LOCALES; // the shared package ships more
  write(`${dir}/package.json`, JSON.stringify({ name: dir, imports: LOCALE_IMPORTS }));
  write(
    `${dir}/typedintl.config.json`,
    JSON.stringify({
      defaultLocale: "en",
      locales,
      syntax: "icu",
      catalogs: "locales/{namespace}/{locale}.ts",
      include: ["src/**/*.ts"],
    }),
  );
  for (const locale of locales) {
    const words = { title: `Title ${locale}`, greet: `Hi {name} ${locale}`, spare: "x" };
    write(
      `${dir}/locales/page/${locale}.ts`,
      locale === "en" ? namespaceModule(words) : translation("page", JSON.stringify(words)),
    );
  }
  for (let index = 0; index < files; index++) {
    write(
      `${dir}/src/f${index % 7}/file${index}.ts`,
      [
        `import page from "#locales/page";`,
        `import common from "i18n/locales/common";`,
        `import nav from "i18n/locales/nav";`,
        `const t = useTranslations(page);`,
        `const tCommon = useTranslations(common);`,
        `const tNav = useTranslations(nav);`,
        `t("title");`,
        `t("greet", { name: "a" });`,
        `tCommon("k${(index * 7) % 40}"${COMMON_PARAMS[((index * 7) % 40) % 4] ?? ""});`,
        `tNav("n${index % 12}"${index % 3 === 0 ? ", { count: 1 }" : ""});`,
        index % 9 === 0 ? `tCommon("nope${index % 3}");` : `tNav("nested.deep.leaf");`,
        index % 11 === 0 ? `tCommon(\`k\${key}\`);` : `t("title");`,
        `const label = "Plain hardcoded words ${index}";`,
      ].join("\n"),
    );
  }
}

/** A workspace of three apps (80, 10 and 70 source files) that import `packages/i18n`. */
function writeWorkspace(root: string): void {
  const write = (file: string, content: string): void => {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  write("package.json", JSON.stringify({ name: "ws", private: true }));
  write("pnpm-workspace.yaml", 'packages:\n  - "apps/*"\n  - "packages/*"\n');
  write(
    "packages/i18n/package.json",
    JSON.stringify({
      name: "i18n",
      imports: LOCALE_IMPORTS,
      exports: { "./locales/*": "./locales/*/en.ts" },
    }),
  );
  write(
    "packages/i18n/typedintl.config.json",
    JSON.stringify({
      defaultLocale: "en",
      locales: LOCALES,
      syntax: "icu",
      catalogs: "locales/{namespace}/{locale}.ts",
      rules: { "no-files": "off" },
    }),
  );
  for (const locale of LOCALES) {
    // The default locale is the namespace module; the others are checked against it.
    if (locale === "en") write(SHARED_COMMON_EN, namespaceModule(sharedCommon(locale)));
    else {
      write(
        `packages/i18n/locales/common/${locale}.ts`,
        translation("common", JSON.stringify(sharedCommon(locale))),
      );
    }
    write(`packages/i18n/locales/nav/${locale}.ts`, sharedNav(locale));
  }
  writeApp(write, "apps/a", 80);
  writeApp(write, "apps/b", 10);
  writeApp(write, "apps/c", 70);
}

/** `provider` with `readFile` replaced, and without its root when `root` is false. */
const wrap = (
  provider: SourceProvider,
  { keepRoot, readFile }: { keepRoot: boolean; readFile?: SourceProvider["readFile"] },
): SourceProvider => ({
  kind: provider.kind,
  ...(keepRoot ? { root: provider.root } : {}),
  allowOutsideRoot: provider.allowOutsideRoot,
  listFiles: (patterns, ignore) => provider.listFiles(patterns, ignore),
  readFile: readFile ?? ((file) => provider.readFile(file)),
  writeFile: (file, content) => provider.writeFile(file, content),
});

/** `provider` without its root: nothing it reads is cached, and its files scan from content. */
const rootless = (provider: SourceProvider): SourceProvider => wrap(provider, { keepRoot: false });

let root: string;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "typedintl-ws-cache-"));
  writeWorkspace(root);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// Providers see "/"-separated paths on every platform; path.relative uses "\\" on Windows.
const toPosix = (file: string): string => file.split(path.sep).join("/");

describe("typedintl check --workspace with a shared catalog", () => {
  it("prints the same JSON report as before the cross-package caches", async () => {
    const stdout: string[] = [];
    const io: CliIo = {
      stdout: (message) => {
        stdout.push(message);
      },
      stderr: () => {},
    };
    expect(await runCli(["check", "--workspace", "--format", "json", "--cwd", root], io)).toBe(1);
    const report = stdout.join("\n").replaceAll(root, "<root>");
    expect(report).toContain('"rule": "icu-syntax"');
    await expect(report).toMatchFileSnapshot("__snapshots__/workspace-shared-catalog.json.snap");
  });

  it("reports exactly what checks without the caches report", async () => {
    const disk = createDiskSourceProvider(root);
    const cached = await checkWorkspace(disk);
    const uncached = await checkWorkspace(disk, {
      providerFor: (dir) => rootless(createDiskSourceProvider(path.join(root, dir))),
    });
    expect(cached.packages.map((entry) => entry.dir)).toEqual([
      "apps/a",
      "apps/b",
      "apps/c",
      "packages/i18n",
    ]);
    expect(cached).toEqual(uncached);
  });

  it("parses a shared file again when a later package reads other content", async () => {
    // apps/b reads an edited copy of the shared en catalog (as if it changed mid-run): k0 is gone.
    const { k0: _gone, ...rest } = sharedCommon("en");
    const edited = namespaceModule(rest);
    const sharedFromB = toPosix(
      path.relative(path.join(root, "apps/b"), path.join(root, SHARED_COMMON_EN)),
    );
    const providerFor =
      (keepRoot: boolean) =>
      (dir: string): SourceProvider => {
        const provider = createDiskSourceProvider(path.join(root, dir));
        if (dir !== "apps/b") return wrap(provider, { keepRoot });
        return wrap(provider, {
          keepRoot,
          readFile: (file) =>
            toPosix(file) === sharedFromB ? Promise.resolve(edited) : provider.readFile(file),
        });
      };
    const disk = createDiskSourceProvider(root);
    const cached = await checkWorkspace(disk, { providerFor: providerFor(true) });
    const uncached = await checkWorkspace(disk, { providerFor: providerFor(false) });
    expect(cached).toEqual(uncached);
    const k0Missing = (dir: string): boolean =>
      cached.diagnostics.some(
        (d) =>
          d.rule === "undefined-key" &&
          d.key === "packages/i18n:common.k0" &&
          (d.file === undefined ? false : toPosix(d.file).startsWith(`${dir}/`)),
      );
    expect(k0Missing("apps/b")).toBe(true);
    expect(k0Missing("apps/a")).toBe(false);
  });
});

describe("the namespace rules over a shared catalog", () => {
  it("report a shared namespace once, from the package that owns it", async () => {
    const result = await checkWorkspace(createDiskSourceProvider(root), {
      configure: (config) => ({
        ...config,
        rules: {
          ...config.rules,
          "namespace-size": ["warning", { max: 1 }],
          "key-case": "warning",
        },
      }),
    });
    const sizes = result.diagnostics.filter((d) => d.rule === "namespace-size");
    expect(sizes.length).toBeGreaterThan(0);
    const shared = sizes.filter((d) => d.file?.startsWith("packages/i18n/") === true);
    expect(shared.filter((d) => d.message.includes('"packages/i18n:'))).toEqual([]);
    expect(new Set(shared.map((d) => d.file)).size).toBe(shared.length);
  });
});
