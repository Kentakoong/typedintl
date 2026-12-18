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
function project(config: Readonly<Record<string, unknown>> = {}): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-gen-types-")));
  dirs.push(root);
  const files: Record<string, string> = {
    "app/typedintl.config.json": JSON.stringify({
      locales: ["en", "th"],
      catalogs: [
        { pattern: "src/locales/{namespace}/{locale}.ts" },
        { pattern: "../shared/locales/{namespace}/{locale}.ts", mount: "shared" },
      ],
      catalogTypes: "src/typedintl-catalogs.d.ts",
      ...config,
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

/** A config whose shared entry selects `namespaces`. */
const select = (namespaces: readonly string[]) => ({
  catalogs: [
    { pattern: "src/locales/{namespace}/{locale}.ts" },
    { pattern: "../shared/locales/{namespace}/{locale}.ts", mount: "shared", namespaces },
  ],
});

describe("typedintl gen catalog-types", () => {
  it("writes the config's catalogTypes, and --check passes until a catalog file is added", async () => {
    const app = project();
    const out = "src/typedintl-catalogs.d.ts";
    const { io, stdout, stderr } = diskIo();
    const args = ["gen", "catalog-types", "--cwd", app];
    expect(await runCli(args, io)).toBe(0);
    expect(stdout).toEqual([`Generated ${out}`]);
    const text = readFileSync(path.join(app, out), "utf8");
    expect(text).toContain('  type File0 = typeof import("./locales/auth/en.js");');
    expect(text).toContain('  type File1 = typeof import("../../shared/locales/forms/en.js");');
    expect(text).toContain(
      "    readonly auth: Module0;\n    readonly shared: {\n      readonly forms: Module1;",
    );
    expect(text).toContain("    readonly th: IndexLoader;");

    expect(await runCli([...args, "--check"], io)).toBe(0);
    expect(stdout.at(-1)).toBe(`${out} is up to date`);
    // Line endings do not make it stale (a checkout with CRLF).
    writeFileSync(path.join(app, out), text.replaceAll("\n", "\r\n"));
    expect(await runCli([...args, "--check"], io)).toBe(0);

    mkdirSync(path.join(app, "../shared/locales/errors"));
    writeFileSync(path.join(app, "../shared/locales/errors/en.ts"), "export default {};\n");
    expect(await runCli([...args, "--check"], io)).toBe(1);
    expect(stderr.join("\n")).toContain(`${out} is stale`);
    expect(readFileSync(path.join(app, out), "utf8")).toBe(text.replaceAll("\n", "\r\n"));
  });

  it("types the selected namespaces only; one no file holds fails gen and check", async () => {
    const app = project(select(["shared.forms"]));
    mkdirSync(path.join(app, "../shared/locales/errors"));
    writeFileSync(
      path.join(app, "../shared/locales/errors/en.ts"),
      'export default { title: "Error" } as const;\n',
    );
    const { io, stderr } = diskIo();
    expect(await runCli(["gen", "catalog-types", "--cwd", app], io)).toBe(0);
    const text = readFileSync(path.join(app, "src/typedintl-catalogs.d.ts"), "utf8");
    expect(text).toContain("readonly forms:");
    expect(text).not.toContain("errors");

    const wrong = project(select(["forms"]));
    const message =
      'lists the namespace "forms", which none of its files holds (namespaces carry the mount: "shared.forms"?).';
    expect(await runCli(["gen", "catalog-types", "--cwd", wrong], io)).toBe(2);
    expect(stderr.join("\n")).toContain(message);
    stderr.length = 0;
    expect(await runCli(["check", "--cwd", wrong], io)).toBe(2);
    expect(stderr.join("\n")).toContain(message);
  });

  it("a TypeScript config importing a generated list, into a nested folder that does not exist", async () => {
    const app = project();
    rmSync(path.join(app, "typedintl.config.json"));
    mkdirSync(path.join(app, "../shared/locales/errors"));
    writeFileSync(
      path.join(app, "../shared/locales/errors/en.ts"),
      'export default { title: "Error" } as const;\n',
    );
    mkdirSync(path.join(app, "src/i18n/generated"), { recursive: true });
    writeFileSync(
      path.join(app, "src/i18n/generated/kit-namespaces.ts"),
      'export const KIT_NAMESPACES = ["shared.forms"] as const;\n',
    );
    writeFileSync(
      path.join(app, "typedintl.config.ts"),
      [
        'import { KIT_NAMESPACES } from "./src/i18n/generated/kit-namespaces.ts";',
        "",
        "export default {",
        '  locales: ["en", "th"],',
        "  catalogs: [",
        '    { pattern: "src/locales/{namespace}/{locale}.ts" },',
        '    { pattern: "../shared/locales/{namespace}/{locale}.ts", mount: "shared", namespaces: KIT_NAMESPACES },',
        "  ],",
        '  catalogTypes: "src/i18n/generated/types/catalogs.d.ts",',
        "};",
        "",
      ].join("\n"),
    );
    const { io, stdout } = diskIo();
    const args = ["gen", "catalog-types", "--cwd", app];
    expect(await runCli(args, io)).toBe(0);
    const out = "src/i18n/generated/types/catalogs.d.ts";
    expect(stdout).toEqual([`Generated ${out}`]);
    const text = readFileSync(path.join(app, out), "utf8");
    // Relative to the nested folder; only the listed namespace of the shared package.
    expect(text).toContain('  type File0 = typeof import("../../../locales/auth/en.js");');
    expect(text).toContain("readonly forms: Module1;");
    expect(text).not.toContain("errors");
    expect(await runCli([...args, "--check"], io)).toBe(0);
  });

  it("--out overrides the config; without either it asks for one", async () => {
    const app = project({ catalogTypes: undefined });
    const { io, stderr } = diskIo();
    expect(await runCli(["gen", "catalog-types", "--cwd", app], io)).toBe(2);
    expect(stderr.join("\n")).toContain('Set "catalogTypes" in the config, or pass --out <file>.');
    expect(await runCli(["gen", "catalog-types", "--out", "types.d.ts", "--cwd", app], io)).toBe(0);
    expect(readFileSync(path.join(app, "types.d.ts"), "utf8")).toContain("export type Catalog");
  });

  it("reports a missing file, and refuses the options of gen errors", async () => {
    const app = project();
    const { io, stderr } = diskIo();
    expect(
      await runCli(["gen", "catalog-types", "--out", "x.d.ts", "--check", "--cwd", app], io),
    ).toBe(1);
    expect(stderr.join("\n")).toContain("x.d.ts is missing");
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
