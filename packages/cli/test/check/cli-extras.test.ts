import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as zod from "zod/mini";
import { runCli, type CliIo } from "../../src/cli.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";
import type { SourceProvider } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

const ReportJson = zod.object({
  diagnostics: zod.array(zod.object({ rule: zod.string(), file: zod.optional(zod.string()) })),
});
const DumpJson = zod.object({
  defaultLocale: zod.string(),
  locales: zod.array(zod.string()),
  keys: zod.record(
    zod.string(),
    zod.object({ params: zod.array(zod.string()), tags: zod.array(zod.string()) }),
  ),
});

/** The findings of a `--format json` report. */
const diagnosticsOf = (out: string) => ReportJson.parse(JSON.parse(out)).diagnostics;
const rulesOf = (out: string): string[] => [...new Set(diagnosticsOf(out).map((d) => d.rule))];

function run(sources: SourceProvider, args: readonly string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIo = {
    stdout: (message) => {
      stdout.push(message);
    },
    stderr: (message) => {
      stderr.push(message);
    },
    createProvider: () => sources,
  };
  return runCli(args, io).then((code) => ({
    code,
    stdout: stdout.join("\n"),
    stderr: stderr.join("\n"),
  }));
}

/** `run` on a directory of the disk: no provider is injected, so `--cwd` picks the project. */
function runOnDisk(args: readonly string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIo = {
    stdout: (message) => {
      stdout.push(message);
    },
    stderr: (message) => {
      stderr.push(message);
    },
  };
  return runCli(args, io).then((code) => ({
    code,
    stdout: stdout.join("\n"),
    stderr: stderr.join("\n"),
  }));
}

const files = (extra: Record<string, string> = {}, omit: readonly string[] = []): SourceProvider =>
  createMemorySourceProvider(
    Object.fromEntries(
      Object.entries({
        "package.json": "{}",
        ".typedintlrc.json": JSON.stringify({
          defaultLocale: "en",
          locales: ["en", "th"],
          catalogs: "locales/{locale}/{namespace}.ts",
          include: ["src/**/*.ts"],
          workers: false,
        }),
        "locales/en/home.ts": catalogModule({
          title: "Home",
          hello: "Hi {name}",
          extra: "Extra",
        }),
        "locales/th/home.ts": catalogModule({ title: "หน้าแรก", hello: "สวัสดี {name}" }),
        "locales/en/auth.ts": catalogModule({ login: "Log in" }),
        "locales/th/auth.ts": catalogModule({ login: "เข้าสู่ระบบ", stale: "เก่า" }),
        "src/a.ts":
          't("home.title"); t("home.hello", { name: 1 }); t("home.extra"); t("auth.login");',
        "src/b.ts": 't("home.missing");',
        ...extra,
      }).filter(([file]) => !omit.includes(file)),
    ),
  );

const workspacePackage = (name: string): Record<string, string> => ({
  [`apps/${name}/package.json`]: "{}",
  [`apps/${name}/.typedintlrc.json`]: JSON.stringify({
    defaultLocale: "en",
    locales: ["en", "th"],
    catalogs: "locales/{locale}/{namespace}.ts",
    include: ["src/**/*.ts"],
    workers: false,
  }),
  [`apps/${name}/locales/en/home.ts`]: catalogModule({ title: "Home", extra: "Extra" }),
  [`apps/${name}/locales/th/home.ts`]: catalogModule({ title: "หน้าแรก" }),
  [`apps/${name}/src/a.ts`]: 't("home.title"); t("home.extra"); t("home.gone");',
});

const packageConfig = (catalogs: string): string =>
  JSON.stringify({
    defaultLocale: "en",
    locales: ["en", "th"],
    catalogs,
    include: ["src/**/*.ts"],
    workers: false,
  });

