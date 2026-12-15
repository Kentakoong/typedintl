import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  growthBelow,
  growthBelowAsync,
  heapAfterGc,
  inSequence,
  midpoint,
} from "../../../typedintl/test/helpers/complexity.js";
import {
  checkProject,
  checkWorkspace,
  createDiskSourceProvider,
  createMemorySourceProvider,
  loadCliConfig,
  flattenMessages,
  generateErrors,
  parseCliConfig,
  scanSourceFile,
  scanSourceFiles,
  transformCatalogModule,
  type CliConfig,
} from "../../src/index.js";
import {
  generateProject,
  generateWorkspace,
  TWELVE_LOCALES,
  type ProjectOptions,
} from "../helpers/project-gen.js";

const TIMEOUT = 180_000;
const LINEAR = midpoint(4, 16);
const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A generated project, read back into a `path -> content` map. */
function projectFiles(options: ProjectOptions): Record<string, string> {
  const root = mkdtempSync(path.join(tmpdir(), "typedintl-scale-"));
  dirs.push(root);
  generateProject(root, options);
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(path.join(root, dir))) {
      const rel = dir.length > 0 ? `${dir}/${entry}` : entry;
      if (statSync(path.join(root, rel)).isDirectory()) walk(rel);
      else files[rel] = readFileSync(path.join(root, rel), "utf8");
    }
  };
  walk("");
  return files;
}

const sourceLine = (index: number): string =>
  `export const v${index} = (t: (k: string, p?: object) => string) => t("ns${index % 9}.section.key${index}", { n: ${index} }); // <p>Text ${index}</p>\n`;

/** `count` small source files, in memory. */
const sourceFiles = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    file: `src/f${index}.tsx`,
    content: `${sourceLine(index)}${sourceLine(index + 1)}<div>Hello world ${index}</div>;\n`,
  }));

// One leaf at the bottom of a chain: the output is one key of length O(depth). (A leaf per
// level would make the output itself O(depth^2) characters.)
const chain = (depth: number): Record<string, unknown> => {
  let node: Record<string, unknown> = { leaf: "x" };
  for (let level = depth; level > 0; level--) node = { [`l${level}`]: node };
  return node;
};

/** A flat catalog of `width` two-leaf objects. */
const wide = (width: number): Record<string, unknown> =>
  Object.fromEntries(
    Array.from({ length: width }, (_, index) => [`k${index}`, { a: `v${index}`, b: `w${index}` }]),
  );

/** A memory provider holding an error registry with `codes` codes. */
const registry = (codes: number) => {
  const entries: Record<string, unknown> = {};
  for (let index = 0; index < codes; index++) {
    entries[`orders.code_${index}`] = {
      status: 400 + (index % 20),
      title: `Title ${index}`,
      params: index % 2 === 0 ? { name: { type: "string" } } : { count: { type: "integer" } },
    };
  }
  return createMemorySourceProvider({
    "errors.registry.json": JSON.stringify({
      name: "scale-api",
      version: "1.0.0",
      domains: ["orders"],
      codes: entries,
    }),
  });
};

