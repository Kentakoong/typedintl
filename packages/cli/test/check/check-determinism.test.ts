import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inSequence } from "../../../typedintl/test/helpers/complexity.js";
import { mapWithConcurrency } from "../../src/check/scan-worker.js";
import {
  checkProject,
  createDiskSourceProvider,
  createMemorySourceProvider,
  parseCliConfig,
  runCli,
  type SourceProvider,
} from "../../src/index.js";
import { transformCatalogModule, transformJsonCatalog } from "../../src/precompile/transform.js";
import { generateProject, readJsonObject } from "../helpers/project-gen.js";

/** Deterministic PRNG (mulberry32). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Waits a random 0–3 ms (or not at all), so concurrent reads finish in a different order. */
async function jitter(random: () => number): Promise<void> {
  const roll = random();
  if (roll < 0.3) return;
  await new Promise<void>((resolve) => {
    if (roll < 0.6) setImmediate(resolve);
    else setTimeout(resolve, Math.floor(random() * 4));
  });
}

/**
 * A disk provider whose reads finish in a seed-dependent random order. It keeps `kind` and
 * `root`, so the checker still treats it as a disk provider.
 */
function shuffledDisk(root: string, seed: number): SourceProvider {
  const disk = createDiskSourceProvider(root);
  const random = seeded(seed);
  return {
    kind: disk.kind,
    root: disk.root,
    allowOutsideRoot: disk.allowOutsideRoot,
    listFiles: (patterns, ignore) => disk.listFiles(patterns, ignore),
    readFile: async (file) => {
      await jitter(random);
      const content = await disk.readFile(file);
      await jitter(random);
      return content;
    },
    writeFile: (file, content) => disk.writeFile(file, content),
  };
}

/** `typedintl check` output (stdout, stderr and exit code) for `args`. */
async function check(args: readonly string[], provider?: (cwd?: string) => SourceProvider) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(["check", ...args], {
    stdout: (message) => {
      stdout += `${message}\n`;
    },
    stderr: (message) => {
      stderr += `${message}\n`;
    },
    createProvider: provider,
  });
  return { code, stdout, stderr };
}

