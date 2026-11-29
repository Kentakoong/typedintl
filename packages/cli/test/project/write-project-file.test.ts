import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { pullContract } from "../../src/contract/vendor.js";
import { writeProjectFile } from "../../src/project/project-path.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";

const REGISTRY = JSON.stringify({
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth"],
  codes: { "auth.email_taken": { status: 409, params: { email: { type: "string" } } } },
});

describe("writes stay inside the workspace and never follow symlinks", () => {
  let dir = "";
  let project = "";
  let outside = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "typedintl-write-"));
    project = path.join(dir, "project");
    outside = path.join(dir, "outside");
    await mkdir(project);
    await mkdir(outside);
    await writeFile(path.join(project, "package.json"), JSON.stringify({ workspaces: [] }));
    await writeFile(path.join(project, "src.json"), REGISTRY);
    await writeFile(path.join(outside, "precious.txt"), "PRECIOUS");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const precious = () => readFile(path.join(outside, "precious.txt"), "utf8");
  const outsideFiles = () => readdir(outside);
  const link = async (target: string, at: string) => {
    await mkdir(path.dirname(path.join(project, at)), { recursive: true });
    await symlink(target, path.join(project, at));
  };
  const pull = (options: Parameters<typeof pullContract>[1]) =>
    pullContract(createDiskSourceProvider(project), { from: "src.json", ...options });

  it("refuses a Go runtime file that is a symlink, before writing anything", async () => {
    await link(path.join(outside, "precious.txt"), "pkg/problem.go");
    await expect(
      pull({ gen: [{ lang: "go", file: "pkg/errors_gen.go", package: "apierrors" }] }),
    ).rejects.toThrow(/pkg\/problem\.go.*symlink/u);
    expect(await precious()).toBe("PRECIOUS");
    await expect(lstat(path.join(project, "errors.registry.json"))).rejects.toThrow(/ENOENT/u);
  });

  it("refuses problem_strict.go as a symlink", async () => {
    await link(path.join(outside, "precious.txt"), "pkg/problem_strict.go");
    await expect(pull({ gen: [{ lang: "go", file: "pkg/errors_gen.go" }] })).rejects.toThrow(
      /symlink/u,
    );
    expect(await precious()).toBe("PRECIOUS");
  });

  it("refuses a dangling symlink whose target would be created outside", async () => {
    await link(path.join(outside, "new.json"), "dangle.json");
    await expect(pull({ out: "dangle.json" })).rejects.toThrow(/outside|symlink/u);
    expect(await outsideFiles()).toEqual(["precious.txt"]);
  });

  it("refuses a --lock that is a symlink", async () => {
    await link(path.join(outside, "precious.txt"), "evil.lock.json");
    await expect(pull({ lock: "evil.lock.json" })).rejects.toThrow(/symlink|outside/u);
    expect(await precious()).toBe("PRECIOUS");
  });

  it("refuses a --gen target that is a symlink", async () => {
    await link(path.join(outside, "precious.txt"), "gen/errors.py");
    await expect(pull({ gen: [{ lang: "py", file: "gen/errors.py" }] })).rejects.toThrow(
      /symlink|outside/u,
    );
    expect(await precious()).toBe("PRECIOUS");
  });

  it("refuses a symlink even when it points inside the project", async () => {
    await writeFile(path.join(project, "real.json"), "{}");
    await link(path.join(project, "real.json"), "alias.json");
    await expect(pull({ out: "alias.json" })).rejects.toThrow(/symlink/u);
    expect(await readFile(path.join(project, "real.json"), "utf8")).toBe("{}");
  });

  it("refuses a symlinked parent directory that resolves outside", async () => {
    await link(outside, "vendor");
    await expect(pull({ out: "vendor/errors.registry.json" })).rejects.toThrow(/outside/u);
    await expect(pull({ out: "vendor/new/errors.registry.json" })).rejects.toThrow(/outside/u);
    expect(await outsideFiles()).toEqual(["precious.txt"]);
  });

  it("gen errors --out and every disk write go through the same check", async () => {
    await link(path.join(outside, "precious.txt"), "errors.ts");
    const stderr: string[] = [];
    const code = await runCli(
      ["gen", "errors", "--registry", "src.json", "--lang", "ts", "--out", "errors.ts"],
      {
        stdout: () => undefined,
        stderr: (message) => {
          stderr.push(message);
        },
        createProvider: (root) => createDiskSourceProvider(root ?? project),
      },
    );
    expect(code).not.toBe(0);
    expect(stderr.join("\n")).toMatch(/symlink|outside/u);
    expect(await precious()).toBe("PRECIOUS");
    const sources = createDiskSourceProvider(project);
    await expect(sources.writeFile("errors.ts", "x")).rejects.toThrow(/symlink/u);
    await expect(sources.writeFile("../outside/new.txt", "x")).rejects.toThrow(/outside/u);
    expect(await outsideFiles()).toEqual(["precious.txt"]);
  });

  it("replaces files atomically and leaves no temp files", async () => {
    const out = path.join(project, "deep/dir/a.txt");
    await writeProjectFile(project, "deep/dir/a.txt", "one");
    await writeProjectFile(project, "deep/dir/a.txt", "two");
    expect(await readFile(out, "utf8")).toBe("two");
    expect(await readdir(path.dirname(out))).toEqual(["a.txt"]);
  });

  it("--allow-outside-root lifts the boundary but still refuses symlinks", async () => {
    await writeProjectFile(project, "../outside/ok.txt", "ok", { allowOutsideRoot: true });
    expect(await readFile(path.join(outside, "ok.txt"), "utf8")).toBe("ok");
    await link(path.join(outside, "precious.txt"), "l.txt");
    await expect(
      writeProjectFile(project, "l.txt", "x", { allowOutsideRoot: true }),
    ).rejects.toThrow(/symlink/u);
    expect(await precious()).toBe("PRECIOUS");
  });
});