describe("CLI scaling", () => {
  it("the scanner is linear in file count", { timeout: TIMEOUT }, async () => {
    const sets = new Map([
      [250, sourceFiles(250)],
      [1000, sourceFiles(1000)],
    ]);
    const growth = await growthBelowAsync(
      (count) => scanSourceFiles(sets.get(count) ?? []),
      [250, 1000],
      LINEAR,
      {
        label: "scanner vs file count 250->1000",
      },
    );
    expect(growth.ratio).toBeLessThan(LINEAR);
  });

  it("the scanner is linear in file size", { timeout: TIMEOUT }, () => {
    const contents = new Map([
      [2000, Array.from({ length: 2000 }, (_, index) => sourceLine(index)).join("")],
      [8000, Array.from({ length: 8000 }, (_, index) => sourceLine(index)).join("")],
    ]);
    const growth = growthBelow(
      (lines) => scanSourceFile("src/big.tsx", contents.get(lines) ?? ""),
      [2000, 8000],
      LINEAR,
      {
        label: "scanner vs file size 2k->8k lines",
      },
    );
    expect(growth.ratio).toBeLessThan(LINEAR);
  });

  it("check is linear in key count", { timeout: TIMEOUT }, async () => {
    const projects = new Map<number, { files: Record<string, string>; config: CliConfig }>();
    for (const keys of [500, 2000]) {
      const files = projectFiles({
        files: 40,
        locales: ["en", "de"],
        keys,
        namespaces: 4,
        codes: 0,
        seed: 5,
        padding: 0,
      });
      projects.set(keys, {
        files,
        config: parseCliConfig(JSON.parse(files["typedintl.config.json"] ?? "{}")),
      });
    }
    const growth = await growthBelowAsync(
      async (keys) => {
        const project = projects.get(keys);
        if (project === undefined) return;
        await checkProject(createMemorySourceProvider(project.files), project.config);
      },
      [500, 2000],
      LINEAR,
      { label: "check vs key count 500->2000", rounds: 3 },
    );
    expect(growth.ratio).toBeLessThan(LINEAR);
  });

  it("catalog flattening is linear in depth and in width", { timeout: TIMEOUT }, () => {
    const deep = new Map([
      [500, chain(500)],
      [2000, chain(2000)],
    ]);
    const broad = new Map([
      [5000, wide(5000)],
      [20_000, wide(20_000)],
    ]);
    const byDepth = growthBelow(
      (depth) => {
        for (let round = 0; round < 200; round++) flattenMessages(deep.get(depth) ?? {});
      },
      [500, 2000],
      LINEAR,
      { label: "flatten vs depth 500->2000" },
    );
    expect(byDepth.ratio).toBeLessThan(LINEAR);
    const byWidth = growthBelow(
      (width) => flattenMessages(broad.get(width) ?? {}),
      [5000, 20_000],
      LINEAR,
      {
        label: "flatten vs width 5k->20k",
      },
    );
    expect(byWidth.ratio).toBeLessThan(LINEAR);
  });

  it("gen errors is linear in registry size", { timeout: TIMEOUT }, async () => {
    const providers = new Map([
      [1000, registry(1000)],
      [4000, registry(4000)],
    ]);
    const langs = ["ts", "go", "py"] as const;
    const growths = await inSequence(langs.length, (at) => {
      const lang = langs[at] ?? "ts";
      return growthBelowAsync(
        async (codes) => {
          const sources = providers.get(codes);
          if (sources === undefined) return;
          const out = await generateErrors(sources, {
            lang,
            registry: "errors.registry.json",
            out: "gen/errors.go",
          });
          expect(out.codes).toBeGreaterThanOrEqual(codes);
        },
        [1000, 4000],
        LINEAR,
        { label: `gen errors (${lang}) vs codes 1k->4k` },
      );
    });
    for (const growth of growths) expect(growth.ratio).toBeLessThan(LINEAR);
  });
});

/** Fastest of `rounds` timed runs, in milliseconds. */
async function fastest(rounds: number, run: () => Promise<unknown>): Promise<number> {
  const times = await inSequence(rounds, async () => {
    const start = performance.now();
    await run();
    return performance.now() - start;
  });
  return Math.min(...times);
}

/** Each package checked on its own, one after another (what CI did before `--workspace`). */
async function checkEach(root: string, packageDirs: readonly string[]): Promise<void> {
  await inSequence(packageDirs.length, async (index) => {
    const sources = createDiskSourceProvider(path.join(root, packageDirs[index] ?? ""));
    await checkProject(sources, await loadCliConfig(sources));
  });
}

