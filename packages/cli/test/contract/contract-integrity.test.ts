import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { diffRegistries } from "../../src/contract/diff.js";
import { importRegistry } from "../../src/contract/import-registry.js";
import { loadRegistrySource } from "../../src/contract/source.js";
import { checkContract, pullContract, registryHash } from "../../src/contract/vendor.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

type Json = Record<string, unknown>;
const UPSTREAM = "upstream/core.json";

/** A code-list v3 registry as a Go backend writes it: no contractVersion, a session effect. */
function codeList(change: (codes: Json[]) => void = () => {}): Json {
  const codes: Json[] = [
    {
      code: "team.denied",
      origin: "auth",
      status: 403,
      title: "Denied",
      params: { grantedBy: { type: "enum", enum: "role_grantor" } },
      surface: "toast",
      since: "2026-09",
      legacyNumericCodes: [3000],
      sessionEffect: "refused",
    },
    {
      code: "team.expired",
      origin: "server",
      status: 410,
      title: "Expired",
      params: {},
      surface: "toast",
      since: "2026-09",
      legacyNumericCodes: [3001],
      sessionEffect: "none",
    },
  ];
  change(codes);
  return {
    version: 3,
    domains: [{ id: "team" }],
    enums: { role_grantor: ["owner", "manager"] },
    codes,
    retired: [],
  };
}
const text = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null;
const obj = (value: unknown): Json => (isJson(value) ? value : {});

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
    lock: async (): Promise<Json> =>
      obj(JSON.parse(await sources.readFile("errors.registry.lock.json"))),
    vendored: async (): Promise<Json> =>
      obj(JSON.parse(await sources.readFile("errors.registry.json"))),
  };
}

describe("the code-list conversion keeps the source as it is", () => {
  it("adds no transport codes and keeps the source order of enum values", () => {
    const { registry, issues } = importRegistry(codeList(), { from: "code-list-v3" });
    expect(issues).toEqual([]);
    expect(Object.keys(obj(registry["codes"]))).toEqual(["team.denied", "team.expired"]);
    expect(registry["domains"]).toEqual([{ id: "team" }]);
    expect(obj(registry["enums"])["role_grantor"]).toEqual(["owner", "manager"]);
    // The contract hash is unchanged: it reads the canonical form, transport codes merged in.
    expect(registryHash(registry)).toBe(
      registryHash({
        ...registry,
        enums: {
          role_grantor: ["manager", "owner"],
        },
      }),
    );
  });

  it("keeps a transport code the source defines, and import-registry --from typedintl adds none", () => {
    const source = codeList((codes) => {
      codes.push({ code: "network.offline", origin: "client", status: 0, title: "Offline" });
    });
    source["domains"] = [{ id: "team" }, { id: "network" }];
    const { registry } = importRegistry(source, { from: "code-list-v3" });
    expect(Object.keys(obj(registry["codes"]))).toEqual([
      "network.offline",
      "team.denied",
      "team.expired",
    ]);
    const canonical = importRegistry(
      { name: "a", version: "1.0.0", domains: ["a"], codes: { "a.b": { status: 400 } } },
      { from: "typedintl" },
    );
    expect(Object.keys(obj(canonical.registry["codes"]))).toEqual(["a.b"]);
    expect(canonical.codes).toBe(1);
  });

  it("warns once about unknown code fields it carries into each code's x-code-list", () => {
    const { registry, warnings } = importRegistry(codeList(), {
      from: "code-list-v3",
      version: "1.0.0",
    });
    expect(warnings).toEqual([
      'kept unknown code fields in each code\'s "x-code-list": sessionEffect (2 codes)',
    ]);
    const codes = obj(registry["codes"]);
    expect(obj(codes["team.denied"])["x-code-list"]).toEqual({ sessionEffect: "refused" });
    expect(obj(codes["team.expired"])["x-code-list"]).toEqual({ sessionEffect: "none" });
    expect(obj(obj(registry["extensions"])["x-code-list"])["fields"]).toBeUndefined();
  });

  it("explains what a registry file looks like when the JSON is not one", async () => {
    const sources = createMemorySourceProvider({ "codes.json": '{ "ErrDenied": 3000 }' });
    await expect(loadRegistrySource(sources, "codes.json")).rejects.toThrow(
      /codes\.json is not an error registry: expected a typedintl registry .* or a code-list v3 registry .*export it as JSON/u,
    );
  });
});

