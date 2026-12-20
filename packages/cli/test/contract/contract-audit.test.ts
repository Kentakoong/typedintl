import { defineErrors, toRegistryJson } from "@typedintl/core/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/cli.js";
import { diffRegistries } from "../../src/contract/diff.js";
import { formatContractCheck } from "../../src/contract/format.js";
import { checkContract, pullContract, registryHash } from "../../src/contract/vendor.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Sets in an order where en-US / da-DK collation and code-unit order disagree. */
const REGISTRY = {
  name: "sets-api",
  version: "1.0.0",
  surfaces: ["toast", "Banner", "field"],
  domains: ["z", "a_", "aa", "a1"],
  enums: { tier: ["pro", "a", "B", "aa"] },
  codes: {
    "a_.x": { status: 400, surface: "Banner", params: { tier: { type: "enum", enum: "tier" } } },
    "aa.x": { status: 400 },
    "a1.x": { status: 400 },
    "z.x": { status: 400 },
  },
  retired: [{ code: "z.old" }, { code: "a1.old" }, { code: "a_.old" }],
};
/** The same contract with every set reordered. */
const REORDERED = {
  ...REGISTRY,
  surfaces: ["field", "toast", "Banner"],
  domains: ["a1", "aa", "z", "a_"],
  enums: { tier: ["B", "aa", "pro", "a"] },
  retired: REGISTRY.retired.toReversed(),
};

const forbidLocaleCompare = () =>
  vi.spyOn(String.prototype, "localeCompare").mockImplementation(() => {
    throw new Error("localeCompare depends on the host locale");
  });

function memory(files: Record<string, string>) {
  const sources = createMemorySourceProvider(files);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const run = (...argv: string[]) =>
    runCli(argv, {
      stdout: (message) => {
        stdout.push(message);
      },
      stderr: (message) => {
        stderr.push(message);
      },
      createProvider: () => sources,
    });
  return { sources, stdout, stderr, run };
}

describe("contract hash and drift are order- and locale-independent", () => {
  it("registryHash ignores set order and never uses localeCompare", () => {
    forbidLocaleCompare();
    expect(registryHash(REORDERED)).toBe(registryHash(REGISTRY));
    expect(diffRegistries(REGISTRY, REORDERED).changes).toEqual([]);
  });

  it("contract check reports a reorder-only upstream as order drift, with no contract change", async () => {
    const { sources, run, stdout } = memory({
      "upstream/errors.registry.json": JSON.stringify(REGISTRY),
    });
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json")).toBe(0);
    await sources.writeFile("upstream/errors.registry.json", JSON.stringify(REORDERED));
    stdout.length = 0;
    // The vendored file is a copy of the source: a pull would rewrite it, so check says so.
    expect(await run("contract", "check")).toBe(1);
    expect(stdout.join("\n")).toContain("(formatting or order only)");
    // A version bump with no contract change is still drift (the vendored copy is outdated).
    await sources.writeFile(
      "upstream/errors.registry.json",
      JSON.stringify({ ...REORDERED, version: "1.0.1" }),
    );
    const { findings } = await checkContract(sources);
    expect(findings.map((finding) => finding.message)).toEqual([
      expect.stringContaining("(version 1.0.0 -> 1.0.1, no contract changes)"),
    ]);
  });

  it("the lock lists generated files in code-unit order", async () => {
    forbidLocaleCompare();
    const { sources } = memory({ "upstream/errors.registry.json": JSON.stringify(REGISTRY) });
    const result = await pullContract(sources, {
      from: "upstream/errors.registry.json",
      gen: [
        { lang: "go", file: "internal/Api/errors_gen.go" },
        { lang: "py", file: "app/api_errors.py" },
      ],
    });
    expect(Object.keys(result.lock?.generated ?? {})).toEqual([
      "app/api_errors.py",
      "internal/Api/errors_gen.go",
      "internal/Api/problem.go",
      "internal/Api/problem_release.go",
      "internal/Api/problem_strict.go",
    ]);
  });
});

