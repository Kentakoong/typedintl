import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { loadRegistrySource, parseGitSource } from "../../src/contract/source.js";
import {
  checkContract,
  fileHash,
  parseGenTarget,
  pullContract,
  registryHash,
} from "../../src/contract/vendor.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";
import type { SourceProvider } from "../../src/types.js";

const REGISTRY = {
  name: "shop-api",
  version: "1.0.0",
  domains: [{ id: "auth", owner: "identity", description: "Accounts" }],
  codes: {
    "auth.email_taken": {
      status: 409,
      surface: "field",
      title: "Email taken",
      params: { email: { type: "string", description: "The address" } },
    },
  },
};
const TEXT = `${JSON.stringify(REGISTRY, null, 2)}\n`;

function memory(files: Record<string, string> = {}) {
  const sources = createMemorySourceProvider({ "upstream/errors.registry.json": TEXT, ...files });
  const stdout: string[] = [];
  const stderr: string[] = [];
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

const read = (sources: SourceProvider, file: string) => sources.readFile(file);

/** The parts of a lock the tests edit. */
interface LockJson {
  sha256: string;
  targets: unknown;
  generated: Record<string, string>;
}
const isLockJson = (value: unknown): value is LockJson =>
  typeof value === "object" &&
  value !== null &&
  "generated" in value &&
  typeof value.generated === "object" &&
  value.generated !== null;
async function readLock(sources: SourceProvider): Promise<LockJson> {
  const parsed: unknown = JSON.parse(await read(sources, "errors.registry.lock.json"));
  if (!isLockJson(parsed)) throw new TypeError("not a lock");
  return parsed;
}

/** Points the lock at another source. */
async function relock(sources: SourceProvider, source: string): Promise<void> {
  const text = await read(sources, "errors.registry.lock.json");
  const next = text.replace(/"source": "[^"]*"/u, `"source": ${JSON.stringify(source)}`);
  await sources.writeFile("errors.registry.lock.json", next);
}

const refuseFetch: typeof fetch = () => Promise.reject(new Error("fetched"));

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
/** One target per language, for a pull that only renames their paths. */
const caseTargets = (go: string, json: string, py: string) =>
  [
    { lang: "go", file: `internal/${go}/c.go`, package: "apierr" },
    { lang: "json", file: json },
    { lang: "py", file: `${py}/c.py` },
  ] as const;

async function tempProject(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-contract-test-"));
  tempDirs.push(dir);
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ workspaces: [] }));
  return dir;
}

function edited(change: (registry: typeof REGISTRY) => void): typeof REGISTRY {
  const copy = structuredClone(REGISTRY);
  change(copy);
  return copy;
}

const response = (body: string, init: ResponseInit = {}): Response => new Response(body, init);
const urlOf = (input: string | URL | Request): string => {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
};
const reply =
  (body: string, init: ResponseInit = {}): typeof fetch =>
  () =>
    Promise.resolve(response(body, init));

describe("registryHash", () => {
  it("ignores documentation, key order and defaults", () => {
    const hash = registryHash(REGISTRY);
    expect(hash).toMatch(/^[0-9a-f]{64}$/u);
    const retitled = edited((r) => {
      r.codes["auth.email_taken"].title = "Other";
    });
    const reowned = edited((r) => {
      r.domains = [{ id: "auth", owner: "growth", description: "Accounts" }];
    });
    const redescribed = edited((r) => {
      r.codes["auth.email_taken"].params.email.description = "x";
    });
    expect(registryHash(retitled)).toBe(hash);
    expect(registryHash(reowned)).toBe(hash);
    expect(registryHash(redescribed)).toBe(hash);
    expect(registryHash({ ...REGISTRY, extensions: { "x-acme": 1 } })).toBe(hash);
    expect(
      registryHash({
        codes: { "auth.email_taken": { ...REGISTRY.codes["auth.email_taken"], retryable: false } },
        domains: REGISTRY.domains,
        version: "1.0.0",
        name: "shop-api",
      }),
    ).toBe(hash);
  });

  it("changes with the wire contract", () => {
    const hash = registryHash(REGISTRY);
    const restatused = edited((r) => {
      r.codes["auth.email_taken"].status = 400;
    });
    expect(registryHash(restatused)).not.toBe(hash);
    expect(registryHash({ ...REGISTRY, version: "1.0.1" })).not.toBe(hash);
  });
});