describe("contract pull: hashes of the source and of the vendored file", () => {
  it("records the source file's SHA-256 next to the vendored file's and the contract hash", async () => {
    const source = text(codeList());
    const run = cli({ [UPSTREAM]: source });
    expect(await run.run("contract", "pull", "--from", UPSTREAM)).toBe(0);
    const vendoredText = await run.sources.readFile("errors.registry.json");
    expect(await run.lock()).toMatchObject({
      source: UPSTREAM,
      sourceFormat: "code-list-v3",
      sourceSha256: sha256(source),
      fileSha256: sha256(vendoredText),
      sha256: registryHash(JSON.parse(vendoredText)),
    });
    // One warning for the unknown field, none for the version (it is derived).
    expect(run.stderr).toEqual([
      expect.stringContaining('kept unknown code fields in each code\'s "x-code-list"'),
    ]);
  });

  it("--keep-source vendors the source bytes too, and check holds them to the lock", async () => {
    const source = text(codeList());
    const run = cli({ [UPSTREAM]: source });
    expect(
      await run.run("contract", "pull", "--from", UPSTREAM, "--keep-source", "vendor/core.json"),
    ).toBe(0);
    expect(await run.sources.readFile("vendor/core.json")).toBe(source);
    expect(await run.lock()).toMatchObject({
      sourceFile: "vendor/core.json",
      sourceSha256: sha256(source),
    });
    expect(await run.run("contract", "check")).toBe(0);
    await run.sources.writeFile("vendor/core.json", source.replace("refused", "logout"));
    expect(await run.run("contract", "check")).toBe(1);
    expect(run.stdout.at(-1)).toContain("[contract-hash-mismatch] vendor/core.json does not match");
  });

  it("--frozen refuses a source whose bytes changed, even when the conversion is the same", async () => {
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    await pullContract(sources, { from: UPSTREAM, keepSource: "vendor/core.json" });
    // Reformatted: the same registry, other bytes; the kept copy must not be rewritten.
    await sources.writeFile(UPSTREAM, JSON.stringify(codeList()));
    const refused = await pullContract(sources, { frozen: true });
    expect(refused.issues.map((issue) => issue.path)).toEqual(["sourceSha256"]);
    expect(await sources.readFile("vendor/core.json")).toBe(text(codeList()));
  });

  it("hashes the source and the kept file with line endings normalized", async () => {
    const lf = text(codeList());
    const sources = createMemorySourceProvider({ [UPSTREAM]: lf.replaceAll("\n", "\r\n") });
    const pulledLock = await pullContract(sources, {
      from: UPSTREAM,
      keepSource: "vendor/core.json",
    });
    expect(pulledLock.lock?.sourceSha256).toBe(sha256(lf));
    // A checkout that turned the kept file (or the vendored one) into LF, or back into CRLF.
    await sources.writeFile("vendor/core.json", lf);
    expect((await checkContract(sources)).findings).toEqual([]);
    const vendored = await sources.readFile("errors.registry.json");
    await sources.writeFile("errors.registry.json", vendored.replaceAll("\n", "\r\n"));
    expect((await checkContract(sources)).findings).toEqual([]);
  });

  it("counts the codes it wrote and lists every source form when there is no --from", async () => {
    const run = cli({ [UPSTREAM]: text(codeList()) });
    expect(await run.run("contract", "pull", "--from", UPSTREAM)).toBe(0);
    expect(run.stdout.at(-1)).toMatch(/^Pulled errors@1\.0\.0 \(2 codes\) from /u);
    await expect(pullContract(createMemorySourceProvider({}), {})).rejects.toThrow(
      "<repo path>#<ref>:<path>",
    );
  });

  it("--keep-source needs a source read as a file", async () => {
    const run = cli({
      "src/errors.ts": 'export default { name: "a", version: "1.0.0", domains: [], codes: {} };',
    });
    expect(
      await run.run("contract", "pull", "--from", "src/errors.ts", "--keep-source", "k.json"),
    ).not.toBe(0);
  });
});

