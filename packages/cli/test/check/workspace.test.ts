import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { catalogsOnly } from "../../src/check/catalogs-only.js";
import {
  checkWorkspace,
  findWorkspacePackages,
  packageProvider,
  parseWorkspaceYaml,
  type WorkspaceCheckOptions,
} from "../../src/check/workspace.js";
import { runCli, type CliIo } from "../../src/cli.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";
import type { SourceProvider } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

const CONFIG = JSON.stringify({ defaultLocale: "en", include: ["src/**/*.ts"] });
const configWith = (rules: Record<string, string>): string =>
  JSON.stringify({ defaultLocale: "en", include: ["src/**/*.ts"], rules });

/** One package: a JSON config, `en`/`th` catalogs and a source file calling `t(key)` per key. */
function pkg(
  dir: string,
  en: Record<string, string>,
  th: Record<string, string>,
  used: readonly string[],
): Record<string, string> {
  return {
    [`${dir}/package.json`]: JSON.stringify({ name: dir }),
    [`${dir}/.typedintlrc.json`]: CONFIG,
    [`${dir}/locales/en.ts`]: catalogModule(en),
    [`${dir}/locales/th.ts`]: catalogModule(th),
    [`${dir}/src/app.ts`]: used.map((key) => `t("${key}");`).join("\n"),
  };
}

/** `provider`, calling `before` with each file it reads, before reading it. */
const reading = (
  provider: SourceProvider,
  before: (file: string) => Promise<void>,
): SourceProvider => ({
  ...provider,
  async readFile(file) {
    await before(file);
    return provider.readFile(file);
  },
});

function monorepo(): SourceProvider {
  return createMemorySourceProvider({
    "package.json": JSON.stringify({ name: "root", private: true }),
    "pnpm-workspace.yaml": `packages:\n  - "apps/*"\n  - packages/* # shared\n  - "!packages/legacy"\ncatalog:\n  zod: ^4\n`,
    ...pkg("apps/auth", { title: "Sign in", extra: "Extra" }, { title: "เข้าสู่ระบบ" }, ["title"]),
    ...pkg("apps/learner", { title: "Learn" }, { title: "เรียน" }, ["title", "nope"]),
    ...pkg("packages/ui", { ok: "OK" }, { ok: "ตกลง" }, ["ok"]),
    // Excluded by the negated glob, and a package without a config: neither is checked.
    ...pkg("packages/legacy", { gone: "Gone" }, {}, []),
    "packages/utils/package.json": JSON.stringify({ name: "utils" }),
  });
}

function captureIo(sources: SourceProvider): { io: CliIo; stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      stdout: (message) => {
        stdout.push(message);
      },
      stderr: (message) => {
        stderr.push(message);
      },
      createProvider: () => sources,
    },
    stdout,
    stderr,
  };
}

/** A package with a catalog and no source files, with `rules`. */
const catalogOnly = (dir: string, rules: Record<string, string>): Record<string, string> => ({
  [`${dir}/package.json`]: "{}",
  [`${dir}/.typedintlrc.json`]: JSON.stringify({ defaultLocale: "en", rules }),
  [`${dir}/locales/en.ts`]: catalogModule({ x: "X" }),
});