describe("contract pull of a served public projection", () => {
  it("validates and vendors it", async () => {
    const registry = defineErrors({
      name: "pub-api",
      version: "1.0.0",
      domains: ["auth", "ops"],
      enums: { secret_kind: ["a"] },
      codes: {
        "auth.old": { status: 400, deprecated: { replacedBy: "auth.new", reason: "renamed" } },
        "auth.new": { status: 400 },
        "ops.hidden": {
          status: 500,
          visibility: "internal",
          params: { kind: { type: "enum", enum: "secret_kind" } },
          deprecated: { replacedBy: "ops.other" },
        },
        "ops.other": { status: 500, visibility: "internal" },
      },
    });
    const served = JSON.stringify(toRegistryJson(registry, { public: true }));
    const { sources } = memory({ "served/errors.registry.json": served });
    const result = await pullContract(sources, { from: "served/errors.registry.json" });
    expect(result.issues).toEqual([]);
    expect(result.codes).toBe(7);
    expect(await sources.readFile("errors.registry.json")).not.toMatch(/ops|secret_kind/u);
  });
});

describe("gen errors --check", () => {
  const files = { "errors.registry.json": JSON.stringify(REGISTRY) };
  const goArgs = [
    "gen",
    "errors",
    "--lang",
    "go",
    "--registry",
    "errors.registry.json",
    "--out",
    "internal/apierrors/errors_gen.go",
  ];

  it("passes when every file is up to date (line endings ignored) and writes nothing", async () => {
    const { sources, run, stdout } = memory(files);
    expect(await run(...goArgs)).toBe(0);
    const gen = await sources.readFile("internal/apierrors/errors_gen.go");
    await sources.writeFile("internal/apierrors/errors_gen.go", gen.replaceAll("\n", "\r\n"));
    stdout.length = 0;
    expect(await run(...goArgs, "--check")).toBe(0);
    expect(stdout.join("\n")).toContain("up to date");
    expect(await sources.readFile("internal/apierrors/errors_gen.go")).toContain("\r\n");
  });

  it("fails and names stale or missing files, including the Go runtime", async () => {
    const { sources, run, stderr } = memory(files);
    expect(await run(...goArgs, "--check")).toBe(1);
    expect(stderr.join("\n")).toContain("internal/apierrors/errors_gen.go (missing)");
    expect(await run(...goArgs)).toBe(0);
    await sources.writeFile("internal/apierrors/problem.go", "package apierrors\n");
    stderr.length = 0;
    expect(await run(...goArgs, "--check")).toBe(1);
    const message = stderr.join("\n");
    expect(message).toContain("stale: internal/apierrors/problem.go.");
    expect(message).not.toContain("errors_gen.go");
    // The registry changes: the main file is stale too.
    await sources.writeFile(
      "errors.registry.json",
      JSON.stringify({ ...REGISTRY, version: "1.0.1" }),
    );
    stderr.length = 0;
    expect(await run(...goArgs, "--check")).toBe(1);
    expect(stderr.join("\n")).toContain("internal/apierrors/errors_gen.go");
  });

  it("checks --lang json output (with --public) and needs --out", async () => {
    const { run, stderr } = memory(files);
    const json = ["gen", "errors", "--lang", "json", "--registry", "errors.registry.json"];
    expect(await run(...json, "--out", "out.json")).toBe(0);
    expect(await run(...json, "--out", "out.json", "--check")).toBe(0);
    expect(await run(...json, "--out", "out.json", "--check", "--public")).toBe(1);
    expect(await run(...json, "--check")).toBe(2);
    expect(stderr.join("\n")).toContain("--check compares generated files: pass --out <file>.");
  });
});

describe("contract check --format github paths (CLI-11)", () => {
  it("prefixes finding files with the project's path in the repository", () => {
    const result = {
      findings: [
        { rule: "contract-hash-mismatch", file: "errors.registry.json", message: "differs" },
      ],
      diff: undefined,
    } as const;
    expect(formatContractCheck(result, "github")).toBe(
      "::error file=errors.registry.json::[contract-hash-mismatch] differs",
    );
    expect(formatContractCheck(result, "github", { pathPrefix: "apps/api" })).toBe(
      "::error file=apps/api/errors.registry.json::[contract-hash-mismatch] differs",
    );
  });
});