describe("check --files", () => {
  it("reports and fails only on the findings in the files", async () => {
    const all = await run(files(), ["check", "--format", "json"]);
    expect(diagnosticsOf(all.stdout).map((d) => d.file)).toContain("src/b.ts");
    expect(all.code).toBe(1);

    // The catalogs a.ts reads are checked with it; b.ts's own finding is not reported.
    const onlyA = await run(files(), ["check", "--format", "json", "--files", "src/a.ts"]);
    expect(diagnosticsOf(onlyA.stdout).map((d) => d.file)).not.toContain("src/b.ts");
    expect(rulesOf(onlyA.stdout)).toEqual(expect.arrayContaining(["missing-key", "extra-key"]));

    const onlyB = await run(files(), ["check", "--format", "json", "--files", "./src/b.ts"]);
    expect(onlyB.code).toBe(1);
    expect(diagnosticsOf(onlyB.stdout).map((d) => d.file)).toContain("src/b.ts");
    expect(diagnosticsOf(onlyB.stdout).map((d) => d.file)).not.toContain("locales/th/auth.ts");
  });

  it("takes several paths after one flag, or the flag repeated", async () => {
    const spaced = await run(files(), [
      "check",
      "--format",
      "json",
      "--files",
      "src/a.ts",
      "src/b.ts",
    ]);
    const repeated = await run(files(), [
      "check",
      "--format",
      "json",
      "--files",
      "src/a.ts",
      "--files",
      "src/b.ts",
    ]);
    expect(spaced.code).toBe(1);
    expect(spaced.stdout).toBe(repeated.stdout);
  });

  it("checks the other languages of a catalog namespace among the files", async () => {
    // `extra` is missing in th: reported in the th file, though only the en file changed.
    const result = await run(files(), [
      "check",
      "--format",
      "json",
      "--files",
      "locales/en/home.ts",
    ]);
    const found = diagnosticsOf(result.stdout);
    expect(found.map((d) => `${d.rule}:${d.file}`)).toContain("missing-key:locales/th/home.ts");
    // The auth namespace was not named: its `stale` extra key is not reported.
    expect(found.some((d) => d.file?.includes("auth") === true)).toBe(false);
  });

  it("reports the catalogs a source file reads: a key it stopped reading is unused", async () => {
    const sources = files({
      "src/a.ts": 't("home.title"); t("home.hello", { name: 1 }); t("auth.login");',
    });
    const result = await run(sources, ["check", "--format", "json", "--files", "src/a.ts"]);
    const unused = diagnosticsOf(result.stdout).filter((d) => d.rule === "unused-key");
    expect(unused.map((d) => d.file)).toEqual(["locales/en/home.ts"]);
    expect(result.code).toBe(1);
  });

  it("reports the sources that read a changed catalog: a removed key is undefined there", async () => {
    const result = await run(files(), [
      "check",
      "--format",
      "json",
      "--files",
      "locales/en/home.ts",
    ]);
    const found = diagnosticsOf(result.stdout).map((d) => `${d.rule}:${d.file}`);
    expect(found).toContain("undefined-key:src/b.ts");
  });

  it("treats a deleted catalog as a catalog: its other languages are checked", async () => {
    const sources = files({}, ["locales/en/auth.ts"]);
    const result = await run(sources, [
      "check",
      "--format",
      "json",
      "--files",
      "locales/en/auth.ts",
    ]);
    expect(result.stderr).not.toContain("matches no file");
    expect(diagnosticsOf(result.stdout).some((d) => d.file === "locales/th/auth.ts")).toBe(true);
  });

  it("warns about a path that matches nothing, or lies outside the project", async () => {
    const result = await run(files(), [
      "check",
      "--files",
      "docs/typo.md",
      "../elsewhere.ts",
      "src/a.ts",
    ]);
    expect(result.stderr).toContain("--files: docs/typo.md matches no file or catalog");
    expect(result.stderr).toContain("--files: ../elsewhere.ts is outside the project");
  });

  it("checks a directory's files", async () => {
    const result = await run(files(), ["check", "--format", "json", "--files", "src"]);
    expect(diagnosticsOf(result.stdout).map((d) => d.file)).toContain("src/b.ts");
  });

  it("in a workspace, expands a catalog to its other languages and readers too", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n',
      ...workspacePackage("web"),
      ...workspacePackage("admin"),
    });
    const result = await run(sources, [
      "check",
      "--workspace",
      "--format",
      "json",
      "--files",
      "apps/web/locales/en/home.ts",
    ]);
    const found = diagnosticsOf(result.stdout).map((d) => `${d.rule}:${d.file}`);
    expect(found).toContain("missing-key:apps/web/locales/th/home.ts");
    expect(found).toContain("undefined-key:apps/web/src/a.ts");
    expect(found.some((entry) => entry.includes("apps/admin"))).toBe(false);
  });

  it("writes an empty report file empty, not a lone newline", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      ".typedintlrc.json": JSON.stringify({
        locales: ["en"],
        catalogs: "locales/{locale}.ts",
        include: ["src/**/*.ts"],
        workers: false,
      }),
      "locales/en.ts": catalogModule({ hi: "Hi" }),
      "src/a.ts": 't("hi");',
    });
    const result = await run(sources, ["check", "--format", "github", "--report-file", "out.txt"]);
    expect(result.code).toBe(0);
    expect(await sources.readFile("out.txt")).toBe("");
  });

  it("reports a source that no longer reads any key, so unused keys show", async () => {
    // a.ts used to read the home keys; now it reads none: every catalog its project loads is checked.
    const sources = files({ "src/a.ts": "export const x = 1;" });
    const result = await run(sources, ["check", "--format", "json", "--files", "src/a.ts"]);
    const unused = diagnosticsOf(result.stdout).filter((d) => d.rule === "unused-key");
    expect(unused.map((d) => d.file)).toContain("locales/en/home.ts");
    expect(result.stderr).not.toContain("matches no file");
  });

  it("shares catalogs across packages: a changed catalog reaches the readers in the package that loads it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-shared-"));
    try {
      const write = async (file: string, content: string): Promise<void> => {
        await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
        await writeFile(path.join(dir, file), content);
      };
      await write("package.json", "{}");
      await write("pnpm-workspace.yaml", 'packages:\n  - "apps/*"\n');
      await write("apps/web/package.json", "{}");
      await write("apps/web/.typedintlrc.json", packageConfig("locales/{locale}/{namespace}.ts"));
      await write("apps/web/locales/en/home.ts", catalogModule({ title: "Home" }));
      await write("apps/web/locales/th/home.ts", catalogModule({ title: "หน้าแรก" }));
      await write("apps/web/src/a.ts", 't("home.title");');
      await write("apps/admin/package.json", "{}");
      await write(
        "apps/admin/.typedintlrc.json",
        packageConfig("../web/locales/{locale}/{namespace}.ts"),
      );
      await write("apps/admin/src/a.ts", 't("home.title"); t("home.gone");');
      const base = [
        "check",
        "--workspace",
        "--cwd",
        dir,
        "--allow-outside-root",
        "--format",
        "json",
      ];
      const whole = await runOnDisk(base);
      expect(diagnosticsOf(whole.stdout).map((d) => `${d.rule}:${d.file}`)).toContain(
        "undefined-key:apps/admin/src/a.ts",
      );
      expect(whole.code).toBe(1);
      const named = await runOnDisk([...base, "--files", "apps/web/locales/en/home.ts"]);
      expect(diagnosticsOf(named.stdout).map((d) => `${d.rule}:${d.file}`)).toContain(
        "undefined-key:apps/admin/src/a.ts",
      );
      expect(named.code).toBe(1);
      // The reverse: a source of the package that loads the shared catalogs is checked with them.
      const source = await runOnDisk([...base, "--files", "apps/admin/src/a.ts"]);
      expect(source.code).toBe(1);
      // The packages' own verdicts agree with the whole's.
      const summary = zod
        .object({
          passed: zod.boolean(),
          packages: zod.array(zod.object({ passed: zod.boolean() })),
        })
        .parse(JSON.parse(named.stdout));
      expect(summary.passed).toBe(summary.packages.every((pkg) => pkg.passed));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("without the flag, extra paths are still refused", async () => {
    const result = await run(files(), ["check", "extra"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Unexpected argument "extra"');
  });
});

describe("check --catalogs-only", () => {
  it("scans no source and keeps the catalog rules", async () => {
    const full = await run(files(), ["check", "--format", "json"]);
    const catalogsOnly = await run(files(), ["check", "--format", "json", "--catalogs-only"]);
    expect(rulesOf(full.stdout)).toContain("undefined-key");
    expect(rulesOf(catalogsOnly.stdout)).not.toContain("undefined-key");
    expect(rulesOf(catalogsOnly.stdout)).toContain("missing-key");
    expect(JSON.parse(catalogsOnly.stdout)).toMatchObject({ stats: { filesScanned: 0 } });
  });

  it("does not fail for want of source files, and strict does not bring the source rules back", async () => {
    const result = await run(
      files({ "src/a.ts": "export const x = 1;", "src/b.ts": "<p>Hardcoded text here</p>" }),
      ["check", "--catalogs-only", "--strict", "--format", "json"],
    );
    const rules = rulesOf(result.stdout);
    expect(rules).not.toContain("hardcoded-text");
    expect(rules).not.toContain("no-files");
    expect(result.stderr).not.toContain("No source files");
  });
});

describe("check --report-file", () => {
  it("writes the report as printed, on a failing run and on a passing one", async () => {
    const failing = files();
    const failed = await run(failing, ["check", "--report-file", "out/report.txt"]);
    expect(failed.code).toBe(1);
    const written = await failing.readFile("out/report.txt");
    expect(written).toContain("src/b.ts");
    expect(written.trimEnd()).toBe(failed.stdout.trimEnd());
    // eslint-disable-next-line no-control-regex
    expect(written).not.toMatch(/\u001B\[/u);

    const passing = files({
      "src/b.ts": "export const x = 1;",
      "locales/en/home.ts": catalogModule({ title: "Home", hello: "Hi {name}", extra: "E" }),
      "locales/th/home.ts": catalogModule({ title: "ห", hello: "ส {name}", extra: "E" }),
      "locales/th/auth.ts": catalogModule({ login: "เข้า" }),
    });
    const passed = await run(passing, [
      "check",
      "--format",
      "json",
      "--report-file",
      "report.json",
    ]);
    expect(passed.code).toBe(0);
    expect(JSON.parse(await passing.readFile("report.json"))).toMatchObject({ passed: true });
  });
});

describe("check --print-inputs", () => {
  it("keeps a base config from node_modules, and lists the workspace root's manifests", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-inputs-nm-"));
    try {
      await writeFile(path.join(dir, "package.json"), "{}");
      await writeFile(path.join(dir, "pnpm-workspace.yaml"), 'packages:\n  - "apps/*"\n');
      await mkdir(path.join(dir, "node_modules", "@acme", "i18n"), { recursive: true });
      await writeFile(
        path.join(dir, "node_modules", "@acme", "i18n", "typedintl.json"),
        JSON.stringify({ locales: ["en"] }),
      );
      await mkdir(path.join(dir, "apps", "web"), { recursive: true });
      await writeFile(path.join(dir, "apps", "web", "package.json"), "{}");
      await writeFile(
        path.join(dir, "apps", "web", "typedintl.config.json"),
        JSON.stringify({ extends: "../../node_modules/@acme/i18n/typedintl.json", catalogs: [] }),
      );
      const sources = createDiskSourceProvider(path.join(dir, "apps", "web"), {
        allowOutsideRoot: true,
      });
      const lines = (await run(sources, ["check", "--print-inputs"])).stdout.split("\n");
      expect(lines).toContain("../../node_modules/@acme/i18n/typedintl.json");
      // No exclusion drops it again.
      expect(lines.filter((line) => line.startsWith("!") && line.includes("node_modules"))).toEqual(
        [],
      );
      expect(lines).toEqual(
        expect.arrayContaining(["../../package.json", "../../pnpm-workspace.yaml", "package.json"]),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("prints the entries of a turbo task's inputs, and refuses another runner", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-inputs-tr-"));
    try {
      await writeFile(path.join(dir, "package.json"), "{}");
      await writeFile(
        path.join(dir, "pnpm-workspace.yaml"),
        'packages:\n  - "apps/*"\n  - "packages/*"\n',
      );
      await mkdir(path.join(dir, "apps", "web"), { recursive: true });
      await mkdir(path.join(dir, "packages", "ui"), { recursive: true });
      await writeFile(
        path.join(dir, "apps", "web", "package.json"),
        JSON.stringify({ name: "web", dependencies: { "@acme/ui": "workspace:*" } }),
      );
      await writeFile(
        path.join(dir, "apps", "web", ".typedintlrc.json"),
        JSON.stringify({ catalogs: [] }),
      );
      await writeFile(
        path.join(dir, "packages", "ui", "package.json"),
        JSON.stringify({ name: "@acme/ui" }),
      );
      await writeFile(
        path.join(dir, "packages", "ui", ".typedintlrc.json"),
        JSON.stringify({ catalogs: ["locales/**/*.ts"], include: ["src/**/*.tsx"] }),
      );
      const sources = createDiskSourceProvider(path.join(dir, "apps", "web"));
      const TaskInputs = zod.array(zod.string());
      const turbo = TaskInputs.parse(
        JSON.parse((await run(sources, ["check", "--print-inputs=turbo"])).stdout),
      );
      // A turbo.json task: `{ "tasks": { "intl": { "inputs": [...] } } }`. Package-relative inside,
      // anchored at the root outside; never a `../` path, which turbo cannot take.
      expect(turbo).toEqual(
        expect.arrayContaining([
          ".typedintlrc.json",
          "$TURBO_ROOT$/package.json",
          "$TURBO_ROOT$/pnpm-workspace.yaml",
          "$TURBO_ROOT$/packages/ui/locales/**/*.ts",
          "$TURBO_ROOT$/packages/ui/src/**/*.tsx",
        ]),
      );
      expect(turbo.some((entry) => entry.startsWith("../") || entry.startsWith("!../"))).toBe(
        false,
      );
      // `=nx` is gone: its `{projectRoot}` paths had no user.
      const nx = await run(sources, ["check", "--print-inputs=nx"]);
      expect(nx.code).toBe(2);
      expect(nx.stderr).toContain("Expected: turbo.");
      expect((await run(sources, ["check", "--print-inputs=bazel"])).code).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists the files a registry, the rules module and the tsconfig chain bring in", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-inputs-deps-"));
    try {
      await mkdir(path.join(dir, "apps", "web", "rules"), { recursive: true });
      await mkdir(path.join(dir, "apps", "web", "errors"), { recursive: true });
      await mkdir(path.join(dir, "apps", "web", "tsconfigs", "lib"), { recursive: true });
      const web = (file: string): string => path.join(dir, "apps", "web", file);
      await writeFile(path.join(dir, "package.json"), "{}");
      await writeFile(path.join(dir, "pnpm-workspace.yaml"), 'packages:\n  - "apps/*"\n');
      await writeFile(path.join(dir, "tsconfig.base.json"), "{}");
      await writeFile(web("package.json"), "{}");
      await writeFile(
        web("typedintl.config.json"),
        JSON.stringify({
          catalogs: [],
          customRules: "./rules/custom.mjs",
          errors: { registry: "./errors/api.ts", namespace: "errors" },
        }),
      );
      await writeFile(web("errors/shared.ts"), "export const shared = {};");
      await writeFile(
        web("errors/api.ts"),
        'import { shared } from "./shared.js";\nexport const api = { extends: [shared] };',
      );
      await writeFile(web("rules/helper.mjs"), "export const helper = 1;");
      await writeFile(
        web("rules/custom.mjs"),
        'import { helper } from "./helper.mjs";\nexport default [helper];',
      );
      await writeFile(
        web("tsconfig.json"),
        '{ // a comment\n "extends": "../../tsconfig.base.json", "references": [{ "path": "./tsconfigs/lib" }] }',
      );
      await writeFile(web("tsconfigs/lib/tsconfig.json"), '{ "extends": "../../tsconfig.json" }');
      const sources = createDiskSourceProvider(web(""), { allowOutsideRoot: true });
      const lines = (await run(sources, ["check", "--print-inputs"])).stdout.split("\n");
      expect(lines).toEqual(
        expect.arrayContaining([
          "errors/api.ts",
          "errors/shared.ts",
          "rules/custom.mjs",
          "rules/helper.mjs",
          "tsconfig.json",
          "tsconfigs/lib/tsconfig.json",
          "../../tsconfig.base.json",
        ]),
      );
      // The path is as written, never `./rules/custom.mjs`.
      expect(lines.some((line) => line.startsWith("./"))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists the workspace package a registry extends, by its package name", async () => {
    const example = path.resolve(import.meta.dirname, "../../../../examples/react-vite");
    const sources = createDiskSourceProvider(example, { allowOutsideRoot: true });
    const lines = (await run(sources, ["check", "--print-inputs"])).stdout.split("\n");
    expect(lines).toEqual(
      expect.arrayContaining(["src/i18n/app-errors.ts", "../api-contract/src/errors.ts"]),
    );
    // An installed package is not an input.
    expect(lines.some((line) => !line.startsWith("!") && line.includes("node_modules"))).toBe(
      false,
    );
  });

  it("keeps the node_modules exclusion when the tsconfig extends an installed package", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-inputs-ext-"));
    try {
      await mkdir(path.join(dir, "node_modules", "@tsconfig", "strictest"), { recursive: true });
      await writeFile(
        path.join(dir, "node_modules", "@tsconfig", "strictest", "tsconfig.json"),
        "{}",
      );
      await writeFile(
        path.join(dir, "tsconfig.json"),
        JSON.stringify({ extends: "@tsconfig/strictest/tsconfig.json", include: ["src"] }),
      );
      await writeFile(path.join(dir, "package.json"), "{}");
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ locales: ["en"], catalogs: "locales/{locale}.ts" }),
      );
      const sources = createDiskSourceProvider(dir, { allowOutsideRoot: true });
      const lines = (await run(sources, ["check", "--print-inputs"])).stdout.split("\n");
      expect(lines).toContain("!**/node_modules/**");
      expect(lines.some((line) => !line.startsWith("!") && line.includes("node_modules"))).toBe(
        false,
      );
      expect(lines).toContain("tsconfig.json");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists the tsconfig above the project, and the files it extends", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-inputs-up-"));
    try {
      await mkdir(path.join(dir, "apps", "web"), { recursive: true });
      await writeFile(path.join(dir, "tsconfig.json"), '{ "extends": "./base.json" }');
      await writeFile(path.join(dir, "base.json"), "{}");
      await writeFile(path.join(dir, "apps", "web", "package.json"), "{}");
      await writeFile(
        path.join(dir, "apps", "web", "typedintl.config.json"),
        JSON.stringify({ catalogs: [] }),
      );
      const sources = createDiskSourceProvider(path.join(dir, "apps", "web"), {
        allowOutsideRoot: true,
      });
      const lines = (await run(sources, ["check", "--print-inputs"])).stdout.split("\n");
      expect(lines).toEqual(expect.arrayContaining(["../../tsconfig.json", "../../base.json"]));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists the customRules module, the tsconfig files and the declaration files", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      "typedintl.config.json": JSON.stringify({
        catalogs: "locales/{locale}.ts",
        locales: ["en"],
        customRules: "rules/custom.mjs",
      }),
      "locales/en.ts": catalogModule({}),
    });
    const lines = (await run(sources, ["check", "--print-inputs"])).stdout.split("\n");
    expect(lines).toEqual(
      expect.arrayContaining(["rules/custom.mjs", "tsconfig.json", "jsconfig.json", "**/*.d.ts"]),
    );
    // Declaration files are read, so the default exclusion of them is not printed.
    expect(lines).not.toContain("!**/*.d.ts");
    const off = createMemorySourceProvider({
      "package.json": "{}",
      "typedintl.config.json": JSON.stringify({
        catalogs: "locales/{locale}.ts",
        locales: ["en"],
        keyTypes: false,
      }),
      "locales/en.ts": catalogModule({}),
    });
    const quiet = (await run(off, ["check", "--print-inputs"])).stdout.split("\n");
    expect(quiet).not.toContain("tsconfig.json");
    expect(quiet).toContain("!**/*.d.ts");
  });

  it("lists the config and what it extends, the catalogs, the sources and the exclusions", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      "base.json": JSON.stringify({ include: ["lib/**/*.ts"] }),
      "typedintl.config.json": JSON.stringify({
        extends: "./base.json",
        catalogs: "locales/{locale}.ts",
        locales: ["en"],
        errors: { registry: "errors.registry.json" },
      }),
      "locales/en.ts": catalogModule({}),
    });
    const result = await run(sources, ["check", "--print-inputs"]);
    expect(result.code).toBe(0);
    const lines = result.stdout.split("\n");
    expect(lines).toEqual(
      expect.arrayContaining([
        "typedintl.config.json",
        "base.json",
        "package.json",
        "locales/{locale}.ts".replace("{locale}", "*"),
        "lib/**/*.ts",
        "errors.registry.json",
        "!**/node_modules/**",
      ]),
    );
    // Positive globs first, the exclusions last.
    expect(lines.findIndex((line) => line.startsWith("!"))).toBeGreaterThan(
      lines.indexOf("lib/**/*.ts"),
    );
    expect((await run(sources, ["check", "--print-inputs", "--format", "json"])).stdout).toBe(
      JSON.stringify(lines, null, 2),
    );
    expect((await run(sources, ["check", "--print-inputs", "--format", "sarif"])).code).toBe(2);
  });

  it("lists every package's inputs, from the workspace root", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n',
      "apps/web/package.json": "{}",
      "apps/web/.typedintlrc.json": JSON.stringify({
        include: ["src/**/*.tsx"],
        catalogs: ["i18n/*.ts"],
      }),
    });
    const result = await run(sources, ["check", "--workspace", "--print-inputs"]);
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining([
        "pnpm-workspace.yaml",
        "package.json",
        "apps/web/.typedintlrc.json",
        "apps/web/src/**/*.tsx",
        "apps/web/i18n/*.ts",
        "!apps/web/**/node_modules/**",
      ]),
    );
  });

  it("adds the workspace packages a project depends on, relative to it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-inputs-"));
    try {
      await writeFile(
        path.join(dir, "pnpm-workspace.yaml"),
        'packages:\n  - "apps/*"\n  - "packages/*"\n',
      );
      await mkdir(path.join(dir, "apps", "web"), { recursive: true });
      await mkdir(path.join(dir, "packages", "ui", "locales"), { recursive: true });
      await mkdir(path.join(dir, "packages", "other"), { recursive: true });
      await writeFile(
        path.join(dir, "apps", "web", "package.json"),
        JSON.stringify({ name: "web", dependencies: { "@acme/ui": "workspace:*" } }),
      );
      await writeFile(
        path.join(dir, "apps", "web", ".typedintlrc.json"),
        JSON.stringify({ catalogs: [] }),
      );
      await writeFile(
        path.join(dir, "packages", "ui", "package.json"),
        JSON.stringify({ name: "@acme/ui" }),
      );
      await writeFile(
        path.join(dir, "packages", "ui", ".typedintlrc.json"),
        JSON.stringify({ catalogs: ["locales/**/*.ts"], include: ["src/**/*.tsx"] }),
      );
      await writeFile(
        path.join(dir, "packages", "other", "package.json"),
        JSON.stringify({ name: "other" }),
      );
      await writeFile(path.join(dir, "packages", "other", ".typedintlrc.json"), "{}");
      const sources = createDiskSourceProvider(path.join(dir, "apps", "web"));
      const result = await run(sources, ["check", "--print-inputs"]);
      const lines = result.stdout.split("\n");
      expect(lines).toContain("../../packages/ui/locales/**/*.ts");
      expect(lines).toContain("../../packages/ui/src/**/*.tsx");
      expect(lines.some((line) => line.includes("packages/other"))).toBe(false);
      expect(await readFile(path.join(dir, "apps", "web", ".typedintlrc.json"), "utf8")).toContain(
        "catalogs",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

const project = (): SourceProvider =>
  files({
    "locales/en/home.ts": catalogModule({
      title: "Home",
      hello: "Hi {name}",
      items: "{count, plural, one {# item} other {# items}} for {who}",
      rich: "Read <b>this</b>",
    }),
    "locales/th/home.ts": catalogModule({ title: "หน้าแรก", hello: "สวัสดี {name}" }),
  });

describe("explain", () => {
  it("dumps the params of every key as JSON", async () => {
    const result = await run(project(), ["explain"]);
    expect(result.code).toBe(0);
    const dump = DumpJson.parse(JSON.parse(result.stdout));
    expect(dump.defaultLocale).toBe("en");
    expect(dump.locales).toEqual(["en", "th"]);
    expect(dump.keys["home.items"]).toEqual({ params: ["count", "who"], tags: [] });
    expect(dump.keys["home.rich"]).toEqual({ params: [], tags: ["b"] });
    expect(dump.keys["home.title"]).toEqual({ params: [], tags: [] });
    expect(Object.keys(dump.keys)).toEqual(Object.keys(dump.keys).toSorted());
  });

  it("reads simple and i18next messages as check does", async () => {
    const sources = createMemorySourceProvider({
      "package.json": "{}",
      ".typedintlrc.json": JSON.stringify({
        syntax: "i18next",
        locales: ["en"],
        catalogs: "locales/{locale}.ts",
        workers: false,
      }),
      "locales/en.ts": catalogModule({ hi: "Hi {{name}}" }),
    });
    const dump = DumpJson.parse(JSON.parse((await run(sources, ["explain"])).stdout));
    expect(dump.keys["hi"]).toEqual({ params: ["name"], tags: [] });
  });

  it("takes no key", async () => {
    expect((await run(project(), ["explain", "home.hello"])).code).toBe(2);
  });
});