describe("parseWorkspaceYaml", () => {
  it("keeps commas and closing brackets in quoted globs", () => {
    expect(
      parseWorkspaceYaml('packages: ["apps/[ab]", # ]\n  \'libs/{x,y}\', "pkg #1/*"]'),
    ).toEqual(["apps/[ab]", "libs/{x,y}", "pkg #1/*"]);
    expect(() => parseWorkspaceYaml('packages: ["apps/*"')).toThrow("Unterminated");
  });

  it("reports an unterminated list once, with the CLI's prefix", async () => {
    const { io, stderr } = captureIo(
      createMemorySourceProvider({
        "package.json": "{}",
        "pnpm-workspace.yaml": 'packages: ["apps/*"\n',
      }),
    );
    expect(await runCli(["check", "--workspace"], io)).toBe(2);
    expect(stderr).toEqual(["[typedintl] Unterminated packages list in pnpm-workspace.yaml"]);
  });

  it("reports the same failing package for flow and block globs", async () => {
    const files = {
      ...pkg("apps/one", { x: "X" }, { x: "X" }, ["x"]),
      ...pkg("apps/two", { x: "X" }, {}, ["x"]),
      ...pkg("packages/ok", { x: "X" }, { x: "X" }, ["x"]),
    };
    const check = (yaml: string) =>
      checkWorkspace(createMemorySourceProvider({ ...files, "pnpm-workspace.yaml": yaml }));
    const flow = await check('packages: ["apps/{one,two}", "packages/*"]');
    const block = await check('packages:\n  - "apps/{one,two}"\n  - "packages/*"');
    expect(flow.packages.map(({ dir }) => dir)).toEqual(["apps/one", "apps/two", "packages/ok"]);
    expect(flow.passed).toBe(false);
    expect(flow.diagnostics).toEqual(block.diagnostics);
  });

  it("reads block and flow lists, quotes, comments and negations", () => {
    expect(
      parseWorkspaceYaml(`packages:\n  - 'apps/*'\n  # note\n  - "!apps/old" # gone\n`),
    ).toEqual(["apps/*", "!apps/old"]);
    expect(parseWorkspaceYaml(`packages: ["apps/*",\n  'packages/*']\nother: 1`)).toEqual([
      "apps/*",
      "packages/*",
    ]);
    expect(parseWorkspaceYaml("onlyBuiltDependencies:\n  - esbuild\n")).toEqual([]);
  });
});

describe("findWorkspacePackages", () => {
  it("lists packages with a typedintl config, honouring negated globs", async () => {
    expect(await findWorkspacePackages(monorepo())).toEqual([
      "apps/auth",
      "apps/learner",
      "packages/ui",
    ]);
  });

  it("falls back to package.json workspaces (array or Yarn's object form)", async () => {
    const files = { ...pkg("libs/a", { x: "X" }, { x: "X" }, ["x"]) };
    const found = await Promise.all(
      [["libs/*"], { packages: ["libs/*"] }].map((workspaces) =>
        findWorkspacePackages(
          createMemorySourceProvider({
            ...files,
            "package.json": JSON.stringify({ name: "root", workspaces }),
          }),
        ),
      ),
    );
    expect(found).toEqual([["libs/a"], ["libs/a"]]);
  });
});

