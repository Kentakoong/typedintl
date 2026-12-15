import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "typedintl-migrate-"));
  dirs.push(root);
  await writeFile(path.join(root, "pnpm-workspace.yaml"), "packages: []\n");
  await mkdir(path.join(root, "locales/pages/home"), { recursive: true });
  await writeFile(path.join(root, "locales/pages/home/en.json"), '{"title":"Home"}');
  await writeFile(path.join(root, "locales/pages/home/th.json"), '{"title":"หน้าแรก"}');
  return root;
}

const silent = (stderr: string[] = []) => ({
  stdout: () => undefined,
  stderr: (message: string) => stderr.push(message),
});

it("writes to an absolute --out inside the project, not below a path without its leading /", async () => {
  const root = await project();
  const out = path.join(root, "converted");
  const code = await runCli(
    [
      "migrate",
      "--from",
      "json",
      "--to",
      "ts",
      "--cwd",
      root,
      "--in",
      path.join(root, "locales"),
      "--out",
      out,
    ],
    silent(),
  );
  expect(code).toBe(0);
  expect(await readFile(path.join(out, "pages/home/th.ts"), "utf8")).toContain("หน้าแรก");
  await expect(readFile(path.join(root, out.slice(1), "pages/home/th.ts"))).rejects.toThrow(
    "ENOENT",
  );
});

it("refuses an absolute --out outside the workspace unless --allow-outside-root is passed", async () => {
  const root = await project();
  const outside = await mkdtemp(path.join(tmpdir(), "typedintl-out-"));
  dirs.push(outside);
  const args = ["migrate", "--from", "json", "--to", "ts", "--cwd", root, "--out", outside];
  const stderr: string[] = [];
  expect(await runCli(args, silent(stderr))).not.toBe(0);
  expect(stderr.join("\n")).toMatch(/outside/u);
  expect(await runCli([...args, "--allow-outside-root"], silent())).toBe(0);
  expect(await readFile(path.join(outside, "pages/home/en.ts"), "utf8")).toContain("Home");
});
