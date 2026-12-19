import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import { build as esbuild } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
import {
  copyFixture,
  findingLines,
  migrate,
  read,
  removeCopies,
  typeCheck,
} from "./namespaces-harness.js";

// A package whose namespaces another package imports gets an `exports` entry for them. Whatever
// resolved before, in Node or in TypeScript, with an extension or without, resolves after.

afterAll(removeCopies);

const LINKS = ["apps/web", "scripts", "services/billing"].flatMap((from) => [
  [from, "@acme/text", "packages/text"] as const,
  [from, "@acme/kit", "packages/kit"] as const,
]);
const EXTENSION_RE = /\.[cm]?[jt]s$/u;
const INDEX_RE = /\/index$/u;

/** Every way to write a path into a package: its files, without extensions, its folders. */
function specifiers(root: string, name: string, dir: string): string[] {
  const files = readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => EXTENSION_RE.test(file) && !file.endsWith(".config.ts"));
  // `src/` is what the kit's exports hide: `@acme/kit/ui/field`.
  const paths = files.flatMap((file) => [file, file.replace(/^src\//u, "")]);
  const written = paths.flatMap((file) => {
    const bare = file.replace(EXTENSION_RE, "");
    return [file, bare, bare.replace(INDEX_RE, "")];
  });
  return [name, ...new Set(written.map((subpath) => `${name}/${subpath}`))];
}

/** Those of `names` that Node imports. */
async function nodeResolves(root: string, names: readonly string[]): Promise<string[]> {
  const file = path.join(root, "scripts/probe.mjs");
  await writeFile(
    file,
    `const open = [];
for (const name of ${JSON.stringify(names)}) await import(name).then(() => open.push(name), () => {});
console.log(JSON.stringify(open));\n`,
  );
  const { stdout, stderr } = spawnSync(process.execPath, [file], { encoding: "utf8" });
  await rm(file);
  if (stdout === "") throw new Error(stderr);
  const open: unknown = JSON.parse(stdout);
  return names.filter((name) => Array.isArray(open) && open.includes(name));
}

/** Those of `names` that TypeScript resolves (`moduleResolution` `bundler`). */
async function typesResolve(root: string, names: readonly string[]): Promise<string[]> {
  const config = path.join(root, "scripts/tsconfig.json");
  const file = path.join(root, "scripts/probe.ts");
  const options: unknown = JSON.parse(await read(root, "apps/web/tsconfig.json"));
  await writeFile(
    config,
    JSON.stringify({ ...(isObj(options) ? options : {}), include: undefined, files: ["probe.ts"] }),
  );
  await writeFile(
    file,
    names
      .map(
        (name, at) =>
          `import type * as m${at} from "${name}";\nexport type M${at} = typeof m${at};\n`,
      )
      .join(""),
  );
  const output = await typeCheck(path.join(root, "scripts"));
  await Promise.all([rm(file), rm(config)]);
  return names.filter((name) => !output.includes(`'${name}'`));
}

const exportsOf = async (root: string, dir: string): Promise<Record<string, unknown>> => {
  const manifest: unknown = JSON.parse(await read(root, `${dir}/package.json`));
  const exports = isObj(manifest) ? manifest["exports"] : undefined;
  if (!isObj(exports)) throw new Error(`${dir} has no exports`);
  return exports;
};

describe("migrate --to namespaces and the paths into a shared package", () => {
  it.each([
    ["without exports", "@acme/text", "packages/text", "src/string/icuArguments"],
    ["with exports", "@acme/kit", "packages/kit", "locales/labels/th"],
  ])(
    "a package %s: what resolved before, in Node and in TypeScript, still does",
    async (_name, name, dir, sample) => {
      const root = await copyFixture("convert-shared-exports", LINKS);
      const names = specifiers(root, name, dir);
      const node = await nodeResolves(root, names);
      const types = await typesResolve(root, names);
      expect(node).toContain(`${name}/${sample}.ts`);
      expect(types).toEqual(expect.arrayContaining([`${name}/${sample}`, `${name}/${sample}.ts`]));

      await migrate(root, "--workspace");
      expect(await nodeResolves(root, names)).toEqual(expect.arrayContaining(node));
      expect(await typesResolve(root, names)).toEqual(expect.arrayContaining(types));
      const namespace = `${name}/locales/${dir.endsWith("kit") ? "labels" : "forms"}`;
      expect(await nodeResolves(root, [namespace])).toEqual([namespace]);
      expect(await typesResolve(root, [namespace])).toEqual([namespace]);
    },
    180_000,
  );

  it("keeps a package that had no exports open, and says so", async () => {
    const root = await copyFixture("convert-shared-exports", LINKS);
    const before = findingLines(await migrate(root, "--workspace"));
    expect(await exportsOf(root, "packages/text")).toMatchObject({
      ".": { types: "./src/legacy.ts", default: "./lib/legacy.cjs" },
      "./locales/*": "./locales/*/en.ts",
      // What a script outside every project imports without its file's name.
      "./src/button": "./src/button/index.ts",
    });
    expect(before.filter((line) => line.includes("exports"))).toEqual([
      'packages/text/package.json: had no "exports": it has one now, for its namespaces ("./locales/*"), and "./*" keeps every other path into it open',
    ]);
    const script = spawnSync(process.execPath, ["scripts/audit.ts"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(script.stderr).toBe("");
    expect(script.stdout).toBe("1 จำเป็น บันทึก\n");
  }, 120_000);

  it("only adds to the exports a package has, and changes nothing on a second run", async () => {
    const root = await copyFixture("convert-shared-exports", LINKS);
    const before = await exportsOf(root, "packages/kit");
    await migrate(root, "--workspace");
    expect(await exportsOf(root, "packages/kit")).toMatchObject({
      ...before,
      "./locales/*": "./src/locales/*/en.ts",
    });
    const second = await migrate(root, "--workspace");
    expect(second.stdout).toMatch(/^0 files changed/u);
  }, 120_000);
});

const inFolder = (file: string, code: string) => ({ [`packages/kit/src/locales/${file}`]: code });
const kitLines = (output: Parameters<typeof findingLines>[0]): string[] =>
  findingLines(output).filter((line) => line.startsWith("packages/kit/package.json"));

/** The fixture with a second namespace in the kit, `secret`, and the kit's `exports`. */
async function kitWith(
  exports: Readonly<Record<string, unknown>>,
  files: Readonly<Record<string, string>> = {},
): Promise<string> {
  const root = await copyFixture("convert-shared-exports", LINKS);
  const manifest: unknown = JSON.parse(await read(root, "packages/kit/package.json"));
  await mkdir(path.join(root, "packages/kit/src/locales/secret"));
  const written = {
    "packages/kit/package.json": JSON.stringify({
      ...(isObj(manifest) ? manifest : {}),
      exports,
    }),
    ...inFolder("secret/en.ts", 'export default { key: "Key" } as const;\n'),
    ...inFolder("secret/th.ts", 'export default { key: "กุญแจ" } as const;\n'),
    ...files,
  };
  await Promise.all(
    Object.entries(written).map(([file, code]) => writeFile(path.join(root, file), code)),
  );
  return root;
}

describe("migrate --to namespaces and a package that closes paths with null", () => {
  const NAME = "@acme/kit";
  const OPEN = { ".": "./src/index.ts", "./*.ts": "./src/*.ts", "./*": "./src/*.ts" };
  const UNLISTED = { ".": "./src/index.ts", "./locales/*/en": "./src/locales/*/en.ts" };

  const SECRET = ["", "/en", "/th", "/en.ts", "/th.ts"].map(
    (end) => `${NAME}/locales/secret${end}`,
  );
  const STAYS =
    'packages/kit/package.json: its "exports" closes "./locales/secret" with null, and it stays closed: no other package can import that namespace until the entry goes';

  it.each([
    ["the namespace", { ...OPEN, "./locales/secret": null }],
    ["its folder", { ...OPEN, "./locales/secret/*": null }],
    ["both", { ...OPEN, "./locales/secret": null, "./locales/secret/*": null }],
    ["its folder, nothing else opening it", { ...UNLISTED, "./locales/secret/*": null }],
    ["a pattern shorter than ./locales/*", { ...OPEN, "./*/secret": null, "./*/secret/en": null }],
    ["every condition", { ...OPEN, "./locales/secret": { types: null, default: null } }],
  ])(
    "%s: it stays closed, and is listed",
    async (_name, exports) => {
      const root = await kitWith(exports);
      const before = await nodeResolves(root, SECRET);
      expect(before).not.toContain(`${NAME}/locales/secret`);

      expect(kitLines(await migrate(root, "--workspace"))).toEqual([STAYS]);
      expect(await nodeResolves(root, SECRET)).toEqual(before);
      expect(await exportsOf(root, "packages/kit")).toMatchObject(exports);
      expect(await nodeResolves(root, [`${NAME}/locales/labels`])).toHaveLength(1);
      expect((await migrate(root, "--workspace")).stdout).toMatch(/^0 files changed/u);
    },
    120_000,
  );

  it("every namespace but one: only that one is imported by name", async () => {
    const exports = {
      ...OPEN,
      "./locales/*": null,
      "./locales/labels": "./src/locales/labels/en.ts",
    };
    const root = await kitWith(exports);
    expect(kitLines(await migrate(root, "--workspace"))).toEqual([STAYS]);
    expect(await exportsOf(root, "packages/kit")).toEqual(exports);
    expect(await read(root, "apps/web/src/home.ts")).toContain(`from "${NAME}/locales/labels"`);
    expect(await nodeResolves(root, SECRET)).toEqual([]);
  }, 120_000);

  it.each([
    ["itself", { ...OPEN, "./locales/*": null }],
    ["with its folder", { ...UNLISTED, "./locales/labels/*": null }],
  ])(
    "a closed namespace another package imports keeps a path that resolves: %s",
    async (_name, exports) => {
      const root = await kitWith(exports);
      const lines = findingLines(await migrate(root, "--workspace"));
      expect(lines.filter((line) => line.includes("closes"))).toEqual([
        expect.stringMatching(
          /^apps\/web: .* by relative path: its "exports" closes "\.\/locales\/labels" with null$/u,
        ),
      ]);
      expect(await exportsOf(root, "packages/kit")).toEqual(exports);
      expect(await read(root, "apps/web/src/home.ts")).toContain(
        'from "../../../packages/kit/src/locales/labels/en"',
      );
    },
    120_000,
  );

  it("a path that named a file beside a closed folder still names one", async () => {
    const root = await kitWith(
      { ...OPEN, "./locales/secret/*": null },
      inFolder("secret.ts", "export const open = 1;\n"),
    );
    expect(await nodeResolves(root, SECRET)).toEqual([`${NAME}/locales/secret`]);
    expect(kitLines(await migrate(root, "--workspace"))).toEqual([]);
    expect(await nodeResolves(root, SECRET)).toEqual([`${NAME}/locales/secret`]);
  }, 120_000);
});

const ADVICE = (name: string): string =>
  `read its words with defaultWords(${name}), or every language's with bundledWords(${name}) (its main-language file then has defineMessages(words, { bundled: true }))`;

describe("migrate --to namespaces and a service with no typedintl config", () => {
  const SERVICE = "services/billing/src/receipt.ts";

  /** What Node prints for the service, or for `file`. */
  const run = (root: string, file = SERVICE): string => {
    const { stdout, stderr } = spawnSync(process.execPath, [file], { cwd: root, encoding: "utf8" });
    expect(stderr).toBe("");
    return stdout;
  };

  /** The service edited as the findings say. */
  async function follow(root: string): Promise<void> {
    const code = (await read(root, SERVICE))
      .replace("labels.save, thai", "defaultWords(labels).save, thai")
      .replace("wordsOf(forms)", "wordsOf(defaultWords(forms))")
      .replace("import labels", 'import { defaultWords } from "@typedintl/core";\nimport labels');
    await writeFile(path.join(root, SERVICE), code);
  }

  it("finds its imports, lists each use of the words, and it runs in Node once they are followed", async () => {
    const root = await copyFixture("convert-shared-exports", LINKS);
    const before = run(root);
    const code = await read(root, SERVICE);
    const first = await migrate(root, "--workspace");
    // Nothing of it is rewritten, and every path it imports still resolves.
    expect(await read(root, SERVICE)).toBe(code);
    expect(findingLines(first).filter((line) => line.startsWith("services/"))).toEqual([
      `${SERVICE}:8: uses labels, the main-language file of "labels" as plain words, and it is a namespace now: ${ADVICE("labels")}`,
      `${SERVICE}:8: uses forms, the main-language file of "forms" as plain words, and it is a namespace now: ${ADVICE("forms")}`,
    ]);
    await follow(root);
    expect(run(root)).toBe(before);
  }, 120_000);

  it.each([
    ["every package external", "external"],
    ["the workspace's packages bundled", "bundle"],
  ] as const)(
    "defaultWords() reads the words in a plain esbuild bundle: %s",
    async (_name, packages) => {
      const root = await copyFixture("convert-shared-exports", LINKS);
      const before = run(root);
      await migrate(root, "--workspace");
      await follow(root);
      const out = "services/billing/out.mjs";
      await esbuild({
        entryPoints: [path.join(root, SERVICE)],
        outfile: path.join(root, out),
        bundle: true,
        platform: "node",
        format: "esm",
        // Not this repository's tsconfig, whose `paths` name typedintl's sources.
        tsconfigRaw: "{}",
        ...(packages === "external" ? { packages } : { external: ["@typedintl/core"] }),
      });
      expect(await read(root, out)).toContain('from "@typedintl/core"');
      expect(run(root, out)).toBe(before);
    },
    120_000,
  );
});
