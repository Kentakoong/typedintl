import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { loadRegistryFile } from "../../src/codegen/generate.js";
import { loadCliConfig } from "../../src/project/config.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";

const OUTSIDE_MODULE = `globalThis.__typedintlOutsideRan = true;
export const apiErrors = { name: "x", version: "1.0.0", domains: [], codes: {} };
export default { locales: ["en"] };
`;

const ran = (): unknown => Reflect.get(globalThis, "__typedintlOutsideRan");

describe("modules referenced by the config stay inside the project root", () => {
  let dir = "";
  let project = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "typedintl-root-"));
    project = path.join(dir, "project");
    await mkdir(project);
    await writeFile(path.join(dir, "outside.mjs"), OUTSIDE_MODULE);
    Reflect.deleteProperty(globalThis, "__typedintlOutsideRan");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    Reflect.deleteProperty(globalThis, "__typedintlOutsideRan");
  });

  it("rejects a registry module outside the root without importing it", async () => {
    const sources = createDiskSourceProvider(project);
    await expect(loadRegistryFile(sources, "../outside.mjs")).rejects.toThrow(
      /outside the project root.*--allow-outside-root/su,
    );
    expect(ran()).toBeUndefined();
  });

  it("rejects a symlink inside the root that resolves outside it", async () => {
    await symlink(path.join(dir, "outside.mjs"), path.join(project, "link.mjs"));
    const sources = createDiskSourceProvider(project);
    await expect(loadRegistryFile(sources, "link.mjs")).rejects.toThrow(
      /outside the project root/u,
    );
    expect(ran()).toBeUndefined();
  });

  it("rejects a JSON registry outside the root", async () => {
    await writeFile(path.join(dir, "registry.json"), "{}");
    const sources = createDiskSourceProvider(project);
    await expect(loadRegistryFile(sources, "../registry.json")).rejects.toThrow(
      /outside the project root/u,
    );
  });

  it("rejects a config module outside the root", async () => {
    const sources = createDiskSourceProvider(project);
    await expect(loadCliConfig(sources, "../outside.mjs")).rejects.toThrow(
      /outside the project root/u,
    );
    expect(ran()).toBeUndefined();
  });

  it("loads them with allowOutsideRoot (--allow-outside-root)", async () => {
    const sources = createDiskSourceProvider(project, { allowOutsideRoot: true });
    await expect(loadRegistryFile(sources, "../outside.mjs")).resolves.toMatchObject({
      name: "x",
    });
    expect(ran()).toBe(true);
  });

  it("accepts --allow-outside-root on any command", async () => {
    const errors: string[] = [];
    const io = { stdout: () => undefined, stderr: (line: string) => errors.push(line) };
    const args = ["gen", "errors", "--lang", "json", "--registry", "../outside.mjs"];
    expect(await runCli([...args, "--cwd", project], io)).toBe(2);
    expect(errors.join("\n")).toContain("--allow-outside-root");
    expect(ran()).toBeUndefined();
    expect(await runCli([...args, "--cwd", project, "--allow-outside-root"], io)).toBe(0);
    expect(ran()).toBe(true);
  });
});

/** A catalog-only package (no source files needed) at `pkgDir`. */
const pkgFiles = async (pkgDir: string): Promise<void> => {
  await mkdir(path.join(pkgDir, "locales"), { recursive: true });
  await writeFile(path.join(pkgDir, "package.json"), "{}");
  await writeFile(
    path.join(pkgDir, ".typedintlrc.json"),
    JSON.stringify({ rules: { "no-files": "off", "unused-key": "off" } }),
  );
  await writeFile(path.join(pkgDir, "locales", "en.json"), "{}");
};

