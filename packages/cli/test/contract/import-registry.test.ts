import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TRANSPORT_CODES, toRegistryJson, validateRegistry } from "@typedintl/core/errors";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { generateErrors } from "../../src/codegen/generate.js";
import { importRegistry } from "../../src/contract/import-registry.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const FIXTURE = join(import.meta.dirname, "../fixtures/import-registry/code-list-v3.json");

/**
 * `registry` is canonical (sorted keys, defaults filled in) apart from what every reader merges or
 * sorts: the transport codes it lacks and the order of enum values.
 */
function notCanonical(registry: unknown): string[] {
  const own = codesOf(isJson(registry) ? registry : {});
  const canonical = toRegistryJson(registry);
  const all = codesOf(canonical);
  const problems: string[] = [];
  if (Object.keys(isJson(registry) ? registry : {}).join() !== Object.keys(canonical).join()) {
    problems.push("key order");
  }
  for (const code of Object.keys(all)) {
    const differs = Object.hasOwn(own, code)
      ? JSON.stringify(own[code]) !== JSON.stringify(all[code])
      : !Object.hasOwn(TRANSPORT_CODES, code);
    if (differs) problems.push(code);
  }
  return [...problems, ...Object.keys(own).filter((code) => !Object.hasOwn(all, code))];
}
const REPO = join(import.meta.dirname, "../../../..");
/**
 * A real code-list v3 `registry.public.json`, read in place (it belongs to another repository and
 * is never copied here): `TYPEDINTL_CODE_LIST_REGISTRY=/path/to/registry.public.json pnpm test`.
 */
const CODE_LIST_REGISTRY = process.env["TYPEDINTL_CODE_LIST_REGISTRY"] ?? "";

type Json = Record<string, unknown>;
interface CodeListFile extends Json {
  codes: Json[];
}

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCodeListFile = (value: unknown): value is CodeListFile =>
  isJson(value) && Array.isArray(value["codes"]) && value["codes"].every((entry) => isJson(entry));

function readCodeList(file: string): CodeListFile {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isCodeListFile(parsed)) throw new Error(`${file} is not a code-list registry`);
  return parsed;
}

const fixture = readCodeList(FIXTURE);
const codesOf = (registry: Json): Record<string, Json> =>
  Object.fromEntries(
    Object.entries(isJson(registry["codes"]) ? registry["codes"] : {}).filter(
      (entry): entry is [string, Json] => isJson(entry[1]),
    ),
  );

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Type-check a `gen errors --lang ts` module plus a usage file against the package sources. */
function typecheck(moduleSource: string, use: string): string {
  const dir = mkdtempSync(join(tmpdir(), "typedintl-import-"));
  tempDirs.push(dir);
  writeFileSync(join(dir, "registry.ts"), moduleSource);
  writeFileSync(join(dir, "use.ts"), use);
  const src = (file: string): string[] => [join(REPO, "packages", file)];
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
  try {
    return execFileSync(
      process.execPath,
      [join(REPO, "node_modules/typescript/bin/tsc"), "-p", join(dir, "tsconfig.json")],
      { encoding: "utf8" },
    );
  } catch (error) {
    return error instanceof Error && "stdout" in error ? String(error.stdout) : String(error);
  }
}

