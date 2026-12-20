import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { importRegistry, isCodeListV3 } from "../../src/contract/import-registry.js";
import { loadRegistrySource } from "../../src/contract/source.js";
import { checkContract, pullContract, registryHash } from "../../src/contract/vendor.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

type Json = Record<string, unknown>;
const FIXTURE_TEXT = readFileSync(
  join(import.meta.dirname, "../fixtures/import-registry/code-list-v3.json"),
  "utf8",
);
const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** `value` as an object; throws otherwise. */
function obj(value: unknown): Json {
  if (!isJson(value)) throw new TypeError("Expected an object");
  return value;
}
/** A fresh, mutable copy of the code-list fixture. */
const fixture = (): Json & { codes: Json[] } => {
  const parsed = obj(JSON.parse(FIXTURE_TEXT));
  const codes: unknown = parsed["codes"];
  if (!Array.isArray(codes)) throw new TypeError("bad fixture");
  return { ...parsed, codes: codes.map((code: unknown) => obj(structuredClone(code))) };
};

function cli(files: Record<string, string>) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sources = createMemorySourceProvider(files);
  return {
    sources,
    stdout,
    stderr,
    run: (...argv: string[]) =>
      runCli(argv, {
        stdout: (message) => {
          stdout.push(message);
        },
        stderr: (message) => {
          stderr.push(message);
        },
        createProvider: () => sources,
      }),
  };
}

describe("import-registry --from code-list-v3: robustness", () => {
  it("counts imported codes, not dropped duplicates (library and CLI)", async () => {
    const input = fixture();
    input.codes.push({ ...input.codes[0], title: "dup" }, { ...input.codes[1] });
    const result = importRegistry(input, { from: "code-list-v3", version: "1.0.0" });
    expect(result.codes).toBe(7);
    expect(result.warnings.filter((w) => w.startsWith("duplicate code"))).toHaveLength(2);

    const run = cli({ "m.json": JSON.stringify(input) });
    expect(await run.run("import-registry", "--from", "code-list-v3", "m.json")).toBe(0);
    expect(run.stdout).toEqual(["Imported 7 codes (--from code-list-v3) -> errors.registry.json"]);

    // The typedintl path counts the same way: input codes, not the transport codes it adds.
    const typed = {
      name: "a",
      version: "1.0.0",
      domains: ["x"],
      codes: { "x.y": { status: 400 } },
    };
    expect(importRegistry(typed, { from: "typedintl" }).codes).toBe(1);
  });

  it("keeps unknown param types in x-code-list.paramTypes (uuid silently, others with a warning)", () => {
    const input = fixture();
    input.codes[2] = {
      ...input.codes[2],
      params: {
        id: { type: "uuid", description: "Order id" },
        where: { type: "geo", optional: true },
        rows: {
          type: "list",
          of: { type: "object", fields: { ref: { type: "ulid" } } },
        },
      },
    };
    const result = importRegistry(input, { from: "code-list-v3", version: "1.0.0" });
    expect(result.issues).toEqual([]);
    const codes = obj(result.registry["codes"]);
    expect(obj(codes["checkout.cart.price_changed"])["params"]).toEqual({
      id: { type: "string", description: "Order id" },
      where: { type: "string", optional: true },
      rows: { type: "list", of: { type: "object", fields: { ref: { type: "string" } } } },
    });
    const ext = obj(obj(result.registry["extensions"])["x-code-list"]);
    expect(ext["paramTypes"]).toEqual({
      "checkout.cart.price_changed": { id: "uuid", where: "geo", "rows.of.fields.ref": "ulid" },
    });
    expect(result.warnings).toEqual([
      'codes.checkout.cart.price_changed.params.where: unknown param type "geo", imported as "string" (the original is kept in extensions["x-code-list"].paramTypes)',
    ]);
  });

  it("does not depend on code order (surfaces, codes and extensions)", () => {
    const input = fixture();
    const reversed = { ...input, codes: input.codes.toReversed() };
    const options = { from: "code-list-v3", version: "1.0.0" } as const;
    expect(importRegistry(reversed, options).registry).toEqual(
      importRegistry(input, options).registry,
    );
    expect(importRegistry(reversed, options).registry["surfaces"]).toEqual([
      "checkout",
      "field",
      "form",
      "media",
      "screen",
      "toast",
    ]);
  });

  it("reads the contract version from contractVersion / registryVersion, else warns", () => {
    const options = { from: "code-list-v3" } as const;
    expect(
      importRegistry({ ...fixture(), contractVersion: "3.1.0" }, options).registry,
    ).toMatchObject({
      version: "3.1.0",
    });
    const fromRegistryVersion = importRegistry({ ...fixture(), registryVersion: "3.2.0" }, options);
    expect(fromRegistryVersion.registry["version"]).toBe("3.2.0");
    expect(fromRegistryVersion.warnings.some((w) => w.includes("contract version"))).toBe(false);
    const missing = importRegistry(fixture(), options);
    expect(missing.registry["version"]).toBe("1.0.0");
    expect(missing.warnings.at(-1)).toContain("--contract-version");
    expect(
      importRegistry({ ...fixture(), contractVersion: "3.1.0" }, { ...options, version: "9.0.0" })
        .registry["version"],
    ).toBe("9.0.0");
  });

  it("documents --name as the registry's name field and the version default", async () => {
    const run = cli({});
    expect(await run.run("import-registry", "--help")).toBe(0);
    const help = run.stdout.join("\n");
    expect(help).toContain(`the registry's "name" field`);
    expect(help).not.toContain("the file's name");
    expect(help).toContain("contractVersion");
  });
});