describe("checkWorkspace", () => {
  it("checks each package with its own config and reports paths from the workspace root", async () => {
    const result = await checkWorkspace(monorepo());
    expect(result.packages.map((entry) => [entry.dir, entry.passed])).toEqual([
      ["apps/auth", false],
      ["apps/learner", false],
      ["packages/ui", true],
    ]);
    const found = result.diagnostics.map((d) => `${d.rule}:${d.key ?? ""}:${d.file ?? ""}`);
    expect(found).toContain("missing-key:extra:apps/auth/locales/th.ts");
    expect(found).toContain("unused-key:extra:apps/auth/locales/en.ts");
    expect(found).toContain("undefined-key:nope:apps/learner/src/app.ts");
    expect(found.some((entry) => entry.includes("packages/legacy"))).toBe(false);
    expect(result.passed).toBe(false);
    expect(result.errors).toBe(result.packages.reduce((sum, entry) => sum + entry.errors, 0));
    expect(result.stats).toMatchObject({ filesScanned: 3, locales: ["en", "th"], totalKeys: 4 });
  });

  it("names the package when its config is invalid", async () => {
    const sources = createMemorySourceProvider({
      ...pkg("apps/a", { x: "X" }, { x: "X" }, ["x"]),
      "apps/a/.typedintlrc.json": JSON.stringify({ defaultLocale: 5 }),
    });
    await expect(checkWorkspace(sources, { packages: ["apps/a"] })).rejects.toThrow(/^apps\/a: /u);
  });

  it("fails with the first package's error, whichever package fails first", async () => {
    // The packages are scanned and checked side by side: a later one may fail before the first.
    const sources = createMemorySourceProvider({
      ...pkg("apps/a", { x: "X" }, { x: "X" }, ["x"]),
      ...pkg("apps/b", { x: "X" }, { x: "X" }, ["x"]),
      ...pkg("apps/c", { x: "X" }, { x: "X" }, ["x"]),
      "apps/c/.typedintlrc.json": JSON.stringify({ locales: 7 }),
    });
    // The first package fails late, reading its source; the third at once, by its config.
    const providerFor = (dir: string): SourceProvider =>
      dir === "apps/a"
        ? reading(packageProvider(sources, dir), async (file) => {
            if (file !== "src/app.ts") return;
            await new Promise((resolve) => {
              setTimeout(resolve, 100);
            });
            throw new Error("apps/a's source did not read");
          })
        : packageProvider(sources, dir);
    const packages = ["apps/a", "apps/b", "apps/c"];
    await expect(checkWorkspace(sources, { packages, providerFor })).rejects.toThrow(
      "apps/a's source did not read",
    );
    const later = { packages: ["apps/b", "apps/c"], providerFor };
    await expect(checkWorkspace(sources, later)).rejects.toThrow(/^apps\/c: /u);
  });

  it("stops scanning the packages after the one that fails, and gives none of their notices", async () => {
    const files: Record<string, string> = {
      ...pkg("apps/a", { x: "X" }, { x: "X" }, ["x"]),
      "apps/a/.typedintlrc.json": JSON.stringify({ defaultLocale: 5 }),
    };
    for (const dir of ["apps/b", "apps/c", "apps/d"]) {
      Object.assign(files, pkg(dir, { x: "X" }, { x: "X" }, ["x"]));
    }
    const sources = createMemorySourceProvider(files);
    const scanned: string[] = [];
    // The second package scans slowly: the first has failed long before it is done.
    const providerFor = (dir: string): SourceProvider =>
      reading(packageProvider(sources, dir), async (file) => {
        if (file !== "src/app.ts") return;
        scanned.push(dir);
        if (dir !== "apps/b") return;
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
      });
    const notices: string[] = [];
    const run = checkWorkspace(sources, {
      packages: ["apps/a", "apps/b", "apps/c", "apps/d"],
      providerFor,
      onNotice: (message) => {
        notices.push(message);
      },
    });
    await expect(run).rejects.toThrow(/^apps\/a: /u);
    // The second may have started; none after it has.
    expect(scanned.filter((dir) => dir !== "apps/b")).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("opens and scans nothing of the packages after one whose config is invalid", async () => {
    const files: Record<string, string> = {
      ...pkg("apps/a", { x: "X" }, { x: "X" }, ["x"]),
      ...pkg("apps/b", { x: "X" }, { x: "X" }, ["x"]),
      "apps/b/.typedintlrc.json": JSON.stringify({ locales: 7 }),
      ...pkg("apps/c", { x: "X" }, { x: "X" }, ["x"]),
    };
    const sources = createMemorySourceProvider(files);
    const scanned: string[] = [];
    const providerFor = (dir: string): SourceProvider =>
      reading(packageProvider(sources, dir), (file) => {
        if (file === "src/app.ts") scanned.push(dir);
        return Promise.resolve();
      });
    await expect(
      checkWorkspace(sources, { packages: ["apps/a", "apps/b", "apps/c"], providerFor }),
    ).rejects.toThrow(/^apps\/b: /u);
    expect(scanned).toEqual(["apps/a"]);
  });

  it("reports a message by each package's own rules where packages share it", async () => {
    // The packages of a run share parsed messages: a parse with the rule off must not serve
    // the package with it on, whichever is checked first.
    const sources = createMemorySourceProvider({
      ...pkg("apps/a", { n: "{count} items" }, { n: "{count} รายการ" }, ["n"]),
      "apps/a/.typedintlrc.json": configWith({}),
      ...pkg("apps/b", { n: "{count} items" }, { n: "{count} รายการ" }, ["n"]),
      "apps/b/.typedintlrc.json": configWith({ "count-without-plural": "warning" }),
    });
    for (const packages of [
      ["apps/a", "apps/b"],
      ["apps/b", "apps/a"],
    ]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one order at a time
      const result = await checkWorkspace(sources, { packages });
      expect(
        result.diagnostics
          .filter((diagnostic) => diagnostic.rule === "count-without-plural")
          .map((diagnostic) => diagnostic.file),
      ).toEqual(["apps/b/locales/en.ts"]);
    }
  });

  it("combines more diagnostics than a spread call takes as arguments", async () => {
    const en: Record<string, string> = {};
    for (let index = 0; index < 70_000; index++) en[`k${index}`] = "v";
    const sources = createMemorySourceProvider({
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "apps/a/package.json": "{}",
      "apps/a/typedintl.config.json": JSON.stringify({
        locales: ["en", "de", "fr"],
        catalogs: "locales/{locale}.ts",
        rules: { "unused-key": "off", "no-files": "off" },
      }),
      "apps/a/locales/en.ts": catalogModule(en),
      "apps/a/locales/de.ts": catalogModule({}),
      "apps/a/locales/fr.ts": catalogModule({}),
    });
    const result = await checkWorkspace(sources);
    expect(result.diagnostics).toHaveLength(140_000);
    expect(result.diagnostics[0]?.file).toMatch(/^apps\/a\/locales\//u);
    // A 70,000-key catalog module is parsed and evaluated: a loaded runner needs more than 5 s.
  }, 30_000);
});

describe("typedintl check --workspace", () => {
  it("prints one result and exits 1 when any package fails", async () => {
    const { io, stdout } = captureIo(monorepo());
    expect(await runCli(["check", "--workspace", "--format", "json"], io)).toBe(1);
    const report: unknown = JSON.parse(stdout.join("\n"));
    expect(report).toMatchObject({
      passed: false,
      packages: [{ dir: "apps/auth" }, { dir: "apps/learner" }, { dir: "packages/ui" }],
    });
  });

  it("exits 0 when every package passes, and annotates paths for GitHub", async () => {
    const sources = createMemorySourceProvider({
      "pnpm-workspace.yaml": "packages: [apps/*]",
      ...pkg("apps/a", { x: "X" }, { x: "X" }, ["x"]),
      ...pkg("apps/b", { y: "Y", spare: "S" }, { y: "Y", spare: "S" }, ["y"]),
    });
    const { io, stdout } = captureIo(sources);
    expect(await runCli(["check", "-w", "--format", "github"], io)).toBe(0);
    expect(stdout.join("\n")).toContain("file=apps/b/locales/en.ts");
  });

  it("decides an empty run per package from its no-files rule, and names the package", async () => {
    const files = {
      "pnpm-workspace.yaml": "packages: [apps/*, packages/*]",
      ...pkg("apps/a", { x: "X" }, { x: "X" }, ["x"]),
      ...catalogOnly("packages/strings", { "no-files": "off", "unused-key": "off" }),
    };
    const allowed = captureIo(createMemorySourceProvider(files));
    expect(await runCli(["check", "-w"], allowed.io)).toBe(0);
    expect(allowed.stderr).toEqual([]);

    const strict = captureIo(
      createMemorySourceProvider({
        ...files,
        ...catalogOnly("packages/more", { "unused-key": "off" }),
      }),
    );
    expect(await runCli(["check", "-w"], strict.io)).toBe(1);
    expect(strict.stderr.join("\n")).toContain(
      "No source files matched the include patterns in packages/more,",
    );
  });

  it("refuses --config and an empty workspace", async () => {
    const { io, stderr } = captureIo(monorepo());
    expect(await runCli(["check", "--workspace", "--config", "x.json"], io)).toBe(2);
    expect(stderr.join("\n")).toContain("--config cannot be used with --workspace");
    const empty = captureIo(createMemorySourceProvider({ "package.json": "{}" }));
    expect(await runCli(["check", "--workspace"], empty.io)).toBe(2);
    expect(empty.stderr.join("\n")).toContain("No workspace package has a typedintl config");
  });
});

/** A shared catalog with a used key, an unused one and an invalid message. */
const sharedCatalog = (th: boolean): string =>
  catalogModule({ used: th ? "ใช้" : "Used", idle: "Idle", bad: "{x" }, 2);

describe("workspace edge cases", () => {
  it("reads an unindented block list", () => {
    expect(parseWorkspaceYaml("packages:\n- apps/*\n- 'packages/*' # libs\nother: 1\n")).toEqual([
      "apps/*",
      "packages/*",
    ]);
  });

  it("starts no TypeScript compiler for `--catalogs-only`, which scans no source", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-catalogs-only-"));
    try {
      const write = (file: string, content: string): void => {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
      };
      write("package.json", "{}");
      write("pnpm-workspace.yaml", "packages:\n  - apps/*\n");
      write("apps/a/package.json", "{}");
      write("apps/a/tsconfig.json", JSON.stringify({ include: ["src"] }));
      write("apps/a/.typedintlrc.json", CONFIG);
      write("apps/a/locales/en.ts", catalogModule({ x: "X" }));
      write("apps/a/src/app.ts", 't("x");');
      const opened = async (configure?: WorkspaceCheckOptions["configure"]): Promise<string[]> => {
        const debug: string[] = [];
        await checkWorkspace(createDiskSourceProvider(root), {
          configure,
          onDebug: (message) => {
            debug.push(message);
          },
        });
        return debug.filter((message) => message.startsWith("Key types: reading"));
      };
      // The compiler next to the CLI reads a full check's types.
      expect(await opened()).toHaveLength(1);
      expect(await opened((config) => catalogsOnly(config))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a shared catalog's findings once, and its keys unused only if no package uses them", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-shared-"));
    try {
      const write = (file: string, content: string): void => {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
      };
      write("package.json", "{}");
      write("pnpm-workspace.yaml", "packages:\n  - apps/*\n  - packages/*\n");
      write("packages/i18n/package.json", "{}");
      write(
        "packages/i18n/.typedintlrc.json",
        JSON.stringify({ defaultLocale: "en", rules: { "no-files": "off" } }),
      );
      write("packages/i18n/locales/en.ts", sharedCatalog(false));
      write("packages/i18n/locales/th.ts", sharedCatalog(true));
      for (const dir of ["apps/a", "apps/b"]) {
        write(`${dir}/package.json`, "{}");
        write(
          `${dir}/.typedintlrc.json`,
          JSON.stringify({
            defaultLocale: "en",
            include: ["src/**/*.ts"],
            catalogs: "../../packages/i18n/locales/{locale}.ts",
          }),
        );
        write(`${dir}/src/a.ts`, 't("used"); t("bad");');
      }
      const result = await checkWorkspace(createDiskSourceProvider(root));
      const of = (rule: string): readonly string[] =>
        result.diagnostics
          .filter((d) => d.rule === rule)
          .map((d) => `${d.file}:${d.locale ?? ""}:${d.key ?? ""}`);
      expect(of("icu-syntax")).toEqual([
        "packages/i18n/locales/en.ts:en:bad",
        "packages/i18n/locales/th.ts:th:bad",
      ]);
      expect(of("unused-key")).toEqual(["packages/i18n/locales/en.ts:en:idle"]);
      expect(result.errors).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not scan a nested package from the outer one", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - apps/*/*\n",
      "apps/web/package.json": "{}",
      "apps/web/.typedintlrc.json": JSON.stringify({ defaultLocale: "en", include: ["**/*.ts"] }),
      "apps/web/locales/en.ts": catalogModule({ a: "A" }),
      "apps/web/a.ts": 't("a");',
      "apps/web/admin/package.json": "{}",
      "apps/web/admin/.typedintlrc.json": JSON.stringify({
        defaultLocale: "en",
        include: ["**/*.ts"],
      }),
      "apps/web/admin/locales/en.ts": catalogModule({ b: "B" }),
      "apps/web/admin/b.ts": 't("b"); t("missing");',
    });
    const result = await checkWorkspace(sources);
    expect(result.packages.map((entry) => [entry.dir, entry.stats.filesScanned])).toEqual([
      ["apps/web", 1],
      ["apps/web/admin", 1],
    ]);
    expect(result.diagnostics.filter((d) => d.rule === "undefined-key").map((d) => d.file)).toEqual(
      ["apps/web/admin/b.ts"],
    );
  });
});

const sharingConfig = (extra: Readonly<Record<string, unknown>> | undefined): string =>
  JSON.stringify({
    locales: ["en"],
    defaultLocale: "en",
    include: ["src/**/*.ts"],
    catalogs: "locales/{namespace}/{locale}.ts",
    ...extra,
  });
const wordsModule = (messages: Readonly<Record<string, string>>): string =>
  `import { defineMessages } from "@typedintl/core";\nexport default defineMessages(${JSON.stringify(messages, null, 2)});\n`;

/** `files` in a directory of their own. */
function onDisk(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), "typedintl-merge-"));
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

/** A workspace on disk: `shared` owns the `card` namespace, and `app` imports it. */
function sharingWorkspace(options: {
  readonly card: Readonly<Record<string, string>>;
  readonly reads: readonly string[];
  readonly shared: Readonly<Record<string, unknown>>;
  readonly app?: Readonly<Record<string, unknown>>;
}): string {
  const files: Record<string, string> = {
    "package.json": "{}",
    "pnpm-workspace.yaml": "packages: [app, shared]\n",
    "shared/package.json": JSON.stringify({
      name: "@x/shared",
      imports: { "#locales/*": "./locales/*/en.ts" },
      exports: { "./locales/*": "./locales/*/en.ts" },
    }),
    "shared/.typedintlrc.json": sharingConfig(options.shared),
    "shared/locales/card/en.ts": wordsModule(options.card),
    "shared/src/index.ts": "export const version = 1;\n",
    "app/package.json": JSON.stringify({
      name: "@x/app",
      dependencies: { "@x/shared": "workspace:*" },
      imports: { "#locales/*": "./locales/*/en.ts" },
    }),
    "app/.typedintlrc.json": sharingConfig(options.app),
    "app/locales/own/en.ts": wordsModule({ hello: "Hello" }),
    "app/src/page.ts": [
      'import { useTranslations } from "@typedintl/core/providers/react";',
      'import own from "#locales/own";',
      'import card from "@x/shared/locales/card";',
      "export function page() {",
      "  const t = useTranslations(card);",
      `  return [useTranslations(own)("hello"), ${options.reads.map((key) => `t("${key}")`).join(", ")}];`,
      "}",
      "",
    ].join("\n"),
  };
  return onDisk(files);
}

/** What `typedintl check --workspace` exits with, and the errors and warnings it printed. */
async function checkIn(
  root: string,
  format: "pretty" | "json" | "github" | "sarif",
): Promise<{ readonly code: number; readonly errors: number; readonly warnings: number }> {
  const out: string[] = [];
  const code = await runCli(["check", "--workspace", "--cwd", root, "--format", format], {
    stdout: (message) => {
      out.push(message);
    },
    stderr: () => undefined,
  });
  const text = out.join("\n");
  const occurrences = (pattern: RegExp): number => [...text.matchAll(pattern)].length;
  const printed = (pattern: RegExp): number => Number(pattern.exec(text)?.[1]);
  const counts = {
    pretty: () => [printed(/(\d+) error\(s\)/u), printed(/(\d+) warning\(s\)/u)],
    json: () => [printed(/^ {2}"errors": (\d+)/mu), printed(/^ {2}"warnings": (\d+)/mu)],
    github: () => [occurrences(/^::error /gmu), occurrences(/^::warning /gmu)],
    sarif: () => [occurrences(/"level": "error"/gu), occurrences(/"level": "warning"/gu)],
  }[format]();
  return { code, errors: counts[0] ?? Number.NaN, warnings: counts[1] ?? Number.NaN };
}

describe("typedintl check --workspace counts the findings it reports", () => {
  const card = { title: "Title", note: "Note" };
  const cases = [
    {
      name: "a key only another package uses fails nothing",
      card: { title: "Title" },
      shared: { rules: { "unused-key": "error" } },
      expected: { code: 0, errors: 0, warnings: 0 },
      owner: { passed: true, errors: 0, warnings: 0 },
    },
    {
      name: "a key nobody uses fails, as its package's error",
      card,
      shared: { rules: { "unused-key": "error" } },
      expected: { code: 1, errors: 1, warnings: 0 },
      owner: { passed: false, errors: 1, warnings: 0 },
    },
    {
      name: "a warning that stays fails a package with failOnWarnings",
      card,
      shared: { rules: { "unused-key": "warning" }, failOnWarnings: true },
      expected: { code: 1, errors: 0, warnings: 1 },
      owner: { passed: false, errors: 0, warnings: 1 },
    },
    {
      name: "a dropped warning fails no package with failOnWarnings",
      card: { title: "Title" },
      shared: { rules: { "unused-key": "warning" }, failOnWarnings: true },
      expected: { code: 0, errors: 0, warnings: 0 },
      owner: { passed: true, errors: 0, warnings: 0 },
    },
    {
      // `app` is checked first and reports the key as a warning: the owner's error counts.
      name: "the package that owns a finding decides its severity",
      card,
      shared: { rules: { "unused-key": "error" } },
      app: { rules: { "unused-key": "warning" } },
      expected: { code: 1, errors: 1, warnings: 0 },
      owner: { passed: false, errors: 1, warnings: 0 },
    },
    {
      name: "a warning of a package without failOnWarnings fails no other package that has it",
      card,
      shared: { rules: { "unused-key": "warning" } },
      app: { rules: { "unused-key": "warning" }, failOnWarnings: true },
      expected: { code: 0, errors: 0, warnings: 1 },
      owner: { passed: true, errors: 0, warnings: 1 },
    },
  ] as const;

  it.each(cases)("$name", async ({ expected, owner, ...options }) => {
    const root = sharingWorkspace({ ...options, reads: ["title"] });
    try {
      for (const format of ["pretty", "json", "github", "sarif"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- One check at a time.
        expect({ format, ...(await checkIn(root, format)) }).toEqual({ format, ...expected });
      }
      const result = await checkWorkspace(createDiskSourceProvider(root));
      expect(result.passed).toBe(expected.code === 0);
      expect(result.packages.map(({ dir }) => dir)).toEqual(["app", "shared"]);
      expect(result.packages[0]).toMatchObject({ passed: true, errors: 0, warnings: 0 });
      expect(result.packages[1]).toMatchObject(owner);
      for (const count of ["errors", "warnings", "infos"] as const) {
        expect(result.packages.reduce((sum, item) => sum + item[count], 0)).toBe(result[count]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const inTwoLocales = (catalogs: string, extra: Readonly<Record<string, unknown>>): string =>
  JSON.stringify({
    locales: ["en", "th"],
    defaultLocale: "en",
    include: ["src/**/*.ts"],
    catalogs,
    ...extra,
  });

const missing = (severity: string, failOnWarnings = false) => ({
  rules: { "missing-key": severity },
  failOnWarnings,
});

/** Two apps that load `shared`'s catalog, whose `card.title` has no Thai; `shared` has `owner`. */
function sharedCatalogApps(
  apps: Readonly<Record<"a" | "b", Readonly<Record<string, unknown>>>>,
  owner: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> {
  const files: Record<string, string> = {
    "package.json": "{}",
    "pnpm-workspace.yaml": "packages: [a, b, shared]\n",
    "shared/package.json": "{}",
    "shared/src/index.ts": "export {};\n",
    "shared/locales/en/card.ts": catalogModule({ title: "Title" }),
    "shared/locales/th/card.ts": catalogModule({}),
  };
  if (owner !== undefined) {
    files["shared/.typedintlrc.json"] = inTwoLocales("locales/{locale}/{namespace}.ts", owner);
  }
  for (const [name, extra] of Object.entries(apps)) {
    files[`${name}/package.json`] = "{}";
    files[`${name}/.typedintlrc.json`] = inTwoLocales(
      "../shared/locales/{locale}/{namespace}.ts",
      extra,
    );
    files[`${name}/src/a.ts`] =
      'import { t } from "@typedintl/core";\nexport const a = t("card.title");\n';
  }
  return files;
}

describe("typedintl check --workspace on a finding its file's own package does not report", () => {
  const OFF = { rules: { "missing-key": "off", "unused-key": "off" } };

  describe.each([
    ["has no config", undefined],
    ["has the rule off", OFF],
  ] as const)("the owner %s", (_name, owner) => {
    it.each([
      ["an error beats a warning", missing("warning"), missing("error"), 1],
      ["failOnWarnings beats none", missing("warning"), missing("warning", true), 1],
      ["an error beats failOnWarnings", missing("warning", true), missing("error"), 1],
      ["warnings alone pass", missing("warning"), missing("warning"), 0],
    ] as const)("%s, whichever package is first", async (_rule, weak, strict, code) => {
      for (const apps of [
        { a: weak, b: strict },
        { a: strict, b: weak },
      ]) {
        const root = onDisk(sharedCatalogApps(apps, owner));
        try {
          // oxlint-disable-next-line no-await-in-loop -- One check at a time.
          const printed = await checkIn(root, "json");
          const isError = strict.rules["missing-key"] === "error";
          expect(printed).toEqual({ code, errors: Number(isError), warnings: Number(!isError) });
          // oxlint-disable-next-line no-await-in-loop -- As above.
          const result = await checkWorkspace(createDiskSourceProvider(root));
          const failed = result.packages.filter(({ passed }) => !passed).map(({ dir }) => dir);
          expect(failed).toEqual(code === 0 ? [] : [apps.a === strict ? "a" : "b"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    });
  });

  it("the owner's severity wins when it reports the finding, above or below the others'", async () => {
    for (const [own, other, code] of [
      ["warning", "error", 0],
      ["error", "warning", 1],
    ] as const) {
      const root = onDisk(
        sharedCatalogApps({ a: missing(other), b: missing(other) }, missing(own)),
      );
      try {
        // oxlint-disable-next-line no-await-in-loop -- One check at a time.
        expect((await checkIn(root, "json")).code).toBe(code);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });
});