describe("import-registry --from code-list-v3 (synthetic fixture)", () => {
  const result = importRegistry(fixture, {
    from: "code-list-v3",
    name: "errors",
    version: "3.0.0",
  });
  const codes = codesOf(result.registry);

  it("imports every code and validates", () => {
    expect(result.issues).toEqual([]);
    expect(result.codes).toBe(7);
    expect(result.registry).toMatchObject({ name: "errors", version: "3.0.0" });
    // A set: sorted in code-unit order by the canonical projection.
    expect(result.registry["surfaces"]).toEqual([
      "checkout",
      "field",
      "form",
      "media",
      "screen",
      "toast",
    ]);
    expect(result.registry["retired"]).toEqual([
      { code: "auth.locked" },
      { code: "checkout.cart.stale" },
    ]);
  });

  it("maps origins, statuses, params, deprecations and extensions", () => {
    expect(codes["auth.otp.expired"]).toMatchObject({
      origin: "server",
      status: 422,
      surface: "field",
      since: "2026-10",
      params: {
        expiredAt: { type: "datetime" },
        resendIn: { type: "duration_seconds", optional: true },
      },
    });
    expect(codes["client.popup_blocked"]).toMatchObject({ origin: "client", retryable: true });
    expect(codes["client.popup_blocked"]).not.toHaveProperty("status");
    expect(codes["checkout.cart.price_changed"]?.["params"]).toEqual({
      total: { type: "money" },
      currency: { type: "currency" },
      count: { type: "integer" },
      ratio: { type: "number", optional: true },
      gift: { type: "boolean", optional: true },
      on: { type: "date", optional: true },
      label: { type: "string", optional: true },
    });
    expect(codes["document.publish.missing_steps"]?.["params"]).toEqual({
      missing: { type: "list", of: { type: "enum", enum: "publish_step" } },
      sections: {
        type: "list",
        optional: true,
        of: {
          type: "object",
          fields: { id: { type: "string" }, missing: { type: "enum", enum: "section_missing" } },
        },
      },
    });
    expect(codes["media.upload.too_large"]?.["deprecated"]).toEqual({
      since: "2026-10",
      replacedBy: "media.upload.rejected",
      reason: "split by cause",
    });
    expect(codes["internal.unexpected"]).not.toHaveProperty("deprecated");
    expect(result.registry["extensions"]).toEqual({
      "x-code-list": {
        schemaVersion: 3,
        origin: { "auth.otp.expired": "auth" },
        legacyNumericCodes: {
          "checkout.cart.price_changed": [7001],
          "document.publish.missing_steps": [6132],
          "internal.unexpected": [1000, 11000],
        },
        detail: {
          "checkout.cart.price_changed": "Total is now {total}.",
          "document.publish.missing_steps": "Missing steps: {missing}.",
        },
      },
    });
  });

  it("is canonical as the source has it: no transport codes added, enum values in its order", () => {
    expect(notCanonical(result.registry)).toEqual([]);
    expect(codes).not.toHaveProperty(["network.offline"]);
    expect(codes).toHaveProperty(["internal.unexpected"]);
  });

  it("warns about unknown fields and types instead of dropping them silently", () => {
    const odd = structuredClone(fixture);
    odd.codes[0] = {
      ...odd.codes[0],
      origin: "edge",
      owner: "core",
      params: { x: { type: "geo" } },
    };
    const imported = importRegistry(odd, { from: "code-list-v3" });
    expect(imported.warnings).toEqual([
      'codes.internal.unexpected.origin: unknown origin "edge", imported as "server"',
      'codes.internal.unexpected.params.x: unknown param type "geo", imported as "string" (the original is kept in extensions["x-code-list"].paramTypes)',
      'kept unknown code fields in each code\'s "x-code-list": owner (1 code)',
      'code-list-v3 has no contract version (contractVersion): using "1.0.0". Pass --contract-version, or "contract diff --require-bump" cannot tell imports apart',
    ]);
    expect(imported.registry["name"]).toBe("errors");
    expect(() => importRegistry({ version: 2, codes: [] }, { from: "code-list-v3" })).toThrow(
      /version": 3/u,
    );
  });

  it("warns about a non-object deprecated and unknown param fields; a __proto__ code stays a key", () => {
    const odd = structuredClone(fixture);
    odd.codes[0] = {
      ...odd.codes[0],
      deprecated: true,
      params: { x: { type: "string", format: "email", min: 1 } },
    };
    odd.codes.push({ code: "__proto__", origin: "edge", status: 0 });
    const imported = importRegistry(odd, { from: "code-list-v3", version: "1.0.0" });
    expect(imported.warnings).toContain(
      'codes.internal.unexpected.deprecated: true is not an object, so the code was not marked deprecated; kept in the code\'s "x-code-list"',
    );
    expect(imported.warnings).toContain(
      "codes.internal.unexpected.params.x: dropped unknown fields format, min",
    );
    const extensions = imported.registry["extensions"];
    const codeList = isJson(extensions) ? extensions["x-code-list"] : undefined;
    const origin = isJson(codeList) ? codeList["origin"] : undefined;
    const importedCodes = imported.registry["codes"];
    const internal = isJson(importedCodes) ? importedCodes["internal.unexpected"] : undefined;
    expect(isJson(origin) && Object.hasOwn(origin, "__proto__")).toBe(true);
    expect(isJson(internal) ? internal["x-code-list"] : undefined).toEqual({ deprecated: true });
  });

  it("writes the canonical file from the CLI (and validates first)", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const sources = createMemorySourceProvider({
      "code-list.json": JSON.stringify(fixture),
      "broken.json": JSON.stringify({
        version: 3,
        domains: [],
        codes: [{ code: "x.y", status: 400 }],
      }),
      "typedintl.json": JSON.stringify({
        name: "a",
        version: "1.0.0",
        domains: ["x"],
        codes: { "x.y": { status: 400 } },
      }),
    });
    const io = {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stderr.push(message),
      createProvider: () => sources,
    };
    expect(
      await runCli(
        [
          "import-registry",
          "--from",
          "code-list-v3",
          "code-list.json",
          "--name",
          "errors",
          "--contract-version",
          "3.0.0",
        ],
        io,
      ),
    ).toBe(0);
    expect(stdout.join("\n")).toBe(
      "Imported 7 codes (--from code-list-v3) -> errors.registry.json",
    );
    expect(JSON.parse(await sources.readFile("errors.registry.json"))).toEqual(result.registry);
    expect(
      await runCli(
        ["import-registry", "--from", "code-list-v3", "broken.json", "--out", "b.json"],
        io,
      ),
    ).toBe(1);
    expect(stderr.join("\n")).toContain('codes.x.y: first segment "x" is not a declared domain');
    await expect(sources.readFile("b.json")).rejects.toThrow(/not found/u);
    expect(
      await runCli(
        ["import-registry", "--from", "typedintl", "typedintl.json", "--out", "t.json"],
        io,
      ),
    ).toBe(0);
    expect(JSON.parse(await sources.readFile("t.json"))).toMatchObject({
      codes: { "x.y": { origin: "server" } },
    });
    expect(
      await runCli(
        [
          "import-registry",
          "--from",
          "code-list-v3",
          "code-list.json",
          "--type-base",
          "https://problems.example.com/v2/",
          "--out",
          "typed.json",
        ],
        io,
      ),
    ).toBe(0);
    expect(JSON.parse(await sources.readFile("typed.json"))).toMatchObject({
      typeBase: "https://problems.example.com/v2/",
    });
    expect(
      await runCli(
        ["import-registry", "--from", "typedintl", "typedintl.json", "--type-base", "urn:acme:"],
        io,
      ),
    ).toBe(0);
    expect(
      await runCli(
        ["import-registry", "--from", "typedintl", "typedintl.json", "--type-base", "errors/"],
        io,
      ),
    ).toBe(1);
    expect(await runCli(["import-registry", "--from", "nope", "code-list.json"], io)).toBe(2);
    expect(await runCli(["import-registry", "--from", "code-list-v3"], io)).toBe(2);
  });
});