describe("inside a workspace, the boundary is the workspace root", () => {
  let dir = "";
  let workspace = "";
  let app = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "typedintl-workspace-"));
    workspace = path.join(dir, "repo");
    app = path.join(workspace, "apps", "web");
    await mkdir(app, { recursive: true });
    await mkdir(path.join(workspace, "contract"));
    await writeFile(path.join(workspace, "contract", "errors.mjs"), OUTSIDE_MODULE);
    await writeFile(path.join(dir, "outside.mjs"), OUTSIDE_MODULE);
    Reflect.deleteProperty(globalThis, "__typedintlOutsideRan");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    Reflect.deleteProperty(globalThis, "__typedintlOutsideRan");
  });

  it.each([
    ["pnpm-workspace.yaml", "pnpm-workspace.yaml", "packages:\n  - apps/*\n"],
    ["package.json workspaces", "package.json", '{ "workspaces": ["apps/*"] }'],
    [".git", ".git", "gitdir: elsewhere\n"],
  ])("allows a sibling package of a %s workspace", async (_label, marker, content) => {
    await writeFile(path.join(workspace, marker), content);
    const sources = createDiskSourceProvider(app);
    await expect(loadRegistryFile(sources, "../../contract/errors.mjs")).resolves.toMatchObject({
      name: "x",
    });
  });

  it("refuses files outside the workspace and symlinks escaping it", async () => {
    await writeFile(path.join(workspace, "pnpm-workspace.yaml"), "packages: []\n");
    await symlink(path.join(dir, "outside.mjs"), path.join(workspace, "contract", "link.mjs"));
    const sources = createDiskSourceProvider(app);
    await expect(loadRegistryFile(sources, "../../../outside.mjs")).rejects.toThrow(
      /outside the workspace root/u,
    );
    await expect(loadRegistryFile(sources, "../../contract/link.mjs")).rejects.toThrow(
      /outside the workspace root/u,
    );
    expect(ran()).toBeUndefined();
  });

  it.skipIf(process.platform === "win32")(
    "keeps the checkout as the boundary when the project directory is a symlink to elsewhere",
    async () => {
      // apps/web -> <dir>/elsewhere/web, whose parent is a workspace of its own.
      await writeFile(path.join(workspace, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
      const elsewhere = path.join(dir, "elsewhere");
      await mkdir(path.join(elsewhere, "web"), { recursive: true });
      await writeFile(path.join(elsewhere, ".git"), "gitdir: x\n");
      await writeFile(path.join(elsewhere, "web", "errors.mjs"), OUTSIDE_MODULE);
      const linked = path.join(workspace, "apps", "linked");
      await symlink(path.join(elsewhere, "web"), linked, "dir");
      const sources = createDiskSourceProvider(linked);
      await expect(loadRegistryFile(sources, "errors.mjs")).rejects.toThrow(
        /outside the workspace root/u,
      );
      expect(ran()).toBeUndefined();
    },
  );

  it.skipIf(process.platform === "win32")(
    "check --workspace leaves out packages whose real path is outside the workspace",
    async () => {
      await writeFile(
        path.join(workspace, "pnpm-workspace.yaml"),
        "packages:\n  - apps/*\n  - ../outside/*\n",
      );
      await pkgFiles(app);
      await pkgFiles(path.join(dir, "outside", "pkg"));
      const { findWorkspacePackages } = await import("../../src/check/workspace.js");
      expect(await findWorkspacePackages(createDiskSourceProvider(workspace))).toEqual([
        "apps/web",
      ]);
      expect(
        await findWorkspacePackages(
          createDiskSourceProvider(workspace, { allowOutsideRoot: true }),
        ),
      ).toEqual(["../outside/pkg", "apps/web"]);
    },
  );

  it("does not count a package.json without workspaces", async () => {
    await writeFile(path.join(workspace, "package.json"), '{ "name": "repo" }');
    const sources = createDiskSourceProvider(app);
    await expect(loadRegistryFile(sources, "../../contract/errors.mjs")).rejects.toThrow(
      /outside the project root/u,
    );
  });
});

// Inside vitest, `import()` goes through Vite, which resolves extensionless imports; the built CLI
// runs on plain Node's type stripping, which does not. Needs `pnpm build` first.
const bin = path.join(import.meta.dirname, "../../dist/bin.js");
describe.skipIf(!existsSync(bin))("TypeScript registries under plain Node (built CLI)", () => {
  it("explains type-stripping limits when the registry imports without an extension", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-registry-bin-"));
    try {
      await writeFile(path.join(dir, "codes.ts"), "export const codes = {};\n");
      await writeFile(
        path.join(dir, "errors.ts"),
        'import { codes } from "./codes";\nexport const apiErrors = { name: "x", codes };\n',
      );
      const args = ["gen", "errors", "--lang", "json", "--registry", "errors.ts", "--cwd", dir];
      const { stderr } = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });
      expect(stderr).toMatch(/with their extension \(\.\/codes\.ts.*\.json registry/su);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("listing ../ globs", () => {
  it("lists files above the root after a walk of the root itself", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-up-"));
    try {
      await mkdir(path.join(dir, "app/src"), { recursive: true });
      await mkdir(path.join(dir, "shared"), { recursive: true });
      await writeFile(path.join(dir, "app/src/a.ts"), "");
      await writeFile(path.join(dir, "shared/b.ts"), "");
      const sources = createDiskSourceProvider(path.join(dir, "app"));
      expect(await sources.listFiles(["*.json"])).toEqual([]); // caches the root walk
      expect(await sources.listFiles(["src/*.ts", "../shared/*.ts"])).toEqual([
        "../shared/b.ts",
        "src/a.ts",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