describe("contract pull / check / diff from a code-list-v3 registry", () => {
  const upstream = "upstream/registry.public.json";

  it("detects code-list-v3 and converts it like import-registry", async () => {
    const sources = createMemorySourceProvider({ [upstream]: FIXTURE_TEXT });
    const warnings: string[] = [];
    const loaded = await loadRegistrySource(sources, upstream, {
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    expect(isCodeListV3(JSON.parse(FIXTURE_TEXT))).toBe(true);
    expect(loaded.format).toBe("code-list-v3");
    expect(loaded.raw).toEqual(
      importRegistry(JSON.parse(FIXTURE_TEXT), { from: "code-list-v3" }).registry,
    );
    expect(JSON.parse(loaded.text)).toEqual(loaded.raw);
    // No version warning: the converted registry is unversioned, and pull derives a version.
    expect(warnings).toEqual([]);
    expect(loaded.versioned).toBe(false);

    const forced = loadRegistrySource(
      createMemorySourceProvider({ "r.json": JSON.stringify({ name: "a", version: "1.0.0" }) }),
      "r.json",
      { sourceFormat: "code-list-v3" },
    );
    await expect(forced).rejects.toThrow(/is not a code-list-v3 registry/u);
    const asIs = await loadRegistrySource(sources, upstream, { sourceFormat: "typedintl" });
    expect(asIs.format).toBe("typedintl");
    expect(asIs.text).toBe(FIXTURE_TEXT);
  });

  it("pulls, records the source format in the lock and checks drift end to end", async () => {
    const sources = createMemorySourceProvider({ [upstream]: FIXTURE_TEXT });
    const pulled = await pullContract(sources, {
      from: upstream,
      gen: [{ lang: "ts", file: "src/errors.ts" }],
    });
    expect(pulled.issues).toEqual([]);
    expect(pulled.codes).toBe(11);
    expect(pulled.lock).toMatchObject({
      source: upstream,
      sourceFormat: "code-list-v3",
      name: "errors",
    });
    const vendored: unknown = JSON.parse(await sources.readFile("errors.registry.json"));
    expect(vendored).toMatchObject({
      name: "errors",
      codes: { "auth.otp.expired": { origin: "server" } },
    });
    expect(pulled.lock?.sha256).toBe(registryHash(vendored));

    // In sync: the lock's source is converted again and compared.
    expect((await checkContract(sources)).findings).toEqual([]);

    // Upstream change: a new required param is drift, classified.
    const changed = fixture();
    const otp = obj(changed.codes[1]);
    changed.codes[1] = { ...otp, params: { ...obj(otp["params"]), attempt: { type: "integer" } } };
    await sources.writeFile(upstream, JSON.stringify(changed));
    const drift = await checkContract(sources);
    expect(drift.findings.map((finding) => finding.rule)).toEqual(["contract-drift"]);
    expect(drift.diff?.changes.map((change) => change.path)).toContain(
      "codes.auth.otp.expired.params.attempt",
    );
  });

  it("CLI: --from-format on pull, check --against and diff", async () => {
    const run = cli({ [upstream]: FIXTURE_TEXT });
    expect(
      await run.run("contract", "pull", "--from", upstream, "--from-format", "code-list-v3"),
    ).toBe(0);
    expect(run.stdout.at(-1)).toMatch(
      /^Pulled errors@1\.0\.0 \(11 codes\) from upstream\/registry\.public\.json \(converted from code-list-v3\) -> /u,
    );
    expect(run.stderr.join("\n")).not.toContain("code-list-v3 has no contract version");
    const lock = obj(JSON.parse(await run.sources.readFile("errors.registry.lock.json")));
    expect(lock["sourceFormat"]).toBe("code-list-v3");

    expect(await run.run("contract", "check", "--against", upstream)).toBe(0);
    expect(
      await run.run("contract", "check", "--against", upstream, "--from-format", "typedintl"),
    ).toBe(1);
    expect(await run.run("contract", "check", "--from-format", "yaml")).toBe(2);

    const next: Json = { ...fixture(), contractVersion: "1.1.0" };
    await run.sources.writeFile("next.json", JSON.stringify(next));
    await run.sources.writeFile("prev.json", JSON.stringify({ ...next, contractVersion: "1.0.0" }));
    expect(await run.run("contract", "diff", "prev.json", "next.json", "--require-bump")).toBe(0);
  });
});
