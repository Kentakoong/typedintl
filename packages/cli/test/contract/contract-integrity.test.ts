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

  it("warns once about unknown code fields it carries into extensions", () => {
    const { registry, warnings } = importRegistry(codeList(), {
      from: "code-list-v3",
      version: "1.0.0",
    });
    expect(warnings).toEqual([
      'kept unknown code fields in extensions["x-code-list"].fields: sessionEffect (2 codes)',
    ]);
    const extension = obj(obj(registry["extensions"])["x-code-list"]);
    expect(extension["fields"]).toEqual({
      "team.denied": { sessionEffect: "refused" },
      "team.expired": { sessionEffect: "none" },
    });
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
      expect.stringContaining('kept unknown code fields in extensions["x-code-list"].fields'),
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

  it("--keep-source needs a source read as a file", async () => {
    const run = cli({
      "src/errors.ts": 'export default { name: "a", version: "1.0.0", domains: [], codes: {} };',
    });
    expect(
      await run.run("contract", "pull", "--from", "src/errors.ts", "--keep-source", "k.json"),
    ).not.toBe(0);
  });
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
        const extension = obj(obj(registry["extensions"])["x-code-list"]);
        obj(obj(extension["fields"])["team.denied"])["sessionEffect"] = "logout";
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
      'extensions.x-code-list.fields.team.denied.sessionEffect: changed from "refused" to "logout"',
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
        path: "extensions.x-code-list.fields.team.expired",
        message: 'removed (was {"sessionEffect":"none"})',
      },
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
    ]);
  });
});

describe("--gen ts keeps the code-list extensions", () => {
  it("writes extensions into the generated module", async () => {
    const sources = createMemorySourceProvider({ [UPSTREAM]: text(codeList()) });
    await pullContract(sources, { from: UPSTREAM, gen: [{ lang: "ts", file: "src/errors.ts" }] });
    const generated = await sources.readFile("src/errors.ts");
    expect(generated).toContain('"x-code-list"');
    expect(generated).toContain('"sessionEffect": "refused"');
    expect(generated).toContain('"legacyNumericCodes"');
  });
});