describe("typedintl contract pull", () => {
  it("vendors a JSON registry byte for byte, writes the lock and generates ts", async () => {
    const { sources, run, stdout } = memory();
    const code = await run(
      "contract",
      "pull",
      "--from",
      "upstream/errors.registry.json",
      "--gen",
      "ts:src/errors.registry.ts",
    );
    expect(code).toBe(0);
    expect(await read(sources, "errors.registry.json")).toBe(TEXT);
    const lock: unknown = JSON.parse(await read(sources, "errors.registry.lock.json"));
    expect(lock).toEqual({
      source: "upstream/errors.registry.json",
      sourceSha256: createHash("sha256").update(TEXT).digest("hex"),
      name: "shop-api",
      version: "1.0.0",
      sha256: registryHash(REGISTRY),
      fileSha256: createHash("sha256").update(TEXT).digest("hex"),
      targets: [{ lang: "ts", out: "src/errors.registry.ts" }],
      generated: {
        "src/errors.registry.ts": fileHash(await read(sources, "src/errors.registry.ts")),
      },
    });
    const generated = await read(sources, "src/errors.registry.ts");
    expect(generated).toContain("export const apiErrors = defineErrors(");
    expect(stdout.join("\n")).toContain(
      "Pulled shop-api@1.0.0 (1 code) from upstream/errors.registry.json -> errors.registry.json, src/errors.registry.ts, errors.registry.lock.json",
    );
  });

  it("re-pulls from the lock's source and honours --out and --lock", async () => {
    const { sources, run } = memory();
    await run(
      "contract",
      "pull",
      "--from",
      "upstream/errors.registry.json",
      "--out",
      "c/r.json",
      "--lock",
      "c/r.lock.json",
    );
    await sources.writeFile(
      "upstream/errors.registry.json",
      JSON.stringify({ ...REGISTRY, version: "1.1.0" }),
    );
    expect(await run("contract", "pull", "--out", "c/r.json", "--lock", "c/r.lock.json")).toBe(0);
    expect(JSON.parse(await read(sources, "c/r.lock.json"))).toMatchObject({ version: "1.1.0" });
  });

  it("--frozen and --expect-sha256 refuse a registry with another hash, writing nothing", async () => {
    const { sources, run, stderr } = memory();
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json")).toBe(0);
    const pinned = registryHash(REGISTRY);
    expect(await run("contract", "pull", "--frozen")).toBe(0);
    expect(await run("contract", "pull", "--expect-sha256", `sha256:${pinned}`)).toBe(0);

    const changed = { ...REGISTRY, version: "1.1.0" };
    await sources.writeFile("upstream/errors.registry.json", JSON.stringify(changed));
    expect(await run("contract", "pull", "--frozen")).toBe(1);
    expect(stderr.join("\n")).toContain(`pins ${pinned} (--frozen)`);
    expect(await run("contract", "pull", "--expect-sha256", pinned)).toBe(1);
    expect(stderr.join("\n")).toContain(`not the expected ${pinned} (--expect-sha256)`);
    expect(await read(sources, "errors.registry.json")).toBe(TEXT);
    expect(JSON.parse(await read(sources, "errors.registry.lock.json"))).toMatchObject({
      version: "1.0.0",
      sha256: pinned,
    });

    expect(await run("contract", "pull", "--expect-sha256", registryHash(changed))).toBe(0);
    expect(JSON.parse(await read(sources, "errors.registry.lock.json"))).toMatchObject({
      version: "1.1.0",
    });
  });

  it("a re-pull without --gen regenerates the lock's targets instead of dropping them", async () => {
    const { sources, run } = memory();
    const gen = ["--gen", "ts:src/errors.registry.ts"];
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json", ...gen)).toBe(
      0,
    );
    await sources.writeFile(
      "upstream/errors.registry.json",
      JSON.stringify({ ...REGISTRY, version: "1.1.0" }),
    );
    expect(await run("contract", "pull")).toBe(0);
    const lock: unknown = JSON.parse(await read(sources, "errors.registry.lock.json"));
    expect(lock).toMatchObject({
      version: "1.1.0",
      targets: [{ lang: "ts", out: "src/errors.registry.ts" }],
    });
    expect(await read(sources, "src/errors.registry.ts")).toContain('"1.1.0"');
    expect(await run("contract", "check")).toBe(0);
  });

  it("validates the registry as written, not only its canonical projection", async () => {
    const broken = [
      { ...REGISTRY, codes: { ...REGISTRY.codes, "auth.bad": 5 } },
      { ...REGISTRY, codes: "nope" },
      { ...REGISTRY, domains: "nope" },
    ];
    for (const registry of broken) {
      const { sources, run } = memory({ "bad.json": JSON.stringify(registry) });
      // oxlint-disable-next-line no-await-in-loop -- One registry at a time.
      expect(await run("contract", "pull", "--from", "bad.json")).toBe(1);
      // oxlint-disable-next-line no-await-in-loop -- One registry at a time.
      await expect(read(sources, "errors.registry.json")).rejects.toThrow(/not found/u);
    }

    const { sources, run } = memory();
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json")).toBe(0);
    const bad = JSON.stringify(broken[0]);
    await sources.writeFile("against.json", bad);
    const against = await checkContract(sources, { against: "against.json" });
    expect(against.findings.map((finding) => finding.rule)).toEqual(["contract-registry-invalid"]);
    expect(against.diff).toBeUndefined();

    expect(await run("contract", "diff", "upstream/errors.registry.json", "against.json")).toBe(2);

    await sources.writeFile("errors.registry.json", bad);
    const vendored = await checkContract(sources);
    expect(vendored.findings.map((finding) => finding.rule)).toContain("contract-registry-invalid");
  });

  it("--frozen needs a lock", async () => {
    const { run, stderr } = memory();
    expect(
      await run("contract", "pull", "--from", "upstream/errors.registry.json", "--frozen"),
    ).toBe(2);
    expect(stderr.join("\n")).toContain("--frozen needs errors.registry.lock.json");
  });

  it("writes nothing for an invalid registry", async () => {
    const { sources, run, stderr } = memory({
      "bad.json": JSON.stringify({ ...REGISTRY, codes: { "nope.x": { status: 400 } } }),
    });
    expect(await run("contract", "pull", "--from", "bad.json")).toBe(1);
    expect(stderr.join("\n")).toContain(
      'codes.nope.x: first segment "nope" is not a declared domain',
    );
    await expect(read(sources, "errors.registry.json")).rejects.toThrow(/not found/u);
  });

  it("needs --from without a lock and rejects unsupported sources", async () => {
    const { run, stderr } = memory();
    expect(await run("contract", "pull")).toBe(2);
    expect(await run("contract", "pull", "--from", "http://example.com/r.json")).toBe(2);
    expect(await run("contract", "pull", "--from", "ftp://example.com/r.json")).toBe(2);
    expect(await run("contract", "pull", "--from", "x.json", "--gen", "rust:x.rs")).toBe(2);
    const text = stderr.join("\n");
    expect(text).toContain("Pass --from");
    expect(text).toContain('Unsupported source "http://example.com/r.json"');
    expect(text).toContain('Invalid --gen "rust:x.rs"');
  });

  it("refuses the options of another contract subcommand", async () => {
    const { run, stderr } = memory();
    expect(await run("contract", "pull", "--from", "x.json", "--against", "y.json")).toBe(2);
    expect(await run("contract", "check", "--gen", "ts:x.ts")).toBe(2);
    expect(await run("contract", "check", "--frozen")).toBe(2);
    expect(await run("contract", "diff", "a.json", "b.json", "--lock", "l.json")).toBe(2);
    expect(await run("contract", "diff", "a.json", "b.json", "--path-prefix=web")).toBe(2);
    const text = stderr.join("\n");
    expect(text).toContain('Option "--against" does not apply to "contract pull"');
    expect(text).toContain('Option "--gen" does not apply to "contract check"');
    expect(text).toContain('Option "--frozen" does not apply to "contract check"');
    expect(text).toContain('Option "--lock" does not apply to "contract diff"');
    expect(text).toContain('Option "--path-prefix" does not apply to "contract diff"');
    expect(text).toContain('Run "typedintl contract --help"');
  });

  it("pulls a TypeScript registry module as its canonical projection", async () => {
    const dir = await tempProject();
    await mkdir(path.join(dir, "contract"));
    await writeFile(
      path.join(dir, "contract/errors.mjs"),
      `export const apiErrors = ${JSON.stringify(REGISTRY)};\n`,
    );
    const sources = createDiskSourceProvider(dir);
    const result = await pullContract(sources, { from: "contract/errors.mjs" });
    expect(result.issues).toEqual([]);
    const vendored = await readFile(path.join(dir, "errors.registry.json"), "utf8");
    const parsed: unknown = JSON.parse(vendored);
    expect(parsed).toMatchObject({
      name: "shop-api",
      $schema: "https://unpkg.com/@typedintl/core/schema/errors-registry-1.json",
    });
    expect(result.lock?.sha256).toBe(registryHash(REGISTRY));
  });

  it("keeps paths and outputs inside the workspace root", async () => {
    const dir = await tempProject();
    const outside = await tempProject();
    await writeFile(path.join(outside, "r.json"), TEXT);
    const sources = createDiskSourceProvider(path.join(dir));
    await expect(pullContract(sources, { from: path.join(outside, "r.json") })).rejects.toThrow(
      /resolves outside the workspace root/u,
    );
    await writeFile(path.join(dir, "r.json"), TEXT);
    await expect(
      pullContract(sources, { from: "r.json", out: path.join(outside, "vendored.json") }),
    ).rejects.toThrow(/Output .* resolves outside the workspace root/u);
    const trusted = createDiskSourceProvider(dir, { allowOutsideRoot: true });
    const result = await pullContract(trusted, { from: path.join(outside, "r.json") });
    expect(result.lock?.name).toBe("shop-api");
  });
});