/** A one-code registry at `version` whose derived-version mark is `mark`. */
const oneCode = (version: string, mark: unknown) => ({
  name: "a",
  version,
  domains: ["a"],
  codes: { "a.b": { status: 400 } },
  extensions: { "x-code-list": { versionDerived: mark } },
});

/** {@link oneCode} at an explicit `version` that carries a mark naming it, as a file. */
const marked = (version: string): string =>
  text({
    ...oneCode(version, version),
    extensions: { "x-code-list": { schemaVersion: 3, versionDerived: version } },
  });

/** A project that pulled {@link codeList}, its output cleared. */
async function pulled() {
  const run = cli({ [UPSTREAM]: text(codeList()) });
  await run.run("contract", "pull", "--from", UPSTREAM);
  run.stdout.length = 0;
  return run;
}

/** {@link codeList} converted, with a version. */
const convert = (source: Json) =>
  importRegistry(source, { from: "code-list-v3", version: "1.0.0" }).registry;

describe("contract check: the whole vendored file is pinned", () => {
  it("fails on a hand edit of a title or of an extension", async () => {
    for (const edit of [
      (registry: Json) => {
        obj(obj(registry["codes"])["team.denied"])["title"] = "Retitled";
      },
      (registry: Json) => {
        const extension = obj(obj(registry["extensions"])["x-code-list"]);
        obj(extension["legacyNumericCodes"])["team.denied"] = [3999];
      },
      (registry: Json) => {
        obj(obj(obj(registry["codes"])["team.denied"])["x-code-list"])["sessionEffect"] = "logout";
      },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- One project per edit.
      const run = await pulled();
      // oxlint-disable-next-line no-await-in-loop -- One project per edit.
      const registry = await run.vendored();
      edit(registry);
      // oxlint-disable-next-line no-await-in-loop -- One project per edit.
      await run.sources.writeFile("errors.registry.json", text(registry));
      // oxlint-disable-next-line no-await-in-loop -- One project per edit.
      expect(await run.run("contract", "check")).toBe(1);
      expect(run.stdout.at(-1)).toContain(
        "[contract-hash-mismatch] errors.registry.json does not match the fileSha256",
      );
    }
  });

  it("asks for a re-pull when the lock predates fileSha256", async () => {
    const run = await pulled();
    const { fileSha256: _file, ...old } = await run.lock();
    await run.sources.writeFile("errors.registry.lock.json", text(old));
    expect(await run.run("contract", "check")).toBe(1);
    expect(run.stdout.at(-1)).toContain(
      "[contract-lock-mismatch] errors.registry.lock.json has no fileSha256",
    );
  });

  it("rejects a legacy number mapped to two codes, when converting and in check", async () => {
    const duplicate = codeList((codes) => {
      const [, expired] = codes;
      if (expired !== undefined) expired["legacyNumericCodes"] = [3001, 3000];
    });
    const { issues } = importRegistry(duplicate, { from: "code-list-v3" });
    expect(issues).toEqual([
      {
        path: "extensions.x-code-list.legacyNumericCodes.team.expired",
        message: 'legacy number 3000 is also mapped to "team.denied"',
      },
    ]);
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(duplicate) });
    const refused = await pullContract(sources, { from: UPSTREAM });
    expect(refused.lock).toBeUndefined();
    expect(refused.issues.map((issue) => issue.path)).toEqual([
      "extensions.x-code-list.legacyNumericCodes.team.expired",
    ]);

    const run = await pulled();
    const registry = await run.vendored();
    const extension = obj(obj(registry["extensions"])["x-code-list"]);
    obj(extension["legacyNumericCodes"])["team.expired"] = [3000];
    await run.sources.writeFile("errors.registry.json", text(registry));
    expect(await run.run("contract", "check")).toBe(1);
    expect(run.stdout.at(-1)).toContain(
      '[contract-registry-invalid] errors.registry.json: extensions.x-code-list.legacyNumericCodes.team.expired: legacy number 3000 is also mapped to "team.denied"',
    );
  });

  it("--against reports documentation and extension changes as drift, field by field", async () => {
    const run = await pulled();
    const next = codeList((codes) => {
      const [denied] = codes;
      if (denied !== undefined) {
        denied["legacyNumericCodes"] = [3002];
        denied["sessionEffect"] = "logout";
      }
    });
    await run.sources.writeFile(UPSTREAM, text(next));
    expect(await run.run("contract", "check")).toBe(1);
    const output = run.stdout.at(-1) ?? "";
    expect(output).toContain("[contract-drift]");
    expect(output).toContain(
      "extensions.x-code-list.legacyNumericCodes.team.denied: changed from [3000] to [3002]",
    );
    expect(output).toContain(
      'codes.team.denied.x-code-list.sessionEffect: changed from "refused" to "logout"',
    );
  });
});

