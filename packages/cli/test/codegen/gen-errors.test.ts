import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/cli.js";
import { generateErrors } from "../../src/codegen/generate.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/gen-errors/", import.meta.url));
const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const readFixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");

function memoryIo() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sources = createMemorySourceProvider({
    "errors.registry.json": readFixture("errors.registry.json"),
    "invalid.registry.json": readFixture("invalid.registry.json"),
  });
  return {
    stdout,
    stderr,
    sources,
    io: {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stderr.push(message),
      createProvider: () => sources,
    },
  };
}

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const stripTitles = (json: string): unknown =>
  JSON.parse(json, (key, value: unknown) => (key === "title" ? undefined : value));

const generateTs = async (...extra: string[]): Promise<string> => {
  const { io, stdout } = memoryIo();
  const args = ["gen", "errors", "--lang", "ts", "--registry", "errors.registry.json", ...extra];
  expect(await runCli(args, io)).toBe(0);
  return stdout.join("\n");
};

describe("typedintl gen errors", () => {
  it("--lang ts writes a defineErrors data module (golden)", async () => {
    const { io, stdout } = memoryIo();
    const code = await runCli(
      ["gen", "errors", "--lang", "ts", "--registry", "errors.registry.json"],
      io,
    );
    expect(code).toBe(0);
    await expect(stdout.join("\n")).toMatchFileSnapshot("../fixtures/gen-errors/expected.ts.snap");
  });

  it("--lang ts keeps titles by default and --no-titles drops them", async () => {
    expect(await generateTs()).toContain('"title":');
    expect(await generateTs("--no-titles")).not.toContain('"title"');
  });

  it.each(["json", "go", "py"])("--no-titles with --lang %s is a usage error", async (lang) => {
    const { io, stderr, stdout } = memoryIo();
    const args = [
      "gen",
      "errors",
      "--lang",
      lang,
      "--registry",
      "errors.registry.json",
      "--no-titles",
    ];
    expect(await runCli(args, io)).toBe(2);
    expect(stderr.join("\n")).toContain("--no-titles applies to --lang ts only");
    expect(stdout).toEqual([]);
  });

  it("a module generated with or without titles reads back as the same contract", async () => {
    const dir = mkdtempSync(join(FIXTURES, "generated-"));
    tempDirs.push(dir);
    const rel = (file: string): string => join(dir, file).slice(FIXTURES.length);
    const sources = createDiskSourceProvider(FIXTURES);
    const io = (out: string[]) => ({
      stdout: (message: string) => out.push(message),
      stderr: (message: string) => out.push(message),
      createProvider: () => sources,
    });
    const projection = async (registry: string): Promise<string> => {
      const out: string[] = [];
      expect(
        await runCli(["gen", "errors", "--lang", "json", "--registry", registry], io(out)),
      ).toBe(0);
      return out.join("\n");
    };
    const titled = rel("titled.ts");
    const bare = rel("bare.ts");
    const base = ["gen", "errors", "--lang", "ts", "--registry", "errors.registry.json"];
    expect(await runCli([...base, "--out", titled], io([]))).toBe(0);
    expect(await runCli([...base, "--no-titles", "--out", bare], io([]))).toBe(0);
    const warned = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const [withTitles, withoutTitles] = [await projection(titled), await projection(bare)];
    const warnings = warned.mock.calls.map(([chunk]) => String(chunk));
    warned.mockRestore();
    // Both are generated modules without the registry's documentation: the user is told.
    expect(
      warnings.filter((text) => text.includes("without the registry's documentation")),
    ).toHaveLength(2);
    const headers = (file: string): string =>
      readFileSync(join(FIXTURES, file), "utf8").split("\n")[1] ?? "";
    expect(headers(titled)).toBe(headers(bare));
    expect(stripTitles(withTitles)).toEqual(stripTitles(withoutTitles));
    expect(withTitles).toContain('"title"');
  });

  it("--lang json writes the canonical projection (golden)", async () => {
    const { io, stdout } = memoryIo();
    expect(
      await runCli(["gen", "errors", "--lang", "json", "--registry", "errors.registry.json"], io),
    ).toBe(0);
    await expect(stdout.join("\n")).toMatchFileSnapshot(
      "../fixtures/gen-errors/expected.json.snap",
    );
  });

  it("--public strips documentation, owners, extensions and internal codes (golden)", async () => {
    const { io, stdout } = memoryIo();
    const args = [
      "gen",
      "errors",
      "--lang",
      "json",
      "--public",
      "--registry",
      "errors.registry.json",
    ];
    expect(await runCli(args, io)).toBe(0);
    const output = stdout.join("\n");
    expect(output).not.toMatch(/description|owner|x-code-list|checkout\.debug/u);
    await expect(output).toMatchFileSnapshot("../fixtures/gen-errors/expected.public.json.snap");
  });

  it("writes --out and reports the code count", async () => {
    const { io, stdout, sources } = memoryIo();
    const args = [
      "gen",
      "errors",
      "--lang",
      "ts",
      "--name",
      "shopErrors",
      "--registry",
      "errors.registry.json",
      "--out",
      "src/errors.registry.ts",
    ];
    expect(await runCli(args, io)).toBe(0);
    expect(stdout).toEqual(["Generated src/errors.registry.ts (11 codes, --lang ts)"]);
    const written = await sources.readFile("src/errors.registry.ts");
    expect(written).toContain("export const shopErrors = defineErrors(");
    expect(written).toContain("export type ShopErrors = typeof shopErrors;");
  });

  it("fails with registry issues and generates nothing", async () => {
    const { io, stdout, stderr } = memoryIo();
    expect(
      await runCli(["gen", "errors", "--lang", "json", "--registry", "invalid.registry.json"], io),
    ).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join("\n")).toContain(
      'invalid.registry.json: codes.auth.email.taken: code "auth.email" is a prefix of this code',
    );
    expect(stderr.join("\n")).toContain(
      'codes.billing.x: first segment "billing" is not a declared domain',
    );
  });

  it("reads a module registry (presets and transport codes merged)", async () => {
    const stdout: string[] = [];
    const io = {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stdout.push(message),
      createProvider: () => createDiskSourceProvider(FIXTURES),
    };
    expect(await runCli(["gen", "errors", "--lang", "json", "--registry", "registry.ts"], io)).toBe(
      0,
    );
    const json: unknown = JSON.parse(stdout.join("\n"));
    expect(json).toMatchObject({
      name: "module-api",
      codes: {
        "auth.email_taken": { surface: "field" },
        "validation.min_length": { origin: "both" },
        "network.offline": { origin: "client" },
      },
    });
  });

  it("generated comments cannot break out of their line", async () => {
    const registry = { name: "x", version: "1.0.0", domains: ["auth"], codes: {} };
    const injected = "r\nglobalThis.PWNED = 1;\u2028x.json";
    const sources = createMemorySourceProvider({
      [injected]: JSON.stringify(registry),
      "evil.json": JSON.stringify({ ...registry, name: "evil\nglobalThis.PWNED = 1;//" }),
    });
    const { content } = await generateErrors(sources, { lang: "ts", registry: injected });
    const comments = content.split("\n").filter((line) => line.startsWith("//"));
    expect(comments).toHaveLength(2);
    expect(content).not.toMatch(/[\u2028\u2029]/u);
    expect(content).not.toMatch(/^globalThis/mu);
    const evil = await generateErrors(sources, { lang: "ts", registry: "evil.json" });
    expect(evil.content).toBe("");
    expect(evil.issues.map((issue) => issue.path)).toContain("name");
  });

  it("--lang ts emits no `__proto__` key, which would set a prototype in an object literal", async () => {
    const sources = createMemorySourceProvider({
      "r.json":
        '{"name":"api","version":"1.0.0","domains":["auth"],"codes":{"auth.x":{"status":400}},' +
        '"extensions":{"__proto__":{"polluted":true},"k":1}}',
    });
    const { content, issues } = await generateErrors(sources, { lang: "ts", registry: "r.json" });
    // The core validator refuses the name; the generator drops it for a core that does not.
    expect(issues.map((issue) => issue.message).join("\n")).toContain("__proto__");
    expect(content).not.toContain("__proto__");
    expect(content).not.toContain("polluted");
  });

  it("rejects bad usage", async () => {
    const { io, stderr } = memoryIo();
    expect(await runCli(["gen", "types"], io)).toBe(2);
    expect(await runCli(["gen", "errors", "--registry", "errors.registry.json"], io)).toBe(2);
    expect(await runCli(["gen", "errors", "--lang", "ts"], io)).toBe(2);
    expect(await runCli(["gen", "errors", "--lang", "ts", "--registry", "x.yaml"], io)).toBe(2);
    expect(
      await runCli(
        ["gen", "errors", "--lang", "ts", "--name", "1x", "--registry", "errors.registry.json"],
        io,
      ),
    ).toBe(2);
    expect(stderr.join("\n")).toContain('Unknown generator. Expected: "typedintl gen errors".');
    expect(await runCli(["gen", "--help"], io)).toBe(0);
  });

  it("the generated TS module type-checks and keeps literal types", async () => {
    const { io, stdout } = memoryIo();
    await runCli(["gen", "errors", "--lang", "ts", "--registry", "errors.registry.json"], io);
    const dir = mkdtempSync(join(tmpdir(), "typedintl-gen-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "registry.ts"), stdout.join("\n"));
    writeFileSync(
      join(dir, "use.ts"),
      [
        'import type { CodeOf, ParamsOf } from "@typedintl/core/errors";',
        'import { apiErrors } from "./registry.js";',
        "type R = typeof apiErrors;",
        'const code: CodeOf<R> = "checkout.cart.price_changed";',
        'const params: ParamsOf<R, "validation.min_length"> = { min: 3 };',
        "// @ts-expect-error -- `min` is required",
        'const missing: ParamsOf<R, "validation.min_length"> = {};',
        "// @ts-expect-error -- not a code",
        'const unknown: CodeOf<R> = "auth.nope";',
        "export { code, params, missing, unknown };",
        "",
      ].join("\n"),
    );
    const src = (path: string): string[] => [join(REPO, "packages", path)];
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: "ESNext",
          moduleResolution: "bundler",
          target: "ES2022",
          lib: ["ES2024", "DOM"],
          types: ["node"],
          typeRoots: [join(REPO, "node_modules/@types")],
          skipLibCheck: true,
          paths: {
            "@typedintl/core/errors": src("typedintl/src/errors/index.ts"),
            "@typedintl/core/errors/registry": src("typedintl/src/errors/registry-entry.ts"),
            "@typedintl/core/*": src("typedintl/src/*/index.ts"),
            "@typedintl/core": src("typedintl/src/core/index.ts"),
            "@typedintl/shared": src("shared/src/index.ts"),
          },
        },
        files: ["use.ts", join(REPO, "packages/typedintl/src/providers/env.d.ts")],
      }),
    );
    const tsc = join(REPO, "node_modules/typescript/bin/tsc");
    const run = (): string => {
      try {
        return execFileSync(process.execPath, [tsc, "-p", join(dir, "tsconfig.json")], {
          encoding: "utf8",
        });
      } catch (error) {
        return error instanceof Error && "stdout" in error ? String(error.stdout) : String(error);
      }
    };
    expect(run()).toBe("");
  }, 60_000);
});