describe("https and git sources", () => {
  it("fetches https JSON and follows https redirects only", async () => {
    const seen: string[] = [];
    const fetchFn: typeof fetch = (input) => {
      const url = urlOf(input);
      seen.push(url);
      if (url.endsWith("/old")) {
        return Promise.resolve(
          response("", { status: 301, headers: { location: "/errors.json" } }),
        );
      }
      if (url.endsWith("/insecure")) {
        return Promise.resolve(
          response("", { status: 302, headers: { location: "http://example.com/errors.json" } }),
        );
      }
      return Promise.resolve(response(TEXT, { status: 200 }));
    };
    const sources = createMemorySourceProvider({});
    const loaded = await loadRegistrySource(sources, "https://example.com/old", { fetch: fetchFn });
    expect(loaded.text).toBe(TEXT);
    expect(seen).toEqual(["https://example.com/old", "https://example.com/errors.json"]);
    await expect(
      loadRegistrySource(sources, "https://example.com/insecure", { fetch: fetchFn }),
    ).rejects.toThrow(/only https URLs are allowed/u);
  });

  it("enforces the size limit, HTTP errors, JSON and credential rules", async () => {
    const sources = createMemorySourceProvider({});
    await expect(
      loadRegistrySource(sources, "https://example.com/r.json", {
        fetch: reply("x".repeat(64)),
        maxBytes: 16,
      }),
    ).rejects.toThrow(/larger than 16 bytes/u);
    const declared = reply("{}", { headers: { "content-length": "999999999" } });
    await expect(
      loadRegistrySource(sources, "https://example.com/r.json", { fetch: declared }),
    ).rejects.toThrow(/larger than/u);
    const missing = reply("", { status: 404 });
    await expect(
      loadRegistrySource(sources, "https://example.com/r.json", { fetch: missing }),
    ).rejects.toThrow(/HTTP 404/u);
    const html = reply("<html>");
    await expect(
      loadRegistrySource(sources, "https://example.com/r.json", { fetch: html }),
    ).rejects.toThrow(/not valid JSON/u);
    await expect(
      loadRegistrySource(sources, "https://user:token@example.com/r.json", { fetch: html }),
    ).rejects.toThrow(/contains credentials/u);
  });

  it("never echoes a fetched body, refuses query credentials, reports a malformed fragment", async () => {
    const sources = createMemorySourceProvider({});
    const secretPage = reply("<html>internal-hostname secret-session-id</html>");
    const error: unknown = await loadRegistrySource(sources, "https://example.com/r.json", {
      fetch: secretPage,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : "";
    expect(message).toMatch(/is not valid JSON/u);
    expect(message).not.toContain("internal-hostname");
    expect(message).not.toContain("<html>");

    for (const spec of [
      "https://example.com/r.json?token=abc",
      "https://example.com/r.json?v=1&access_token=abc",
      "git+https://example.com/api.git?private_token=abc#errors.json",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- One source at a time.
      await expect(loadRegistrySource(sources, spec, { fetch: reply(TEXT) })).rejects.toThrow(
        /contains credentials \(the query parameter/u,
      );
    }
    // A redirect target may carry a signature: only the source as written goes to the lock.
    const signed: typeof fetch = (input) =>
      Promise.resolve(
        urlOf(input).includes("X-Amz-Signature")
          ? response(TEXT, { status: 200 })
          : response("", {
              status: 302,
              headers: { location: "https://cdn.example.com/r.json?X-Amz-Signature=x" },
            }),
      );
    const loaded = await loadRegistrySource(sources, "https://example.com/r.json?v=2", {
      fetch: signed,
    });
    expect(loaded.text).toBe(TEXT);

    expect(() => parseGitSource("git+https://example.com/api.git#bad%zz.json")).toThrow(
      "has a malformed %-escape in its #<path>",
    );
  });

  it("parses git+https sources and rejects unsafe ones", () => {
    expect(parseGitSource("git+https://github.com/acme/api.git#contract/errors.json")).toEqual({
      repo: "https://github.com/acme/api.git",
      ref: undefined,
      file: "contract/errors.json",
    });
    expect(parseGitSource("git+https://github.com/acme/api.git#v1.2.0:errors.json")).toMatchObject({
      ref: "v1.2.0",
      file: "errors.json",
    });
    for (const bad of [
      "git+ssh://github.com/acme/api.git#errors.json",
      "git+https://github.com/acme/api.git",
      "git+https://github.com/acme/api.git#../etc/passwd",
      "git+https://github.com/acme/api.git#/abs.json",
      "git+https://github.com/acme/api.git#-x:errors.json",
      "git+https://me:pw@github.com/acme/api.git#errors.json",
    ]) {
      expect(() => parseGitSource(bad)).toThrow(/git\+https|file path|branch or tag|credentials/u);
    }
  });
});

async function pulled(ts = "ts:src/errors.registry.ts") {
  const project = memory();
  await project.run(
    "contract",
    "pull",
    "--from",
    "upstream/errors.registry.json",
    "--gen",
    ts,
    "--gen",
    "json:public/errors.json",
  );
  project.stdout.length = 0;
  return project;
}

describe("typedintl contract check", () => {
  it("passes when the vendored registry and generated files match the lock", async () => {
    const { run, stdout } = await pulled();
    expect(await run("contract", "check")).toBe(0);
    expect(stdout.join("\n")).toBe("The contract is in sync with its lock.");
  });

  it("ignores documentation edits but fails on contract edits", async () => {
    const { sources, run, stdout } = await pulled();
    const doc = structuredClone(REGISTRY);
    doc.codes["auth.email_taken"].title = "Retitled";
    await sources.writeFile("errors.registry.json", JSON.stringify(doc));
    // The hash ignores titles, but both generated files hold them, so both are stale.
    expect(await run("contract", "check")).toBe(1);
    const stale = stdout.join("\n");
    expect(stale).toContain("[contract-generated-stale] public/errors.json is stale");
    expect(stale).toContain("[contract-generated-stale] src/errors.registry.ts is stale");
    stdout.length = 0;
    await sources.writeFile(
      "errors.registry.json",
      JSON.stringify({ ...REGISTRY, version: "1.0.1" }),
    );
    expect(await run("contract", "check")).toBe(1);
    const text = stdout.join("\n");
    expect(text).toContain("[contract-hash-mismatch]");
    expect(text).toContain(
      "[contract-lock-mismatch] errors.registry.lock.json records shop-api@1.0.0",
    );
  });

  it("a TypeScript target keeps titles by default and records nothing extra", async () => {
    const { sources, run, stdout } = await pulled("ts:src/errors.registry.ts");
    expect(await sources.readFile("src/errors.registry.ts")).toContain('"title":"Email taken"');
    const lock: unknown = JSON.parse(await sources.readFile("errors.registry.lock.json"));
    expect(lock).toMatchObject({
      targets: [
        { lang: "ts", out: "src/errors.registry.ts" },
        { lang: "json", out: "public/errors.json" },
      ],
    });
    expect(JSON.stringify(lock)).not.toContain("titles");
    expect(await run("contract", "check")).toBe(0);
    const doc = structuredClone(REGISTRY);
    doc.codes["auth.email_taken"].title = "Retitled";
    await sources.writeFile("errors.registry.json", JSON.stringify(doc));
    stdout.length = 0;
    expect(await run("contract", "check")).toBe(1);
    expect(stdout.join("\n")).toContain(
      "[contract-generated-stale] src/errors.registry.ts is stale",
    );
  });

  it("a no-titles TypeScript target drops titles, records it, and regenerates the same way", async () => {
    const { sources, run, stdout } = await pulled("ts:src/errors.registry.ts,no-titles");
    expect(await sources.readFile("src/errors.registry.ts")).not.toContain('"title"');
    expect(JSON.parse(await sources.readFile("errors.registry.lock.json"))).toMatchObject({
      targets: [{ lang: "ts", out: "src/errors.registry.ts", titles: false }, { lang: "json" }],
    });
    expect(await run("contract", "check")).toBe(0);
    // A later pull without --gen keeps the recorded choice.
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json")).toBe(0);
    expect(await sources.readFile("src/errors.registry.ts")).not.toContain('"title"');
    stdout.length = 0;
    // A title edit leaves the module as generated, so only the JSON projection is stale.
    const doc = structuredClone(REGISTRY);
    doc.codes["auth.email_taken"].title = "Retitled";
    await sources.writeFile("errors.registry.json", JSON.stringify(doc));
    expect(await run("contract", "check")).toBe(1);
    expect(stdout.join("\n")).not.toContain("src/errors.registry.ts is stale");
  });

  it.each(["json:public/errors.json,no-titles", "ts:src/errors.registry.ts,titles"])(
    "--gen %s is refused: no-titles is for ts only, and titles is no longer an option",
    async (spec) => {
      const project = memory();
      expect(
        await project.run(
          "contract",
          "pull",
          "--from",
          "upstream/errors.registry.json",
          "--gen",
          spec,
        ),
      ).toBe(2);
    },
  );

  it("reports edited and missing generated files", async () => {
    const { sources, run } = await pulled();
    const generated = await read(sources, "src/errors.registry.ts");
    await sources.writeFile(
      "src/errors.registry.ts",
      generated.replace("apiErrors", "otherErrors"),
    );
    const result = await checkContract(sources);
    expect(result.findings.map((finding) => finding.rule)).toEqual(["contract-generated-stale"]);
    await sources.writeFile("src/errors.registry.ts", `${generated}\n// tweak\n`);
    expect((await checkContract(sources)).findings[0]?.rule).toBe("contract-generated-stale");
    await sources.writeFile("src/errors.registry.ts", generated.replaceAll("\n", "\r\n"));
    expect((await checkContract(sources)).findings).toEqual([]);
    const zero = `sha256:${"0".repeat(64)}`;
    const lock = await readLock(sources);
    lock.generated["src/errors.registry.ts"] = zero;
    await sources.writeFile("errors.registry.lock.json", JSON.stringify(lock));
    expect((await checkContract(sources)).findings.map((finding) => finding.rule)).toEqual([
      "contract-generated-modified",
    ]);
    lock.generated["gone.go"] = zero;
    await sources.writeFile("errors.registry.lock.json", JSON.stringify(lock));
    const findings = (await checkContract(sources)).findings;
    expect(findings.map((finding) => [finding.rule, finding.file])).toEqual([
      ["contract-generated-modified", "src/errors.registry.ts"],
      ["contract-lock-mismatch", "gone.go"],
    ]);
    expect(findings[1]?.message).toMatch(/no target/u);
    expect(await run("contract", "check", "--format", "github")).toBe(1);
  });

  it("regenerates every recorded target: deleting lock entries cannot hide a tampered file", async () => {
    const { sources, run } = memory();
    const go = "internal/apierrors/errors_gen.go";
    await run("contract", "pull", "--from", "upstream/errors.registry.json", "--gen", `go:${go}`);
    const runtime = "internal/apierrors/problem.go";
    await sources.writeFile(runtime, "package apierrors\n// backdoor\n");
    const lock = await readLock(sources);
    expect(lock.targets).toEqual([{ lang: "go", out: go, package: "apierrors" }]);
    delete lock.generated[runtime];
    await sources.writeFile("errors.registry.lock.json", JSON.stringify(lock));
    const findings = (await checkContract(sources)).findings;
    expect(findings.map((finding) => [finding.rule, finding.file])).toEqual([
      ["contract-generated-stale", runtime],
      ["contract-lock-mismatch", runtime],
    ]);
    expect(findings[1]?.message).toMatch(/not list/u);
    // Removing every generated entry is caught too.
    lock.generated = {};
    await sources.writeFile("errors.registry.lock.json", JSON.stringify(lock));
    const rules = (await checkContract(sources)).findings.map((finding) => finding.rule);
    expect(rules).toContain("contract-generated-stale");
    expect(rules.filter((rule) => rule === "contract-lock-mismatch")).toHaveLength(4);
  });

  it("reports a missing lock or registry and an invalid registry", async () => {
    const { run, stdout, sources } = memory();
    expect(await run("contract", "check", "--format", "json")).toBe(1);
    const report: unknown = JSON.parse(stdout.join("\n"));
    expect(report).toMatchObject({
      passed: false,
      findings: [{ rule: "contract-lock-missing" }, { rule: "contract-registry-missing" }],
    });
    await run("contract", "pull", "--from", "upstream/errors.registry.json");
    await sources.writeFile("errors.registry.json", "{ nope");
    expect((await checkContract(sources)).findings[0]?.rule).toBe("contract-registry-invalid");
    await sources.writeFile("errors.registry.json", JSON.stringify({ ...REGISTRY, version: "x" }));
    expect((await checkContract(sources)).findings[0]?.message).toContain(
      "version: must be a semver",
    );
  });

  it("--against shows drift with the classified changes", async () => {
    const { sources, run, stdout } = await pulled();
    expect(await run("contract", "check", "--against", "upstream/errors.registry.json")).toBe(0);
    const next = structuredClone(REGISTRY) as Record<string, unknown> & typeof REGISTRY;
    (next.codes as Record<string, unknown>)["auth.locked"] = { status: 423 };
    await sources.writeFile(
      "upstream/errors.registry.json",
      JSON.stringify({ ...next, version: "1.1.0" }),
    );
    stdout.length = 0;
    expect(await run("contract", "check", "--against", "upstream/errors.registry.json")).toBe(1);
    const text = stdout.join("\n");
    expect(text).toContain(
      "[contract-drift] errors.registry.json differs from upstream/errors.registry.json (1 change(s), minor)",
    );
    expect(text).toContain("codes.auth.locked: added code");
    stdout.length = 0;
    await run(
      "contract",
      "check",
      "--against",
      "upstream/errors.registry.json",
      "--format",
      "github",
    );
    expect(stdout.join("\n")).toContain("::error file=errors.registry.json::[contract-drift]");
    expect(stdout.join("\n")).toContain("::notice::[minor] codes.auth.locked: added code");
  });

  it("compares with the lock's local source when --against is omitted", async () => {
    const { sources, run, stdout } = await pulled();
    expect((await checkContract(sources)).against).toBe("upstream/errors.registry.json");
    await sources.writeFile(
      "upstream/errors.registry.json",
      JSON.stringify({ ...REGISTRY, version: "1.0.1" }),
    );
    expect(await run("contract", "check")).toBe(1);
    expect(stdout.join("\n")).toContain(
      "[contract-drift] errors.registry.json differs from upstream/errors.registry.json",
    );
    // A local source that no longer exists is skipped (only an explicit --against must load).
    await relock(sources, "gone/errors.registry.json");
    expect((await checkContract(sources)).findings).toEqual([]);
  });

  it("never fetches a network source implicitly", async () => {
    const { sources } = await pulled();
    await relock(sources, "https://example.com/errors.registry.json");
    const viaHttps = await checkContract(sources, { fetch: refuseFetch });
    expect(viaHttps).toEqual({ findings: [], diff: undefined });
    await relock(sources, "git+https://github.com/acme/api.git#errors.registry.json");
    const viaGit = await checkContract(sources, { fetch: refuseFetch });
    expect(viaGit).toEqual({ findings: [], diff: undefined });
  });

  it("--against reports documentation differences as drift: a pull would change the file", async () => {
    const { sources, run, stdout } = await pulled();
    const doc = structuredClone(REGISTRY);
    doc.codes["auth.email_taken"].title = "Retitled";
    doc.codes["auth.email_taken"].params.email.description = "Other";
    await sources.writeFile("upstream/errors.registry.json", JSON.stringify(doc));
    const result = await checkContract(sources, { against: "upstream/errors.registry.json" });
    expect(result.findings.map((finding) => finding.rule)).toEqual(["contract-drift"]);
    expect(result.diff?.level).toBe("patch");
    expect(await run("contract", "check", "--against", "upstream/errors.registry.json")).toBe(1);
    const text = stdout.join("\n");
    expect(text).toContain("2 change(s), patch");
    expect(text).toContain("codes.auth.email_taken.title");
  });

  it("uses one hash: the lock and every generated header carry registryHash", async () => {
    const { sources, run } = memory();
    await run(
      "contract",
      "pull",
      "--from",
      "upstream/errors.registry.json",
      "--gen",
      "ts:src/errors.registry.ts",
      "--gen",
      "go:internal/apierrors/errors_gen.go",
      "--gen",
      "py:app/api_errors.py",
    );
    const hash = registryHash(REGISTRY);
    expect((await readLock(sources)).sha256).toBe(hash);
    const files = [
      "src/errors.registry.ts",
      "internal/apierrors/errors_gen.go",
      "app/api_errors.py",
    ];
    for (const text of await Promise.all(files.map((file) => read(sources, file)))) {
      expect(text).toContain(`shop-api@1.0.0 sha256:${hash}`);
    }
  });
});

describe("contract pull --gen go: / py:", () => {
  it("parses go and py targets", () => {
    expect(parseGenTarget("go:internal/apierrors/errors_gen.go,package=billing")).toEqual({
      lang: "go",
      file: "internal/apierrors/errors_gen.go",
      package: "billing",
    });
    expect(parseGenTarget("py:app/api_errors.py")).toEqual({
      lang: "py",
      file: "app/api_errors.py",
    });
    expect(
      parseGenTarget("go:x/contract_gen.go,package=apierr,runtime=none,code-type=Code"),
    ).toEqual({
      lang: "go",
      file: "x/contract_gen.go",
      package: "apierr",
      runtime: "none",
      codeType: "Code",
    });
    expect(parseGenTarget("go:x.go,runtime=none,params=none")).toEqual({
      lang: "go",
      file: "x.go",
      runtime: "none",
      params: "none",
    });
    // go-type mappings: ;-separated, or the option repeated; recorded by param type.
    const mapped = {
      lang: "go",
      file: "x.go",
      runtime: "none",
      goTypes: {
        datetime: "time.Time",
        duration_seconds: "time.Duration",
        money: "example.com/acme/types.MoneyMinor",
      },
    };
    expect(
      parseGenTarget(
        "go:x.go,runtime=none,go-type=money=example.com/acme/types.MoneyMinor;datetime=time.Time;duration_seconds=time.Duration",
      ),
    ).toEqual(mapped);
    expect(
      parseGenTarget(
        "go:x.go,go-type=duration_seconds=time.Duration,runtime=none,go-type=datetime=time.Time;money=example.com/acme/types.MoneyMinor",
      ),
    ).toEqual(mapped);
    expect(parseGenTarget("py:app/contract.py,runtime=none")).toEqual({
      lang: "py",
      file: "app/contract.py",
      runtime: "none",
    });
    for (const bad of [
      "ts:x.ts,package=a",
      "go:x.go,package=func",
      "go:x.go,pkg=a",
      "go:",
      "ts:x.ts,runtime=none",
      "go:x.go,runtime=lean",
      "go:x.go,code-type=Code",
      "go:x.go,runtime=none,code-type=func",
      "py:x.py,runtime=none,code-type=Code",
      "go:x.go,params=none",
      "go:x.go,runtime=none,params=full",
      "py:x.py,runtime=none,params=none",
      "go:x.go,go-type=datetime=time.Time",
      "py:x.py,runtime=none,go-type=datetime=time.Time",
      "go:x.go,runtime=none,params=none,go-type=datetime=time.Time",
      "go:x.go,runtime=none,go-type=enum=string",
      "go:x.go,runtime=none,go-type=datetime=func",
      "go:x.go,runtime=none,go-type=datetime=time.Time;datetime=string",
    ]) {
      expect(() => parseGenTarget(bad)).toThrow(/Invalid --gen/u);
    }
  });

  it("a runtime=none target generates and locks one file, and regenerates the same way", async () => {
    const { sources, run, stdout } = memory();
    const go = "internal/apierr/contract_gen.go";
    expect(
      await run(
        "contract",
        "pull",
        "--from",
        "upstream/errors.registry.json",
        "--gen",
        `go:${go},package=apierr,runtime=none,code-type=Code`,
        "--gen",
        "py:app/contract.py,runtime=none",
      ),
    ).toBe(0);
    const lock = await readLock(sources);
    expect(lock.targets).toEqual([
      { lang: "go", out: go, package: "apierr", runtime: "none", codeType: "Code" },
      { lang: "py", out: "app/contract.py", runtime: "none" },
    ]);
    expect(Object.keys(lock.generated).toSorted()).toEqual(["app/contract.py", go]);
    expect(await read(sources, go)).not.toContain("func New");
    expect(await read(sources, "app/contract.py")).not.toContain("def problem_response");
    await expect(sources.readFile("internal/apierr/problem.go")).rejects.toThrow(/not found/u);
    stdout.length = 0;
    expect(await run("contract", "check")).toBe(0);
    // A later pull without --gen keeps the recorded options.
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json")).toBe(0);
    expect(await read(sources, go)).not.toContain("func New");
    expect(await run("contract", "check")).toBe(0);
  });

  it("a switch to runtime=none removes the runtime files, and check flags any left", async () => {
    const { sources, run, stdout, stderr } = memory();
    const go = "internal/apierr/contract_gen.go";
    const from = ["contract", "pull", "--from", "upstream/errors.registry.json"] as const;
    expect(await run(...from, "--gen", `go:${go},package=apierr`)).toBe(0);
    const runtime = ["problem.go", "problem_strict.go", "problem_release.go"].map(
      (name) => `internal/apierr/${name}`,
    );
    const original = await read(sources, runtime[0] ?? "");
    // A changed runtime file is its owner's: it stays, with a warning.
    await sources.writeFile(runtime[2] ?? "", `${original}// kept\n`);
    stdout.length = 0;
    expect(await run(...from, "--gen", `go:${go},package=apierr,runtime=none`)).toBe(0);
    expect(stdout.at(-1)).toBe(`Removed ${runtime[0]}, ${runtime[1]} (no longer generated)`);
    expect(stderr.join("\n")).toContain(
      `left in place (changed since, or not a file a pull deletes): ${runtime[2]}`,
    );
    await expect(sources.readFile(runtime[0] ?? "")).rejects.toThrow(/not found/u);
    expect(await read(sources, runtime[2] ?? "")).toContain("// kept");
    // The package would not compile with it: check says so.
    stdout.length = 0;
    expect(await run("contract", "check")).toBe(1);
    expect(stdout.join("\n")).toContain(`[contract-generated-stray] ${runtime[2]}`);
    await sources.deleteFile?.(runtime[2] ?? "");
    expect(await run("contract", "check")).toBe(0);
    // A file of the service's own next to it is not the contract's business.
    await sources.writeFile(runtime[0] ?? "", "package apierr\n");
    expect(await run("contract", "check")).toBe(0);
  });

  it("deletes only what the previous lock's targets generated, inside the root", async () => {
    const dir = await tempProject();
    const outside = await tempProject();
    const precious = "precious\n";
    await writeFile(path.join(dir, "r.json"), TEXT);
    await mkdir(path.join(dir, ".git"));
    await mkdir(path.join(dir, "real"));
    await writeFile(path.join(outside, "precious.txt"), precious);
    for (const file of ["notes.txt", "own.txt", ".git/HEAD", "real/precious.txt"]) {
      // oxlint-disable-next-line no-await-in-loop -- Setup, in order.
      await writeFile(path.join(dir, file), precious);
    }
    await symlink(path.join(dir, "own.txt"), path.join(dir, "link.txt"));
    await symlink(path.join(dir, "real"), path.join(dir, "od"));
    const trusted = createDiskSourceProvider(dir, { allowOutsideRoot: true });
    const gen = [
      { lang: "go", file: "internal/apierr/c.go", package: "apierr", runtime: "none" },
    ] as const;
    const options = { from: "r.json", gen };
    expect((await pullContract(trusted, options)).issues).toEqual([]);
    // A hand-made lock: targets and generated entries that name files a pull must never delete,
    // each with the file's right hash.
    const lockFile = path.join(dir, "errors.registry.lock.json");
    const lock: unknown = JSON.parse(await readFile(lockFile, "utf8"));
    if (!isLockJson(lock)) throw new TypeError("not a lock");
    const traps = [
      "notes.txt",
      ".git/HEAD",
      "../" + path.basename(outside) + "/precious.txt",
      path.join(outside, "precious.txt"),
      "link.txt",
      "od/precious.txt",
      "errors.registry.json",
      "errors.registry.lock.json",
    ];
    const hash = fileHash(precious);
    const crafted = {
      ...lock,
      targets: [
        ...(Array.isArray(lock.targets) ? (lock.targets as unknown[]) : []),
        ...traps.map((out) => ({ lang: "json", out })),
      ],
      generated: {
        ...lock.generated,
        ...Object.fromEntries([...traps, "own.txt"].map((file) => [file, hash])),
      },
    };
    await writeFile(lockFile, `${JSON.stringify(crafted, null, 2)}\n`);
    const result = await pullContract(trusted, options);
    expect(result.issues).toEqual([]);
    expect(result.removed).toEqual([]);
    for (const file of ["notes.txt", "own.txt", ".git/HEAD", "real/precious.txt"]) {
      // oxlint-disable-next-line no-await-in-loop -- One file at a time.
      expect(await readFile(path.join(dir, file), "utf8")).toBe(precious);
    }
    expect(await readFile(path.join(outside, "precious.txt"), "utf8")).toBe(precious);
    expect(await readFile(path.join(dir, "errors.registry.json"), "utf8")).toBe(TEXT);
    // A free-form generated entry is never a candidate; the others are left over, not thrown.
    expect(result.leftover).not.toContain("own.txt");
    expect(result.leftover).toEqual(
      expect.arrayContaining(["notes.txt", ".git/HEAD", "link.txt", "od/precious.txt"]),
    );
  });

  it("keeps what it writes when a target changes only case or Unicode normalization", async () => {
    const dir = await tempProject();
    await writeFile(path.join(dir, "r.json"), TEXT);
    const sources = createDiskSourceProvider(dir);
    const nfc = "caf\u00E9";
    const pull = (go: string, json: string, py: string) =>
      pullContract(sources, { from: "r.json", gen: caseTargets(go, json, py) });
    expect((await pull("ApiErr", "Pub.json", nfc)).issues).toEqual([]);
    // On macOS and Windows each new path names the file just written over the old one.
    const result = await pull("apierr", "pub.json", nfc.normalize("NFD"));
    expect(result.issues).toEqual([]);
    expect(result.removed).toEqual([]);
    const kept = ["c.go", "problem.go", "problem_strict.go", "problem_release.go"].map(
      (name) => `internal/apierr/${name}`,
    );
    for (const file of [...kept, "pub.json", `${nfc.normalize("NFD")}/c.py`]) {
      // oxlint-disable-next-line no-await-in-loop -- One file at a time.
      await expect(sources.readFile(file)).resolves.toMatch(/\S/u);
    }
    expect((await checkContract(sources)).findings).toEqual([]);
  });

  it("never deletes the registry a pull writes, though a previous target generated it", async () => {
    const sources = createMemorySourceProvider({ "upstream/errors.registry.json": TEXT });
    const from = "upstream/errors.registry.json";
    const json = [{ lang: "json", file: "errors.registry.json" }] as const;
    expect(
      (await pullContract(sources, { from, out: "vendor/old.json", gen: json })).issues,
    ).toEqual([]);
    const go = [{ lang: "go", file: "internal/apierr/c.go", package: "apierr" }] as const;
    const result = await pullContract(sources, { from, gen: go });
    expect(result.removed).toEqual([]);
    expect(await sources.readFile("errors.registry.json")).toBe(TEXT);
    expect((await checkContract(sources)).findings).toEqual([]);
  });

  it("records params=none and go-type in the lock, and regenerates the same way", async () => {
    const { sources, run, stderr } = memory();
    const lean = "internal/apierr/contract_gen.go";
    const mapped = "internal/billing/contract_gen.go";
    expect(
      await run(
        "contract",
        "pull",
        "--from",
        "upstream/errors.registry.json",
        "--gen",
        `go:${lean},package=apierr,runtime=none,params=none`,
        "--gen",
        `go:${mapped},package=billing,runtime=none,go-type=money=example.com/acme/types.MoneyMinor;datetime=time.Time`,
      ),
    ).toBe(0);
    const goTypes = { datetime: "time.Time", money: "example.com/acme/types.MoneyMinor" };
    const lock = await readLock(sources);
    expect(lock.targets).toEqual([
      { lang: "go", out: lean, package: "apierr", runtime: "none", params: "none" },
      { lang: "go", out: mapped, package: "billing", runtime: "none", goTypes },
    ]);
    expect(await read(sources, lean)).not.toMatch(/Params struct|^type (DateTime|Money) /mu);
    expect(await run("contract", "check")).toBe(0);
    // A later pull without --gen keeps the recorded options.
    expect(await run("contract", "pull", "--from", "upstream/errors.registry.json")).toBe(0);
    expect((await readLock(sources)).targets).toEqual(lock.targets);
    expect(await run("contract", "check")).toBe(0);
    // A lock whose options do not fit is refused, not regenerated another way.
    const text = await read(sources, "errors.registry.lock.json");
    const refused = async (bad: string): Promise<string> => {
      await sources.writeFile(
        "errors.registry.lock.json",
        text.replace('"datetime": "time.Time"', bad),
      );
      stderr.length = 0;
      expect(await run("contract", "check")).not.toBe(0);
      return stderr.join("\n");
    };
    expect(await refused('"datetime": "func"')).toContain("bad targets entry");
    expect(await refused('"enum": "string"')).toContain("bad targets entry");
  });

  it("records the Go package (runtime included) and the Python module in the lock", async () => {
    const { sources, run, stdout } = memory();
    const go = "internal/billing/errors_gen.go";
    expect(
      await run(
        "contract",
        "pull",
        "--from",
        "upstream/errors.registry.json",
        "--gen",
        `go:${go},package=billing`,
        "--gen",
        "py:app/api_errors.py",
      ),
    ).toBe(0);
    const lock = await read(sources, "errors.registry.lock.json");
    const hashed = [...lock.matchAll(/"([^"]+)": "sha256:/gu)].map((match) => match[1]);
    expect(hashed).toEqual([
      "app/api_errors.py",
      go,
      "internal/billing/problem.go",
      "internal/billing/problem_release.go",
      "internal/billing/problem_strict.go",
    ]);
    expect(await read(sources, go)).toContain("package billing");
    expect(await read(sources, "internal/billing/problem.go")).toContain("package billing");
    stdout.length = 0;
    expect(await run("contract", "check")).toBe(0);

    // The registry changes: every re-generated file is stale.
    const doc = structuredClone(REGISTRY);
    doc.codes["auth.email_taken"].title = "Retitled";
    await sources.writeFile("errors.registry.json", JSON.stringify(doc));
    const stale = (await checkContract(sources)).findings
      .filter((finding) => finding.rule === "contract-generated-stale")
      .map((finding) => finding.file);
    expect(stale).toEqual([go, "app/api_errors.py"]);

    // An edited runtime file is reported.
    await sources.writeFile("errors.registry.json", TEXT);
    const runtime = await read(sources, "internal/billing/problem.go");
    await sources.writeFile("internal/billing/problem.go", `${runtime}\n// tweak\n`);
    expect((await checkContract(sources)).findings).toMatchObject([
      { rule: "contract-generated-stale", file: "internal/billing/problem.go" },
    ]);
  });
});