describe("contract versions of code lists without contractVersion", () => {
  it("pull --contract-version sets it; a typedintl source keeps its own", async () => {
    const run = cli({
      [UPSTREAM]: text(codeList()),
      "typed.json": text({ name: "a", version: "2.0.0", domains: ["a"], codes: {} }),
    });
    expect(
      await run.run("contract", "pull", "--from", UPSTREAM, "--contract-version", "4.2.0"),
    ).toBe(0);
    expect(await run.lock()).toMatchObject({ version: "4.2.0" });
    expect((await run.vendored())["version"]).toBe("4.2.0");
    expect(
      await run.run("contract", "pull", "--from", "typed.json", "--contract-version", "4.2.0"),
    ).not.toBe(0);
    expect(run.stderr.at(-1)).toContain("--contract-version applies to a converted code-list");
    expect(
      await run.run("contract", "pull", "--from", UPSTREAM, "--contract-version", "next"),
    ).not.toBe(0);
  });

  it("check stays in sync with a code list pulled at --contract-version", async () => {
    const run = cli({ [UPSTREAM]: text(codeList()) });
    expect(
      await run.run("contract", "pull", "--from", UPSTREAM, "--contract-version", "2.3.0"),
    ).toBe(0);
    expect(await run.run("contract", "check")).toBe(0);
    expect(await run.run("contract", "check", "--against", UPSTREAM)).toBe(0);
    expect(run.stdout.at(-1)).toBe("The contract is in sync with its lock.");
    // A real change is still drift, at the pulled version, not as a derived one.
    await run.sources.writeFile(
      UPSTREAM,
      text(
        codeList((codes) => {
          codes.push({ code: "team.gone", status: 410 });
        }),
      ),
    );
    expect(await run.run("contract", "check")).toBe(1);
    const output = run.stdout.at(-1) ?? "";
    expect(output).toContain("[contract-drift]");
    expect(output).not.toContain("versionDerived");
  });

  it("pull reproduces a --contract-version pull from the lock, with or without the vendored copy", async () => {
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    const first = await pullContract(sources, { from: UPSTREAM, contractVersion: "2.3.0" });
    expect(first.lock).toMatchObject({ version: "2.3.0", contractVersion: "2.3.0" });
    const vendored = await sources.readFile("errors.registry.json");
    const lockText = await sources.readFile("errors.registry.lock.json");
    // The vendored copy is there: --frozen and a plain pull keep the explicit version.
    for (const options of [{ frozen: true }, {}]) {
      // oxlint-disable-next-line no-await-in-loop -- One pull after the other.
      const again = await pullContract(sources, options);
      expect(again.issues).toEqual([]);
      expect(again.lock).toMatchObject({ version: "2.3.0", sha256: first.lock?.sha256 });
      // oxlint-disable-next-line no-await-in-loop -- One pull after the other.
      expect(await sources.readFile("errors.registry.json")).toBe(vendored);
      // oxlint-disable-next-line no-await-in-loop -- One pull after the other.
      expect(await sources.readFile("errors.registry.lock.json")).toBe(lockText);
    }
    expect((await checkContract(sources)).findings).toEqual([]);
    // The vendored copy is gone: the lock alone says the version was explicit.
    for (const options of [{ frozen: true }, {}]) {
      const restored = createMemorySourceProvider({
        [UPSTREAM]: text(codeList()),
        "errors.registry.lock.json": lockText,
      });
      // oxlint-disable-next-line no-await-in-loop -- One project after the other.
      const again = await pullContract(restored, options);
      expect(again.issues).toEqual([]);
      // oxlint-disable-next-line no-await-in-loop -- One project after the other.
      expect(await restored.readFile("errors.registry.json")).toBe(vendored);
    }
  });

  it("the lock's contractVersion wins over the source's own, as the flag did", async () => {
    const own = { ...codeList(), contractVersion: "5.0.0" };
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(own) });
    const first = await pullContract(sources, { from: UPSTREAM, contractVersion: "2.3.0" });
    expect(first.lock).toMatchObject({ version: "2.3.0", contractVersion: "2.3.0" });
    const lockText = await sources.readFile("errors.registry.lock.json");
    for (const options of [{ frozen: true }, {}]) {
      // oxlint-disable-next-line no-await-in-loop -- One pull after the other.
      const again = await pullContract(sources, options);
      expect(again.issues).toEqual([]);
      // oxlint-disable-next-line no-await-in-loop -- One pull after the other.
      expect(await sources.readFile("errors.registry.lock.json")).toBe(lockText);
    }
    expect((await checkContract(sources)).findings).toEqual([]);
    expect((await checkContract(sources, { against: UPSTREAM })).findings).toEqual([]);
  });

  it("--contract-version derived drops the lock's version", async () => {
    const run = cli({ [UPSTREAM]: text(codeList()) });
    await run.run("contract", "pull", "--from", UPSTREAM, "--contract-version", "2.3.0");
    expect(await run.run("contract", "pull", "--contract-version", "derived")).toBe(0);
    const lock = await run.lock();
    expect(lock["contractVersion"]).toBeUndefined();
    // Derived from the vendored 2.3.0, with no contract change: kept, and marked derived.
    expect(lock["version"]).toBe("2.3.0");
    const vendored = await run.vendored();
    expect(obj(obj(vendored["extensions"])["x-code-list"])["versionDerived"]).toBe("2.3.0");
    expect(await run.run("contract", "check")).toBe(0);
  });

  it("pull derives the version from the changes since the vendored copy", async () => {
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    const pull = async () => (await pullContract(sources, { from: UPSTREAM })).lock?.version;
    expect(await pull()).toBe("1.0.0");
    expect(await pull()).toBe("1.0.0");
    await sources.writeFile(
      UPSTREAM,
      text(
        codeList((codes) => {
          codes.push({ code: "team.gone", status: 410, title: "Gone" });
        }),
      ),
    );
    expect(await pull()).toBe("1.1.0");
    // Unchanged upstream: in sync, also when compared with the source (derived the same way).
    expect((await checkContract(sources)).findings).toEqual([]);
    expect((await pullContract(sources, { frozen: true })).issues).toEqual([]);
    await sources.writeFile(
      UPSTREAM,
      text(
        codeList((codes) => {
          codes.push({ code: "team.gone", status: 410, title: "Gone for good" });
        }),
      ),
    );
    expect(await pull()).toBe("1.1.1");
    await sources.writeFile(UPSTREAM, text(codeList()));
    expect(await pull()).toBe("2.0.0");
  });

  it("keeps the version when only vendor fields change, as the upgrade re-pull does", async () => {
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    const pull = async () => (await pullContract(sources, { from: UPSTREAM })).lock?.version;
    expect(await pull()).toBe("1.0.0");
    // The layout an older pull vendored: the leftover fields under extensions, by code.
    const vendored = obj(JSON.parse(await sources.readFile("errors.registry.json")));
    const fields: Record<string, unknown> = {};
    for (const [code, value] of Object.entries(obj(vendored["codes"]))) {
      const def = obj(value);
      fields[code] = def["x-code-list"];
      delete def["x-code-list"];
    }
    const extensions = obj(vendored["extensions"]);
    extensions["x-code-list"] = { ...obj(extensions["x-code-list"]), fields };
    await sources.writeFile("errors.registry.json", `${JSON.stringify(vendored, null, 2)}\n`);
    expect(await pull()).toBe("1.0.0");
    // An upstream change to a field typedintl keeps as vendor data: no bump either.
    await sources.writeFile(
      UPSTREAM,
      text(
        codeList((list) => {
          const [denied] = list;
          if (denied !== undefined) denied["sessionEffect"] = "ended";
        }),
      ),
    );
    expect(await pull()).toBe("1.0.0");
    // A title is on the wire: a patch.
    await sources.writeFile(
      UPSTREAM,
      text(
        codeList((list) => {
          const [denied] = list;
          if (denied !== undefined) denied["title"] = "Refused";
        }),
      ),
    );
    expect(await pull()).toBe("1.0.1");
  });

  it("keeps a derived version out of sha256 and falls back to the lock's version", async () => {
    const changed = text(
      codeList((codes) => {
        codes.push({ code: "team.gone", status: 410, title: "Gone" });
      }),
    );
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    await pullContract(sources, { from: UPSTREAM });
    await sources.writeFile(UPSTREAM, changed);
    const here = (await pullContract(sources, { from: UPSTREAM })).lock;
    expect(here?.version).toBe("1.1.0");
    // A first pull elsewhere derives 1.0.0, and hashes the same contract the same way.
    const fresh = createMemorySourceProvider({ [UPSTREAM]: changed });
    const elsewhere = (await pullContract(fresh, { from: UPSTREAM })).lock;
    expect(elsewhere?.version).toBe("1.0.0");
    expect(here?.sha256).toBe(elsewhere?.sha256);
    expect((await checkContract(sources)).findings).toEqual([]);

    // The vendored file is gone: the lock's version is kept, so --frozen writes the same file.
    const vendored = await sources.readFile("errors.registry.json");
    const lockText = await sources.readFile("errors.registry.lock.json");
    const restored = createMemorySourceProvider({
      [UPSTREAM]: changed,
      "errors.registry.lock.json": lockText,
    });
    const frozen = await pullContract(restored, { frozen: true });
    expect(frozen.issues).toEqual([]);
    expect(frozen.lock?.version).toBe("1.1.0");
    expect(await restored.readFile("errors.registry.json")).toBe(vendored);
    // An explicit version is part of the contract hash.
    const explicit = await pullContract(fresh, { from: UPSTREAM, contractVersion: "1.1.0" });
    expect(explicit.lock?.sha256).not.toBe(elsewhere?.sha256);
  });

  it("gives the generated header, the lock and --expect-sha256 one hash with a derived version", async () => {
    const changed = text(
      codeList((codes) => {
        codes.push({ code: "team.gone", status: 410, title: "Gone" });
      }),
    );
    const gen = [
      { lang: "ts" as const, file: "src/errors.ts" },
      { lang: "go" as const, file: "api/errors.go" },
    ];
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    await pullContract(sources, { from: UPSTREAM, gen });
    await sources.writeFile(UPSTREAM, changed);
    const { lock } = await pullContract(sources, { from: UPSTREAM });
    expect(lock?.version).toBe("1.1.0");
    for (const file of ["src/errors.ts", "api/errors.go"]) {
      // oxlint-disable-next-line no-await-in-loop -- Two small files.
      const header = /sha256:([0-9a-f]{64})/u.exec(await sources.readFile(file))?.[1];
      expect(header).toBe(lock?.sha256);
    }
    // The header's hash pins the same source in another project, whose version is 1.0.0.
    const fresh = createMemorySourceProvider({ [UPSTREAM]: changed });
    const pinned = await pullContract(fresh, { from: UPSTREAM, expectSha256: lock?.sha256 ?? "" });
    expect(pinned.issues).toEqual([]);
    expect(pinned.lock?.version).toBe("1.0.0");
  });

  it("raises the lock's version when the vendored file is gone and the source changed", async () => {
    // The warnings about the version (the unknown-field one is not what this test is about).
    const warnings: string[] = [];
    const warn = (warning: string) => {
      if (warning.includes("is missing")) warnings.push(warning);
    };
    const repull = async (next: string) => {
      const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
      await pullContract(sources, { from: UPSTREAM, contractVersion: "1.4.2" });
      // The lock records the version --contract-version gave: a re-pull keeps it.
      const lock = await sources.readFile("errors.registry.lock.json");
      const restored = createMemorySourceProvider({
        [UPSTREAM]: next,
        "errors.registry.lock.json": lock,
      });
      return (await pullContract(restored, { onWarning: warn })).lock?.version;
    };
    const derived = async (next: string) => {
      const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
      await pullContract(sources, { from: UPSTREAM });
      const restored = createMemorySourceProvider({
        [UPSTREAM]: next,
        "errors.registry.lock.json": await sources.readFile("errors.registry.lock.json"),
      });
      return (await pullContract(restored, { onWarning: warn })).lock?.version;
    };
    // Unchanged: the lock's version as is.
    expect(await derived(text(codeList()))).toBe("1.0.0");
    expect(warnings).toEqual([]);
    // Documentation only (the contract hash is the same): a patch.
    expect(
      await derived(
        text(
          codeList((codes) => {
            const [denied] = codes;
            if (denied !== undefined) denied["title"] = "Refused";
          }),
        ),
      ),
    ).toBe("1.0.1");
    expect(warnings).toEqual([]);
    // The contract changed, and nothing is left to classify it against: a major bump, said so.
    const added = text(
      codeList((codes) => {
        codes.push({ code: "team.gone", status: 410 });
      }),
    );
    expect(await derived(added)).toBe("2.0.0");
    expect(warnings).toEqual([
      expect.stringContaining("errors.registry.json is missing, so the changes since 1.0.0"),
    ]);
    // An explicit version is the user's to raise (with --contract-version), not derived.
    expect(await repull(added)).toBe("1.4.2");

    // With the vendored copy there: the derived-version mark alone is not a change.
    const kept = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    await pullContract(kept, { from: UPSTREAM, contractVersion: "1.4.2" });
    expect((await pullContract(kept, {})).lock?.version).toBe("1.4.2");
  });

  it("honours the derived-version mark only on the version it was derived as", () => {
    const derived = registryHash(oneCode("2.3.0", "2.3.0"));
    expect(registryHash(oneCode("1.0.0", "1.0.0"))).toBe(derived);
    // An explicit version: the mark names another version, or is not a version at all.
    expect(registryHash(oneCode("7.0.0", "2.3.0"))).not.toBe(derived);
    expect(registryHash(oneCode("2.3.0", true))).not.toBe(registryHash(oneCode("7.0.0", true)));
  });

  it("drops the mark from a source with its own version, so a version change moves sha256", async () => {
    const warnings: string[] = [];
    const sources = createMemorySourceProvider({ "typed.json": marked("2.3.0") });
    const first = await pullContract(sources, {
      from: "typed.json",
      onWarning: (warning) => {
        warnings.push(warning);
      },
    });
    expect(warnings).toEqual([expect.stringContaining("typed.json has its own version")]);
    const vendored = await sources.readFile("errors.registry.json");
    expect(vendored).not.toContain("versionDerived");
    expect(first.lock?.sha256).toBe(registryHash(JSON.parse(vendored)));
    await sources.writeFile("typed.json", marked("7.0.0"));
    const pinned = await pullContract(sources, { expectSha256: first.lock?.sha256 ?? "" });
    expect(pinned.issues.map((issue) => issue.path)).toEqual(["sha256"]);
    const moved = await pullContract(sources, {});
    expect(moved.lock?.sha256).not.toBe(first.lock?.sha256);
    expect((await checkContract(sources)).findings).toEqual([]);
  });

  it("diff --require-bump explains a code list without versions instead of passing or guessing", async () => {
    const run = cli({
      "old.json": text(codeList()),
      "new.json": text(
        codeList((codes) => {
          codes.push({ code: "team.gone", status: 410 });
        }),
      ),
      "same.json": text(codeList()),
    });
    expect(await run.run("contract", "diff", "old.json", "new.json", "--require-bump")).toBe(1);
    expect(run.stdout.at(-1)).toContain(
      "old.json and new.json have no contract version (contractVersion): the changes need a minor bump",
    );
    expect(await run.run("contract", "diff", "old.json", "same.json", "--require-bump")).toBe(0);
    expect(await run.run("contract", "diff", "old.json", "new.json")).toBe(0);
  });
});