/** `typedintl check --workspace` over `dirs`, against checking each package on its own. */
async function workspaceRatio(root: string, packageDirs: readonly string[], label: string) {
  const sources = createDiskSourceProvider(root);
  // Warm both paths once (module loading, the TypeScript program).
  await checkWorkspace(sources, { packages: packageDirs });
  await checkEach(root, packageDirs);
  const each = await fastest(3, () => checkEach(root, packageDirs));
  const workspace = await fastest(3, () => checkWorkspace(sources, { packages: packageDirs }));
  const ratio = workspace / each;
  if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
    process.stdout.write(
      `[scale] ${label}: workspace ${workspace.toFixed(0)} ms vs one by one ${each.toFixed(0)} ms (ratio ${ratio.toFixed(2)}, limit 1.15)\n`,
    );
  }
  return ratio;
}

describe("typedintl check --workspace scaling", () => {
  it(
    "10 packages x 2k keys x 12 locales cost no more than checking them one by one",
    { timeout: TIMEOUT * 2 },
    async () => {
      const root = mkdtempSync(path.join(tmpdir(), "typedintl-ws-many-"));
      dirs.push(root);
      const packages = generateWorkspace(root, 10, {
        files: 40,
        locales: TWELVE_LOCALES,
        keys: 2000,
        namespaces: 8,
        codes: 0,
        padding: 0,
        duplicateNamespaces: false,
      });
      const ratio = await workspaceRatio(root, packages, "workspace 10 x 2k keys x 12 locales");
      expect(ratio).toBeLessThan(1.15);
    },
  );

  it(
    "1 package x 20k keys x 12 locales costs no more than checking it directly",
    { timeout: TIMEOUT * 2 },
    async () => {
      const root = mkdtempSync(path.join(tmpdir(), "typedintl-ws-one-"));
      dirs.push(root);
      const packages = generateWorkspace(root, 1, {
        files: 40,
        locales: TWELVE_LOCALES,
        keys: 20_000,
        namespaces: 40,
        codes: 0,
        padding: 0,
        duplicateNamespaces: false,
      });
      const ratio = await workspaceRatio(root, packages, "workspace 1 x 20k keys x 12 locales");
      expect(ratio).toBeLessThan(1.15);
    },
  );
});

describe("CLI memory bounds", () => {
  it(
    "the build transform caches stay bounded over 100k unique templates",
    { timeout: TIMEOUT },
    () => {
      const root = mkdtempSync(path.join(tmpdir(), "typedintl-transform-mem-"));
      dirs.push(root);
      const config = parseCliConfig({
        locales: ["en"],
        syntax: "icu",
        catalogs: "locales/{locale}/{namespace}.ts",
      });
      const perModule = 25;
      const transformModule = (moduleIndex: number): void => {
        const lines = Array.from({ length: perModule }, (_, entry) => {
          const id = moduleIndex * perModule + entry;
          return `  k${entry}: "Unique ${id} {n, plural, one {# item} other {# items}}",`;
        });
        const out = transformCatalogModule({
          code: `export default {\n${lines.join("\n")}\n};\n`,
          id: path.join(root, "locales/en", `m${moduleIndex}.ts`),
          config,
          root,
        });
        if (out === null) throw new Error("not transformed");
      };
      // 1,600 modules = 40,000 templates fill the IR cache (20,000) and the module cache (1,000)
      // to the same level the run ends at (4,000 modules = 100,000 templates).
      let best = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 3 && best >= 6 * 1024 * 1024; attempt++) {
        const offset = attempt * 4000;
        for (let index = 0; index < 1600; index++) transformModule(offset + index);
        const before = heapAfterGc();
        for (let index = 1600; index < 4000; index++) transformModule(offset + index);
        best = Math.min(best, heapAfterGc() - before);
      }
      if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
        process.stdout.write(
          `[scale] heap transform caches 40k->100k templates: ${(best / 1024 / 1024).toFixed(2)} MB (limit 6 MB)\n`,
        );
      }
      expect(best).toBeLessThan(6 * 1024 * 1024);
    },
  );
});