describe.skipIf(CODE_LIST_REGISTRY === "" || !existsSync(CODE_LIST_REGISTRY))(
  "import-registry --from code-list-v3 (real code-list registry)",
  () => {
    const input: CodeListFile =
      CODE_LIST_REGISTRY === "" ? { version: 3, codes: [] } : readCodeList(CODE_LIST_REGISTRY);
    const result = importRegistry(input, {
      from: "code-list-v3",
      name: "errors",
      version: "3.0.0",
    });

    it("imports every code and the result validates", () => {
      expect(result.issues).toEqual([]);
      expect(validateRegistry(result.registry)).toEqual([]);
      expect(result.codes).toBe(input.codes.length);
      expect(input.codes.length).toBeGreaterThan(800);
      const codes = codesOf(result.registry);
      for (const entry of input.codes) expect(codes).toHaveProperty([String(entry["code"])]);
      // Unknown code fields are kept losslessly in extensions, with one warning for all of them.
      const lossy = result.warnings.filter(
        (warning) =>
          !warning.includes("contract version") && !warning.startsWith("kept unknown code fields"),
      );
      expect(lossy).toEqual([]);
    });

    it("is canonical as the source has it", () => {
      expect(notCanonical(result.registry)).toEqual([]);
      const parsed: unknown = JSON.parse(JSON.stringify(result.registry));
      expect(notCanonical(parsed)).toEqual([]);
    });

    it("gen errors --lang ts output type-checks", async () => {
      const sources = createMemorySourceProvider({
        "code-list.json": JSON.stringify(result.registry),
      });
      const generated = await generateErrors(sources, { lang: "ts", registry: "code-list.json" });
      expect(generated.issues).toEqual([]);
      const first = input.codes.find(
        (entry) => isJson(entry["params"]) && Object.keys(entry["params"]).length > 0,
      );
      if (first === undefined) throw new Error("no code with params");
      const use = [
        'import type { CodeOf, ParamsOf } from "@typedintl/core/errors";',
        'import { apiErrors } from "./registry.js";',
        "type R = typeof apiErrors;",
        `const code: CodeOf<R> = ${JSON.stringify(first["code"])};`,
        `type P = ParamsOf<R, ${JSON.stringify(first["code"])}>;`,
        "// @ts-expect-error -- not a code",
        'const unknown: CodeOf<R> = "nope.nope";',
        "export type { P };",
        "export { code, unknown };",
        "",
      ].join("\n");
      expect(typecheck(generated.content, use)).toBe("");
    }, 180_000);
  },
);

describe("import registry: unsafe and duplicate codes", () => {
  it("reports a __proto__ code and warns about duplicates (the first one is kept)", () => {
    const input: unknown = JSON.parse(`{
      "version": 3, "name": "m", "contractVersion": "1.0.0", "domains": ["auth"],
      "codes": [
        { "code": "__proto__", "status": 400 },
        { "code": "auth.x", "status": 400, "title": "first" },
        { "code": "auth.x", "status": 409, "title": "second" },
        { "code": "auth.y", "status": 400, "params": { "constructor": { "type": "string" } } }
      ]
    }`);
    const result = importRegistry(input, { from: "code-list-v3" });
    const paths = result.issues.map((issue) => issue.path);
    expect(paths).toContain("codes.__proto__");
    expect(paths).toContain("codes.auth.y.params.constructor");
    expect(result.warnings).toContain(
      'duplicate code "auth.x": the first definition is kept, later ones are ignored',
    );
    expect(codesOf(result.registry)["auth.x"]).toMatchObject({ status: 400, title: "first" });
  });
});