describe("contract diff: extensions field by field", () => {
  it("names the code and field of each extension change", () => {
    const before = convert(codeList());
    const after = convert(
      codeList((codes) => {
        const [denied, expired] = codes;
        if (denied !== undefined) denied["legacyNumericCodes"] = [3000, 3005];
        if (expired !== undefined) {
          delete expired["sessionEffect"];
          expired["origin"] = "auth";
        }
      }),
    );
    expect(diffRegistries(before, after).changes).toEqual([
      {
        class: "patch",
        path: "extensions.x-code-list.legacyNumericCodes.team.denied",
        message: "changed from [3000] to [3000,3005]",
      },
      {
        class: "patch",
        path: "extensions.x-code-list.origin.team.expired",
        message: 'added "auth"',
      },
      {
        class: "patch",
        path: "codes.team.expired.x-code-list.sessionEffect",
        message: 'removed (was "none")',
      },
    ]);
  });
});

describe("contract diff: added and removed maps", () => {
  it("lists an added or removed map one code at a time", () => {
    const plain = convert(
      codeList((codes) => {
        for (const code of codes) delete code["sessionEffect"];
      }),
    );
    const withEffects = convert(codeList());
    expect(diffRegistries(plain, withEffects).changes).toEqual([
      {
        class: "patch",
        path: "codes.team.denied.x-code-list.sessionEffect",
        message: 'added "refused"',
      },
      {
        class: "patch",
        path: "codes.team.expired.x-code-list.sessionEffect",
        message: 'added "none"',
      },
    ]);
    expect(diffRegistries(withEffects, plain).changes.map((change) => change.message)).toEqual([
      'removed (was "refused")',
      'removed (was "none")',
    ]);
  });
});

describe("--gen ts keeps the code-list extensions", () => {
  it("writes extensions into the generated module", async () => {
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    await pullContract(sources, { from: UPSTREAM, gen: [{ lang: "ts", file: "src/errors.ts" }] });
    const generated = await sources.readFile("src/errors.ts");
    expect(generated).toContain('"x-code-list"');
    expect(generated).toContain('"sessionEffect":"refused"');
    expect(generated).toContain('"legacyNumericCodes"');
  });
});
