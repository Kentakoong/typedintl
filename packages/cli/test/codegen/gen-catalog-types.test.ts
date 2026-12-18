import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** An app whose config mounts a shared package's catalogs from outside its root. */
function project(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-gen-types-")));
  dirs.push(root);
  const files: Record<string, string> = {
    "app/typedintl.config.json": JSON.stringify({
      locales: ["en", "th"],
      catalogs: [
        { pattern: "src/locales/{namespace}/{locale}.ts" },
        { pattern: "../shared/locales/{namespace}/{locale}.ts", mount: "shared" },
      ],
    }),
    "app/src/locales/auth/en.ts": 'export default { title: "Sign in" } as const;\n',
    "app/src/locales/auth/th.ts": 'export default { title: "เข้าสู่ระบบ" } as const;\n',
    "shared/locales/forms/en.ts": 'export default { title: "Form" } as const;\n',
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return path.join(root, "app");
}

function diskIo() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stderr.push(message),
      createProvider: (cwd?: string) => createDiskSourceProvider(cwd),
    },
  };
}

describe("typedintl gen catalog-types", () => {
  it("writes the declaration, and --check passes until a catalog file is added", async () => {
    const app = project();
    const out = "src/typedintl-catalogs.d.ts";
    const { io, stdout, stderr } = diskIo();
    const args = ["gen", "catalog-types", "--out", out, "--cwd", app];
    expect(await runCli(args, io)).toBe(0);
    expect(stdout).toEqual([`Generated ${out}`]);
    const text = readFileSync(path.join(app, out), "utf8");
    expect(text).toContain(
      'readonly "auth": CatalogOf<typeof import("./locales/auth/en.js"), "auth">;',
    );
    expect(text).toContain(
      'readonly "forms": CatalogOf<typeof import("../../shared/locales/forms/en.js"), "forms">;',
    );
    expect(text).toContain('readonly "th": () => Promise');

    expect(await runCli([...args, "--check"], io)).toBe(0);
    expect(stdout.at(-1)).toBe(`${out} is up to date`);

    mkdirSync(path.join(app, "../shared/locales/errors"));
    writeFileSync(path.join(app, "../shared/locales/errors/en.ts"), "export default {};\n");
    expect(await runCli([...args, "--check"], io)).toBe(1);
    expect(stderr.join("\n")).toContain(`${out} is stale`);
    expect(readFileSync(path.join(app, out), "utf8")).toBe(text);
  });

  it("reports a missing file, and refuses the options of gen errors", async () => {
    const app = project();
    const { io, stderr } = diskIo();
    expect(
      await runCli(["gen", "catalog-types", "--out", "x.d.ts", "--check", "--cwd", app], io),
    ).toBe(1);
    expect(stderr.join("\n")).toContain("x.d.ts is missing");
    expect(await runCli(["gen", "catalog-types", "--cwd", app], io)).toBe(2);
    expect(
      await runCli(["gen", "catalog-types", "--out", "x.d.ts", "--lang", "ts", "--cwd", app], io),
    ).toBe(2);
    expect(stderr.join("\n")).toContain('--lang is an option of "gen errors".');
    expect(
      await runCli(
        ["gen", "errors", "--lang", "ts", "--registry", "r.json", "--config", "c.json"],
        io,
      ),
    ).toBe(2);
  });
});