let root = "";

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "typedintl-determinism-"));
  generateProject(root, {
    files: 60,
    locales: ["en", "de", "ru"],
    keys: 300,
    namespaces: 4,
    codes: 20,
    seed: 7,
  });
  for (const workers of [1, 2, 4, 8]) {
    const config = readJsonObject(path.join(root, "typedintl.config.json"));
    writeFileSync(
      path.join(root, `workers-${workers}.json`),
      JSON.stringify({ ...config, workers }),
    );
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("typedintl check is deterministic", () => {
  it("prints byte-identical output across 5 runs whose disk reads finish in random order", async () => {
    const runs = await inSequence(5, (seed) =>
      check(["--format", "json", "--cwd", root], (cwd) => shuffledDisk(cwd ?? root, seed + 1)),
    );
    const [first] = runs;
    expect(first?.code).toBe(1);
    expect(first?.stderr).toBe("");
    // The project seeds diagnostics of many rules, including merge-order-sensitive ones.
    const parsed: unknown = JSON.parse(first?.stdout ?? "");
    expect(JSON.stringify(parsed).length).toBeGreaterThan(1000);
    for (const run of runs) expect(run).toEqual(first);
  });

  it("prints byte-identical output for every worker setting", async () => {
    const baseline = await check(["--format", "json", "--cwd", root, "--no-workers"]);
    const runs = await inSequence(4, (index) =>
      check(["--format", "json", "--cwd", root, "-c", `workers-${2 ** index}.json`]),
    );
    for (const run of runs) expect(run).toEqual(baseline);
  });

  it("reports the same diagnostics from a memory provider as from disk", async () => {
    const files: Record<string, string> = {};
    const walk = (dir: string): void => {
      for (const entry of readdirSync(path.join(root, dir))) {
        const rel = dir.length > 0 ? `${dir}/${entry}` : entry;
        if (statSync(path.join(root, rel)).isDirectory()) walk(rel);
        else files[rel] = readFileSync(path.join(root, rel), "utf8");
      }
    };
    walk("");
    const config = parseCliConfig(JSON.parse(files["typedintl.config.json"] ?? "{}"));
    const fromDisk = await checkProject(createDiskSourceProvider(root), {
      ...config,
      workers: false,
    });
    const fromMemory = await checkProject(createMemorySourceProvider(files), config);
    expect(fromMemory.diagnostics).toEqual(fromDisk.diagnostics);
    expect(fromMemory.stats).toEqual(fromDisk.stats);
  });

  it("reports invalid catalogs identically whatever order their reads finish in", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "typedintl-broken-"));
    try {
      generateProject(dir, {
        files: 5,
        locales: ["en", "de"],
        keys: 40,
        namespaces: 2,
        codes: 0,
        seed: 3,
      });
      writeFileSync(path.join(dir, "locales/de/ns0.json"), "{ not json");
      writeFileSync(path.join(dir, "locales/de/ns1.json"), '{"a": ');
      const runs = await inSequence(5, (seed) =>
        check(["--format", "json", "--cwd", dir], (cwd) => shuffledDisk(cwd ?? dir, seed + 1)),
      );
      const outputs = new Set(runs.map((run) => JSON.stringify(run)));
      expect(outputs.size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("typedintl check robustness (in-thread scanning)", () => {
  it(
    "terminates on symlink loops, binary sources and very large files",
    { timeout: 30_000 },
    async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "typedintl-robust-"));
      try {
        generateProject(dir, {
          files: 5,
          locales: ["en"],
          keys: 20,
          namespaces: 1,
          codes: 0,
          seed: 9,
        });
        symlinkSync(path.join(dir, "src"), path.join(dir, "src/f0/loop"), "dir");
        symlinkSync(path.join(dir, "src/self-a"), path.join(dir, "src/self-b"));
        symlinkSync(path.join(dir, "src/self-b"), path.join(dir, "src/self-a"));
        const random = seeded(5);
        const binary = Buffer.from(
          Array.from({ length: 64 * 1024 }, () => Math.floor(random() * 256)),
        );
        writeFileSync(path.join(dir, "src/binary.ts"), binary);
        const big = 'export const big = () => t("ns0.section0.item0_0.label");\n'.repeat(40_000);
        writeFileSync(path.join(dir, "src/big.ts"), big);
        const run = await check(["--format", "json", "--cwd", dir, "--no-workers"]);
        // Self-referencing symlinks are reported and skipped.
        expect(run.stderr).toBe(
          "[typedintl] warning: Skipping broken symlink src/self-a.\n[typedintl] warning: Skipping broken symlink src/self-b.\n",
        );
        const result: unknown = JSON.parse(run.stdout);
        // 5 generated files + binary.ts + big.ts: the directory loop adds nothing.
        expect(result).toMatchObject({ stats: { filesScanned: 7 } });
        // The loop is not followed into an endless walk; each real file is scanned once.
        const again = await check(["--format", "json", "--cwd", dir, "--no-workers"]);
        expect(again).toEqual(run);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("build plugin transforms in parallel", () => {
  it("produce the serial output when called interleaved, shuffled and repeated", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "typedintl-transform-"));
    try {
      const config = parseCliConfig({
        locales: ["en", "de"],
        syntax: "icu",
        catalogs: "locales/{locale}/{namespace}.ts",
      });
      const random = seeded(11);
      const templates = [
        "Hallo {name}",
        "{n, plural, one {# Datei} other {# Dateien}}",
        "<b>{name}</b> hat {count, number} Punkte",
        "{g, select, male {er} female {sie} other {they}}",
        "plain text",
      ];
      const modules = Array.from({ length: 80 }, (_, index) => {
        const entries = Array.from({ length: 8 }, (_unused, entry) => {
          const template = templates[Math.floor(random() * templates.length)] ?? "";
          return `  k${entry}: ${JSON.stringify(`${template} #${index % 13}`)},`;
        });
        return {
          id: path.join(dir, "locales", index % 2 === 0 ? "en" : "de", `ns${index}.ts`),
          code: `export default {\n${entries.join("\n")}\n};\n`,
          json: JSON.stringify({ a: `${templates[index % templates.length] ?? ""} ${index}` }),
        };
      });
      const transformOne = (mod: (typeof modules)[number]) => ({
        module: transformCatalogModule({ code: mod.code, id: mod.id, config, root: dir }),
        json: transformJsonCatalog({
          json: mod.json,
          id: mod.id.replace(/\.ts$/u, ".json"),
          config,
          root: dir,
        }),
      });
      const serial = modules.map((mod) => transformOne(mod));
      expect(serial.every((out) => out.module !== null)).toBe(true);
      const order = modules.map((_, index) => index).toSorted(() => random() - 0.5);
      const parallel = await Promise.all(
        [...order, ...order].map(async (index) => {
          await jitter(random);
          const mod = modules[index];
          return { index, out: mod === undefined ? undefined : transformOne(mod) };
        }),
      );
      for (const { index, out } of parallel) expect(out).toEqual(serial[index]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("bounded-concurrency file reads", () => {
  it("reject with the first failing item in input order, whatever finishes first", async () => {
    const outcomes = await inSequence(20, (seed) => {
      const random = seeded(seed + 1);
      const items = Array.from({ length: 300 }, (_, index) => index);
      return mapWithConcurrency(items, 64, async (index) => {
        await jitter(random);
        if (index === 70 || index === 90 || index === 250) throw new Error(`failed ${index}`);
        return index;
      }).catch((error: unknown) => error);
    });
    for (const outcome of outcomes) expect(outcome).toEqual(new Error("failed 70"));
  });

  it("keep results in input order", async () => {
    const random = seeded(99);
    const out = await mapWithConcurrency([5, 4, 3, 2, 1], 2, async (value) => {
      await jitter(random);
      return value * 10;
    });
    expect(out).toEqual([50, 40, 30, 20, 10]);
  });
});
