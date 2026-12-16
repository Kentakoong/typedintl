import { describe, expect, it } from "vitest";
import {
  checkWorkspace,
  findWorkspacePackages,
  parseWorkspaceYaml,
} from "../../src/check/workspace.js";
import { runCli, type CliIo } from "../../src/cli.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { SourceProvider } from "../../src/types.js";

const CONFIG = JSON.stringify({ defaultLocale: "en", include: ["src/**/*.ts"] });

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
    [`${dir}/locales/en.json`]: JSON.stringify(en),
    [`${dir}/locales/th.json`]: JSON.stringify(th),
    [`${dir}/src/app.ts`]: used.map((key) => `t("${key}");`).join("\n"),
  };
}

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
  [`${dir}/locales/en.json`]: JSON.stringify({ x: "X" }),
});

describe("parseWorkspaceYaml", () => {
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
    expect(found).toContain("missing-key:extra:apps/auth/locales/th.json");
    expect(found).toContain("unused-key:extra:apps/auth/locales/en.json");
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
  it("combines more diagnostics than a spread call takes as arguments", async () => {
    const en: Record<string, string> = {};
    for (let index = 0; index < 70_000; index++) en[`k${index}`] = "v";
    const sources = createMemorySourceProvider({
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "apps/a/package.json": "{}",
      "apps/a/typedintl.config.json": JSON.stringify({
        locales: ["en", "de", "fr"],
        catalogs: "locales/{locale}.json",
        rules: { "unused-key": "off", "no-files": "off" },
      }),
      "apps/a/locales/en.json": JSON.stringify(en),
      "apps/a/locales/de.json": "{}",
      "apps/a/locales/fr.json": "{}",
    });
    const result = await checkWorkspace(sources);
    expect(result.diagnostics).toHaveLength(140_000);
    expect(result.diagnostics[0]?.file).toMatch(/^apps\/a\/locales\//u);
  });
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
    expect(stdout.join("\n")).toContain("file=apps/b/locales/en.json");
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
